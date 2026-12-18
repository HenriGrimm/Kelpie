/**
 * ModelManager (PLAN §5.7): resolves the tier's pilot to local weights,
 * runs it in llama-server, keeps the system prefix cached (and persisted),
 * unloads on idle or memory pressure, and can use a configured endpoint.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { CoreEvent, CoreStatus, Settings } from '@kelpie/protocol';
import type { Pilot, PilotCall } from '../agent/session.ts';
import { chat, type ChatEndpoint, type ChatResponse } from './chat.ts';
import { download } from './download.ts';
import { LlamaServer } from './llama.ts';
import { findLlamaServer, locateModel, searchRoots, shardFiles, type LocatedModel } from './locate.ts';
import { currentOS } from '../platform.ts';
import { loadLicenseAllowlist, type ModelSpec, type Profile } from './profiles.ts';

type Log = (level: 'debug' | 'info' | 'warn' | 'error', message: string) => void;

export interface ModelManagerOptions {
  dataDir: string;
  resourcesDir: string | null;
  profile: Profile;
  settings: () => Settings;
  emit: (event: CoreEvent) => void;
  log: Log;
}

export class ModelManager {
  private opts: ModelManagerOptions;
  private located: LocatedModel | null = null;
  private server: LlamaServer | null = null;
  private loading: Promise<LlamaServer> | null = null;
  private idleTimer: NodeJS.Timeout | null = null;
  private state: CoreStatus['models'][number]['state'] = 'absent';
  private detail: string | undefined;
  private prefixKey: string | null = null;
  private downloading: AbortController | null = null;
  lastError: string | null = null;

  constructor(opts: ModelManagerOptions) {
    this.opts = opts;
    this.relocate();
  }

  get profile(): Profile {
    return this.opts.profile;
  }

  setProfile(profile: Profile): void {
    if (profile.id === this.opts.profile.id) return;
    this.unload('profile changed');
    this.opts.profile = profile;
    this.relocate();
  }

  relocate(): void {
    this.located = locateModel(this.opts.profile.pilot.candidates, searchRoots(this.opts.dataDir));
    if (this.located) {
      const allow = loadLicenseAllowlist(this.profilesDir());
      if (!allow.includes(this.located.spec.license.toLowerCase())) {
        this.opts.log('warn', `${this.located.spec.name} has license ${this.located.spec.license}, not on the allowlist; skipping`);
        this.located = null;
      }
    }
    if (!this.server) this.state = this.located ? 'cold' : 'absent';
  }

  private profilesDir(): string {
    return process.env.KELPIE_PROFILES_DIR ?? (this.opts.resourcesDir ? path.join(this.opts.resourcesDir, 'profiles') : path.resolve(import.meta.dirname, '../../../../profiles'));
  }

  get model(): LocatedModel | null {
    return this.located;
  }

  status(): CoreStatus['models'] {
    const endpoint = this.opts.settings().endpoint;
    const rows: CoreStatus['models'] = [];
    if (endpoint?.role === 'primary') {
      rows.push({ role: 'pilot', name: `${endpoint.model} @ ${endpoint.url}`, state: 'warm' });
    } else {
      rows.push({
        role: 'pilot',
        name: this.located ? `${this.located.spec.name} ${this.located.spec.quant}${this.located.mmproj ? ' + vision' : ''}` : this.opts.profile.pilot.candidates[0].name,
        state: this.state,
        detail: this.detail ?? this.lastError ?? undefined,
      });
    }
    if (endpoint?.role === 'escalation') rows.push({ role: 'thinker', name: `${endpoint.model} @ ${endpoint.url}`, state: 'warm' });
    return rows;
  }

  private setState(state: CoreStatus['models'][number]['state'], detail?: string): void {
    this.state = state;
    this.detail = detail;
    const phase = state === 'warm' ? 'ready' : state === 'loading' || state === 'downloading' ? 'loading' : state === 'error' ? 'error' : 'unloaded';
    this.opts.emit({ type: 'model.progress', role: 'pilot', phase, detail });
  }

  /** Downloads the first candidate if nothing is on disk. */
  async prepare(): Promise<void> {
    this.relocate();
    if (this.located || this.opts.settings().endpoint?.role === 'primary') return;
    const spec = this.opts.profile.pilot.candidates[0];
    await this.downloadSpec(spec);
    this.relocate();
  }

  private async downloadSpec(spec: ModelSpec): Promise<void> {
    if (this.downloading) return;
    this.downloading = new AbortController();
    const dir = path.join(this.opts.dataDir, 'models', spec.repo.replace('/', '--'));
    try {
      // Every shard of a split model goes in one folder: llama.cpp finds the rest beside the first.
      const files = [...shardFiles(spec.file).map((f) => (spec.dir ? `${spec.dir}/${f}` : f)), ...(spec.mmproj ? [spec.mmproj.file] : [])];
      for (const remote of files) {
        const file = path.basename(remote);
        const dest = path.join(dir, file);
        if (fs.existsSync(dest)) continue;
        this.setState('downloading', `${file} 0%`);
        await download({
          url: `https://huggingface.co/${spec.repo}/resolve/main/${remote}`,
          dest,
          minFreeBytes: spec.approxBytes + 2 * 2 ** 30,
          signal: this.downloading.signal,
          onProgress: (done, total) => this.setState('downloading', `${file} ${total ? Math.floor((done / total) * 100) : 0}%`),
        });
      }
      this.setState('cold');
    } catch (error) {
      this.setState('error', `download failed: ${(error as Error).message}`);
      throw error;
    } finally {
      this.downloading = null;
    }
  }

  cancelDownload(): void {
    this.downloading?.abort();
  }

  private async ensureServer(signal?: AbortSignal): Promise<LlamaServer> {
    if (this.server?.running) {
      this.touch();
      return this.server;
    }
    if (this.loading) return this.loading;
    this.loading = (async () => {
      if (!this.located) this.relocate();
      const located = this.located;
      if (!located) throw new Error(`no local weights for ${this.opts.profile.pilot.candidates[0].name}; run "kelpie models prepare"`);
      const binary = findLlamaServer(this.opts.resourcesDir);
      if (!binary) throw new Error('llama-server not found');
      this.setState('loading', `Loading ${located.spec.name}`);
      const p = this.opts.profile.pilot;
      const server = new LlamaServer({
        binary,
        model: located.model,
        mmproj: located.mmproj,
        ctx: p.ctx,
        kvType: p.kvType,
        maxImageTokens: p.maxImageTokens,
        // Windows: llama.cpp places layers itself, keeping experts in RAM when graphics memory runs short.
        fitTargetMiB: currentOS() === 'win32' ? 1536 : undefined,
        slotDir: path.join(this.opts.dataDir, 'cache', 'slots'),
        logFile: path.join(this.opts.dataDir, 'logs', 'llama-pilot.log'),
        alias: 'pilot',
        log: this.opts.log,
      });
      server.onExit((code) => {
        if (this.server === server) {
          this.server = null;
          if (code !== 0 && code !== null) this.opts.log('warn', `llama-server exited with ${code}`);
          this.setState(this.located ? 'cold' : 'absent');
        }
      });
      await server.start(signal);
      this.server = server;
      this.lastError = null;
      this.setState('warm', `${located.spec.name} ready in ${(server.loadMs / 1000).toFixed(1)} s`);
      this.touch();
      return server;
    })();
    try {
      return await this.loading;
    } catch (error) {
      this.lastError = (error as Error).message;
      this.setState('error', this.lastError);
      throw error;
    } finally {
      this.loading = null;
    }
  }

  /** Resets the idle-unload timer (PLAN §3.3 residency). */
  touch(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    const minutes = this.opts.profile.pilot.idleUnloadMin;
    if (minutes == null) return;
    this.idleTimer = setTimeout(() => this.unload('idle'), minutes * 60_000);
    this.idleTimer.unref();
  }

  unload(reason: string): void {
    if (!this.server) return;
    this.opts.log('info', `unloading pilot (${reason})`);
    const s = this.server;
    this.server = null;
    s.stop();
    this.setState(this.located ? 'cold' : 'absent', `unloaded (${reason})`);
  }

  onMemoryPressure(level: 'normal' | 'warning' | 'critical', busy: boolean): void {
    if (level === 'critical' && !busy) this.unload('memory pressure');
  }

  /**
   * Loads the model and caches the system prefix: restores a saved slot if one
   * exists for this exact prefix, else prefills and saves it.
   */
  async prewarm(systemText: string, signal?: AbortSignal): Promise<void> {
    if (this.opts.settings().endpoint?.role === 'primary') return;
    const server = await this.ensureServer(signal);
    const key = `sys-${crypto.createHash('sha256').update(`${this.located?.model}\n${systemText}`).digest('hex').slice(0, 16)}.bin`;
    if (this.prefixKey === key) return;
    if (await server.restoreSlot(key)) {
      this.prefixKey = key;
      this.opts.log('info', 'restored cached system prefix');
      return;
    }
    const t = performance.now();
    await chat(server.endpoint, { messages: [{ role: 'system', content: systemText }, { role: 'user', content: 'ready' }], maxTokens: 1, signal });
    this.opts.log('info', `prefilled system prefix in ${Math.round(performance.now() - t)} ms`);
    if (await server.saveSlot(key)) this.prefixKey = key;
  }

  get vision(): boolean {
    const endpoint = this.opts.settings().endpoint;
    if (endpoint?.role === 'primary') return false;
    return !!this.located?.mmproj;
  }

  private endpointFor(role: 'primary' | 'escalation'): ChatEndpoint | null {
    const e = this.opts.settings().endpoint;
    if (!e || e.role !== role) return null;
    return { url: e.url, model: e.model, apiKey: e.apiKeyRef ? process.env[e.apiKeyRef] : undefined, llamaExtensions: false };
  }

  /** The Pilot the agent loop uses. Loads lazily; restarts a crashed server once. */
  pilot(): Pilot {
    const self = this;
    return {
      get vision() {
        return self.vision;
      },
      async complete(call: PilotCall): Promise<ChatResponse> {
        const escalation = call.thinking ? self.endpointFor('escalation') : null;
        const primary = self.endpointFor('primary');
        if (escalation || primary) {
          return chat((escalation ?? primary)!, { ...call, grammar: undefined, thinking: false });
        }
        for (let attempt = 0; ; attempt++) {
          const server = await self.ensureServer(call.signal);
          try {
            const r = await chat(server.endpoint, call);
            self.touch();
            return r;
          } catch (error) {
            if (attempt === 0 && !server.running && !call.signal.aborted) {
              self.opts.log('warn', `pilot crashed (${(error as Error).message}); restarting`);
              self.prefixKey = null;
              continue;
            }
            throw error;
          }
        }
      },
    };
  }

  /** Prefill and decode speed for the tier table and calibration (§3.2). */
  async calibrate(signal?: AbortSignal): Promise<{ prefillTokPerSec: number; decodeTokPerSec: number; loadMs: number }> {
    const server = await this.ensureServer(signal);
    const filler = Array.from({ length: 220 }, (_, i) => `#${i} button "Item ${i}" enabled`).join('\n');
    const r = await chat(server.endpoint, {
      messages: [{ role: 'user', content: `${crypto.randomUUID()}\n${filler}\nCount to forty in words, separated by spaces.` }],
      maxTokens: 64,
      signal,
    });
    return {
      prefillTokPerSec: r.timings.promptMs ? Math.round((r.timings.promptEvaluated / r.timings.promptMs) * 1000) : 0,
      decodeTokPerSec: r.timings.predictedMs ? Math.round((r.timings.predictedTokens / r.timings.predictedMs) * 1000) : 0,
      loadMs: Math.round(server.loadMs),
    };
  }

  shutdown(): void {
    this.cancelDownload();
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.server?.stop();
    this.server = null;
  }
}
