/**
 * Menu bar item. A template icon (Kelpie's head) whose state shows idle,
 * listening (sound arcs) and working (an orbiting dot), and the menu.
 *
 * On Windows it is a notification-area icon: the same shapes, tinted white or
 * black for the taskbar's theme (Windows has no template images), and a left
 * click opens the menu as a right click does.
 */

import fs from 'node:fs';

import { Menu, Tray, nativeImage, nativeTheme, type MenuItemConstructorOptions, type NativeImage } from 'electron';

import type { TierId } from '@kelpie/protocol';
import { TIER_ORDER, TIERS, tiersUpTo, type AppState, type UpdateStatus } from '../shared/ipc.ts';
import { formatCombo } from '../shared/hotkeys.ts';
import { thisComputer } from '../shared/platform.ts';
import { asset } from './paths.ts';
import { scoped } from './log.ts';

const log = scoped('tray');

export type TrayMode = 'idle' | 'listening' | 'working' | 'paused' | 'attention';

export interface TrayActions {
  entry(): void;
  stop(): void;
  resume(): void;
  pause(): void;
  settings(): void;
  onboarding(): void;
  about(): void;
  quit(): void;
  setLogin(on: boolean): void;
  setListening(on: boolean): void;
  /** null: automatic (the best for this Mac). */
  setProfile(tier: TierId | null): void;
  restartCore(): void;
  openLogs(): void;
  checkForUpdates(): void;
  restartToUpdate(): void;
  openReleaseNotes(): void;
}

const WORK_FRAMES = 8;
const IS_WIN = process.platform === 'win32';

function load(name: string): NativeImage {
  const file = asset(`${name}Template.png`);
  if (!fs.existsSync(file)) return nativeImage.createEmpty();
  const img = nativeImage.createFromPath(file);
  if (IS_WIN) return tint(img, taskbarIsDark() ? 255 : 0);
  img.setTemplateImage(true);
  return img;
}

/** Windows 11's taskbar follows the system theme, not the app theme. */
function taskbarIsDark(): boolean {
  try {
    return nativeTheme.shouldUseDarkColorsForSystemIntegratedUI;
  } catch {
    return nativeTheme.shouldUseDarkColors;
  }
}

/**
 * Recolours a black-on-transparent template image to one grey level, keeping
 * its alpha, at every scale it carries. Bitmaps are premultiplied BGRA, so the
 * colour channels are scaled by alpha.
 */
function tint(img: NativeImage, level: number): NativeImage {
  if (img.isEmpty()) return img;
  try {
    const out = nativeImage.createEmpty();
    for (const scaleFactor of img.getScaleFactors()) {
      // getSize is in points; the bitmap is in pixels (points × scale factor).
      const size = img.getSize(scaleFactor);
      const px = Buffer.from(img.toBitmap({ scaleFactor }));
      const width = Math.round(size.width * scaleFactor);
      const height = Math.round(size.height * scaleFactor);
      if (px.length !== width * height * 4) continue;
      for (let i = 0; i < px.length; i += 4) {
        const v = Math.round((level * px[i + 3]!) / 255);
        px[i] = v;
        px[i + 1] = v;
        px[i + 2] = v;
      }
      // Round-trip through PNG: addRepresentation reliably decodes encoded images.
      const png = nativeImage.createFromBitmap(px, { width, height, scaleFactor }).toPNG();
      out.addRepresentation({ scaleFactor, width, height, buffer: png });
    }
    return out.isEmpty() ? img : out;
  } catch (error) {
    log.warn('could not tint the tray icon', error);
    return img;
  }
}

export class KelpieTray {
  private tray: Tray | null = null;
  private images: Record<string, NativeImage> = {};
  private frames: NativeImage[] = [];
  private frame = 0;
  private animTimer: NodeJS.Timeout | null = null;
  private mode: TrayMode = 'idle';
  private readonly actions: TrayActions;

  constructor(actions: TrayActions) {
    this.actions = actions;
  }

  start(): void {
    this.loadImages();
    let image = this.images.idle!;
    if (image.isEmpty()) {
      log.warn('tray icons missing; using a text title');
      // Windows has no tray titles: fall back to the app icon there.
      if (IS_WIN) image = nativeImage.createFromPath(asset('icon.png')).resize({ width: 32, height: 32 });
    }
    this.tray = new Tray(image);
    if (image.isEmpty() && !IS_WIN) this.tray.setTitle('Kelpie');
    this.tray.setToolTip('Kelpie');
    if (process.platform === 'darwin') this.tray.setIgnoreDoubleClickEvents(true);
    if (IS_WIN) {
      // Windows convention: right click opens the menu by itself; make a left click do the same.
      this.tray.on('click', () => this.tray?.popUpContextMenu());
      // The taskbar's theme changed: re-tint for it.
      nativeTheme.on('updated', () => {
        if (!this.tray) return;
        this.loadImages();
        const mode = this.mode;
        this.mode = 'idle';
        const idle = this.images.idle;
        if (idle && !idle.isEmpty()) this.tray.setImage(idle);
        this.setMode(mode);
      });
    }
  }

  private loadImages(): void {
    this.images = {
      idle: load('tray-idle'),
      listening: load('tray-listening'),
      paused: load('tray-paused'),
      attention: load('tray-attention'),
    };
    this.frames = Array.from({ length: WORK_FRAMES }, (_, i) => load(`tray-working-${i}`));
  }

  setMode(mode: TrayMode): void {
    if (!this.tray || mode === this.mode) return;
    this.mode = mode;
    if (this.animTimer) {
      clearInterval(this.animTimer);
      this.animTimer = null;
    }
    if (mode === 'working' && this.frames.every((f) => !f.isEmpty())) {
      this.animTimer = setInterval(() => {
        this.frame = (this.frame + 1) % this.frames.length;
        this.tray?.setImage(this.frames[this.frame]!);
      }, 110);
      return;
    }
    const img = this.images[mode] ?? this.images.idle;
    if (img && !img.isEmpty()) this.tray.setImage(img);
  }

  update(state: AppState, task: { phase: string; request: string } | null): void {
    if (!this.tray) return;
    const s = state.status;
    const perms = s?.permissions;
    const driverLabel: Record<string, string> = {
      missing: 'Not installed',
      not_registered: 'Not set up',
      connecting: 'Connecting…',
      connected: 'Connected',
      error: 'Error',
    };
    const coreLabel: Record<string, string> = {
      starting: 'Starting…',
      up: 'Running',
      restarting: 'Restarting…',
      failed: 'Stopped (crashed)',
      missing: 'Not built',
      mock: 'Demo mode',
    };
    const modelState = (() => {
      if (!s || s.models.length === 0) return 'Unknown';
      const states = s.models.map((m) => m.state);
      if (states.includes('error')) return 'Error';
      if (states.includes('downloading')) return 'Downloading…';
      if (states.includes('loading')) return 'Loading…';
      if (states.includes('absent')) return 'Not downloaded';
      if (states.every((x) => x === 'warm')) return 'Ready';
      return 'Ready (cold)';
    })();
    const yes = (b: boolean | undefined) => (b ? 'Allowed' : 'Not allowed');
    const paused = task?.phase === 'paused';
    const busy = !!task && task.phase !== 'idle';
    const entry = formatCombo(state.prefs.entryHotkey);

    const status: MenuItemConstructorOptions[] = [
      { label: `Engine: ${coreLabel[state.core.state] ?? state.core.state}`, enabled: false },
      { label: `Driver: ${s ? (driverLabel[s.driver] ?? s.driver) : '—'}`, enabled: false },
      // Windows has no Accessibility or Screen Recording grants.
      ...(IS_WIN
        ? []
        : [
            { label: `Accessibility: ${perms ? yes(perms.accessibility) : '—'}`, enabled: false },
            { label: `Screen Recording: ${perms ? yes(perms.screenRecording) : '—'}`, enabled: false },
          ]),
      { label: `Microphone: ${state.microphone === 'granted' ? 'Allowed' : state.microphone === 'not-determined' ? 'Not asked yet' : 'Not allowed'}`, enabled: false },
      { label: `Models: ${modelState}`, enabled: false },
    ];
    if (state.core.state === 'failed' || state.core.state === 'restarting') {
      status.push({ label: 'Restart Engine', click: () => this.actions.restartCore() });
    }

    const template: MenuItemConstructorOptions[] = [
      { label: `Do something…\t${entry}`, click: () => this.actions.entry() },
      {
        label: `Listen for “${truncate(state.settings.wakeWord, 24)}”`,
        type: 'checkbox',
        checked: state.settings.alwaysListening,
        toolTip: `Keep the microphone on so you can just say the name. Speech stays on ${thisComputer()}.`,
        click: (item) => this.actions.setListening(item.checked),
      },
      {
        label: `Profile: ${TIERS[state.status?.tier ?? state.detectedTier].name}`,
        submenu: [
          { label: `Automatic (${TIERS[state.detectedTier].name})`, type: 'radio', checked: !state.settings.tierOverride, click: () => this.actions.setProfile(null) },
          { type: 'separator' },
          ...TIER_ORDER.map((t): MenuItemConstructorOptions => {
            const ok = tiersUpTo(state.detectedTier).includes(t);
            return { label: ok ? `${TIERS[t].name} · ${TIERS[t].download}` : `${TIERS[t].name} · needs ${TIERS[t].ram}`, type: 'radio', enabled: ok, checked: state.settings.tierOverride === t, click: () => this.actions.setProfile(t) };
          }),
        ],
      },
      ...(busy ? [{ label: `Now: ${truncate(task!.request || task!.phase, 42)}`, enabled: false } as MenuItemConstructorOptions] : []),
      { label: `Stop\t${formatCombo(state.settings.stopHotkey)}`, enabled: busy, click: () => this.actions.stop() },
      paused
        ? { label: `Resume\t${formatCombo(state.settings.pushToTalk)}`, click: () => this.actions.resume() }
        : { label: 'Pause', enabled: busy, toolTip: 'Moving the mouse or typing also pauses Kelpie.', click: () => this.actions.pause() },
      { type: 'separator' },
      { label: 'Status', enabled: false },
      ...status,
      { type: 'separator' },
      { label: 'Settings…', ...(IS_WIN ? {} : { accelerator: 'Command+,' }), click: () => this.actions.settings() },
      ...(state.settings.onboarded ? [] : [{ label: 'Finish Setup…', click: () => this.actions.onboarding() } as MenuItemConstructorOptions]),
      { label: 'Open at Login', type: 'checkbox', checked: state.openAtLogin, click: (item) => this.actions.setLogin(item.checked) },
      { label: 'Open Logs', click: () => this.actions.openLogs() },
      { type: 'separator' },
      { label: 'About Kelpie', click: () => this.actions.about() },
      { label: `Version ${state.version}${state.mock ? ' (demo)' : ''}`, enabled: false },
      ...this.updateItems(state.update),
      { type: 'separator' },
      { label: 'Quit Kelpie', ...(IS_WIN ? {} : { accelerator: 'Command+Q' }), click: () => this.actions.quit() },
    ];
    this.tray.setContextMenu(Menu.buildFromTemplate(template));
    const tip = busy ? `Kelpie: ${task!.request || task!.phase}` : 'Kelpie';
    this.tray.setToolTip(tip);
  }

  /** Check for Updates…, or where an update stands, and Restart to Update once it's ready. */
  private updateItems(u: UpdateStatus): MenuItemConstructorOptions[] {
    const check: MenuItemConstructorOptions = { label: 'Check for Updates…', click: () => this.actions.checkForUpdates() };
    switch (u.state) {
      case 'unsupported':
        return [{ ...check, toolTip: 'This copy of Kelpie can’t update itself.' }];
      case 'checking':
        return [{ label: 'Checking for Updates…', enabled: false }];
      case 'downloading':
        return [{ label: `Downloading Kelpie ${u.version ?? ''}${u.percent ? ` (${u.percent}%)` : '…'}`, enabled: false }];
      case 'ready':
        return [
          u.installQueued
            ? { label: `Restart to Update When This Task Ends`, type: 'checkbox', checked: true, toolTip: 'Click to cancel.', click: () => this.actions.restartToUpdate() }
            : { label: `Restart to Update to ${u.version}`, click: () => this.actions.restartToUpdate() },
          { label: `What’s New in ${u.version}…`, click: () => this.actions.openReleaseNotes() },
        ];
      case 'error':
        return [{ ...check, toolTip: u.error ?? undefined }];
      default:
        return [check];
    }
  }

  destroy(): void {
    if (this.animTimer) clearInterval(this.animTimer);
    this.tray?.destroy();
    this.tray = null;
  }
}

function truncate(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}
