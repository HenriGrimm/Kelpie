/**
 * Speech output through the macOS system voice (`/usr/bin/say`).
 *
 * The default TTS on every tier: Kokoro's phonemizer is GPL (docs/PLAN.md §4).
 * Text goes to `say` as an argument after `--`, never through a shell, so no
 * text can be read as an option or a command. Calls queue: each `speak`
 * resolves when its own text has been spoken (or was stopped). `stop` kills
 * what is speaking and drops the queue.
 */

import { spawn } from 'node:child_process';
import type { ChildProcess, SpawnOptions } from 'node:child_process';

export const SAY_PATH = '/usr/bin/say';
/** `say` takes the whole text as one argument; very long text is cut at a word. */
const MAX_TEXT_CHARS = 20_000;

export interface SpeakerOptions {
  sayPath?: string;
  /** Arguments before `say`'s own (Windows: ["--say"] with kelpie-driver.exe as sayPath). */
  sayPrefix?: string[];
  /** `say -v` voice name; the system default when omitted. */
  voice?: string;
  /** `say -r` words per minute. */
  rate?: number;
  spawn?: (command: string, args: string[], options: SpawnOptions) => ChildProcess;
}

interface Job {
  text: string;
  resolve: () => void;
  reject: (error: Error) => void;
}

/** Prepare text for `say`: drop control characters, collapse space, bound length. */
export function textForSay(text: string): string {
  let clean = String(text ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (clean.length > MAX_TEXT_CHARS) {
    const cut = clean.lastIndexOf(' ', MAX_TEXT_CHARS);
    clean = clean.slice(0, cut > 0 ? cut : MAX_TEXT_CHARS);
  }
  return clean;
}

/** Arguments for `say`: options first, then `--` and the text. */
export function sayArgs(text: string, options: { voice?: string; rate?: number } = {}): string[] {
  const args: string[] = [];
  if (options.voice) args.push('-v', options.voice);
  if (options.rate && Number.isFinite(options.rate)) args.push('-r', String(Math.round(options.rate)));
  args.push('--', text);
  return args;
}

export class SystemSpeaker {
  readonly sayPath: string;
  readonly sayPrefix: string[];
  voice: string | undefined;
  rate: number | undefined;
  private readonly spawnProcess: (command: string, args: string[], options: SpawnOptions) => ChildProcess;
  private readonly queue: Job[] = [];
  private current: { job: Job; child: ChildProcess; stopped: boolean } | null = null;

  constructor(options: SpeakerOptions = {}) {
    this.sayPath = options.sayPath ?? SAY_PATH;
    this.sayPrefix = options.sayPrefix ?? [];
    this.voice = options.voice;
    this.rate = options.rate;
    this.spawnProcess = options.spawn ?? spawn;
  }

  get speaking(): boolean {
    return this.current !== null;
  }

  speak(text: string): Promise<void> {
    const clean = textForSay(text);
    if (!/[\p{L}\p{N}]/u.test(clean)) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      this.queue.push({ text: clean, resolve, reject });
      this.next();
    });
  }

  /** Stop speaking now; every queued and current `speak` resolves. */
  stop(): void {
    for (const job of this.queue.splice(0)) job.resolve();
    const current = this.current;
    if (current && !current.stopped) {
      current.stopped = true;
      try {
        current.child.kill('SIGTERM');
      } catch {
        // already gone
      }
    }
  }

  private next(): void {
    if (this.current) return;
    const job = this.queue.shift();
    if (!job) return;
    let child: ChildProcess;
    try {
      child = this.spawnProcess(this.sayPath, [...this.sayPrefix, ...sayArgs(job.text, { voice: this.voice, rate: this.rate })], {
        stdio: ['ignore', 'ignore', 'pipe'],
        shell: false,
      });
    } catch (error) {
      job.reject(error instanceof Error ? error : new Error(String(error)));
      this.next();
      return;
    }
    const current = { job, child, stopped: false };
    this.current = current;
    let stderr = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < 2000) stderr += chunk.toString();
    });
    let settled = false;
    const finish = (error: Error | null) => {
      if (settled) return;
      settled = true;
      if (this.current === current) this.current = null;
      if (error && !current.stopped) job.reject(error);
      else job.resolve();
      this.next();
    };
    child.once('error', (error) => finish(error));
    child.once('close', (code, signal) => {
      if (code === 0 || current.stopped) finish(null);
      else finish(new Error(`say exited with ${signal ?? `code ${code}`}${stderr ? `: ${stderr.trim()}` : ''}`));
    });
  }
}
