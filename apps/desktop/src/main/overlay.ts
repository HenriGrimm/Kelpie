/**
 * The agent cursor overlay: one transparent, click-through, non-focusable
 * window per display, above everything. Every window gets every cursor and
 * highlight message in global coordinates and draws the part that falls on
 * its display, so a glide across monitors (including negative coordinates)
 * is seamless.
 *
 * The windows are only shown while a task draws something, and they are
 * excluded from capture (setContentProtection; the driver also filters
 * Kelpie's windows out of ScreenCaptureKit).
 */

import { BrowserWindow, screen, type Display } from 'electron';

import type { Rect } from '@kelpie/protocol';

import type { OverlayMsg } from '../shared/ipc.ts';
import { scoped } from './log.ts';
import { createWindow, push, whenLoaded } from './windows.ts';

const log = scoped('overlay');
const IDLE_HIDE_MS = 2500;

export class Overlay {
  private wins = new Map<number, BrowserWindow>();
  private shown = false;
  private hideTimer: NodeJS.Timeout | null = null;
  private highlightSeq = 0;
  private last: { x: number; y: number } | null = null;
  enabled = true;
  reducedMotion = false;
  snapshotMode = false;

  start(): void {
    this.rebuild();
    // display-metrics-changed also fires for work-area changes (menu bar, Dock,
    // Stage Manager) and can arrive in bursts; rebuild once, and only if a
    // display's frame or scale actually changed.
    let timer: NodeJS.Timeout | null = null;
    const rebuild = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        this.rebuild();
      }, 200);
    };
    screen.on('display-added', rebuild);
    screen.on('display-removed', rebuild);
    screen.on('display-metrics-changed', rebuild);
  }

  private layoutKey = '';

  private rebuild(): void {
    const displays = screen.getAllDisplays();
    const key = displays.map((d) => `${d.id}:${d.bounds.x},${d.bounds.y},${d.bounds.width},${d.bounds.height}@${d.scaleFactor}`).join('|');
    if (key === this.layoutKey && [...this.wins.values()].every((w) => !w.isDestroyed())) return;
    this.layoutKey = key;
    const ids = new Set(displays.map((d) => d.id));
    for (const [id, win] of this.wins) {
      if (!ids.has(id)) {
        win.destroy();
        this.wins.delete(id);
      }
    }
    for (const display of displays) {
      const existing = this.wins.get(display.id);
      if (existing && !existing.isDestroyed()) {
        existing.setBounds(display.bounds);
        this.sendOrigin(existing, display);
        continue;
      }
      this.wins.set(display.id, this.create(display));
    }
    log.info(`overlay on ${displays.length} display(s)`);
  }

  private create(display: Display): BrowserWindow {
    const win = createWindow('overlay', 'overlay', {
      ...display.bounds,
      type: process.platform === 'win32' ? 'toolbar' : 'panel',
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      hasShadow: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      focusable: false,
      alwaysOnTop: true,
      enableLargerThanScreen: true,
      roundedCorners: false,
      title: 'Kelpie Cursor',
    });
    win.setIgnoreMouseEvents(true);
    win.setAlwaysOnTop(true, 'screen-saver', 2);
    if (process.platform === 'darwin') {
      win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
      win.setHiddenInMissionControl(true);
    }
    if (!this.snapshotMode) win.setContentProtection(true);
    void whenLoaded(win).then(() => {
      this.sendOrigin(win, display);
      win.setBounds(display.bounds);
      if (this.shown) win.showInactive();
    });
    return win;
  }

  private sendOrigin(win: BrowserWindow, display: Display): void {
    const b = display.bounds;
    push(win, { kind: 'overlay', msg: { kind: 'origin', x: b.x, y: b.y, width: b.width, height: b.height, reducedMotion: this.reducedMotion } });
  }

  private broadcast(msg: OverlayMsg): void {
    for (const win of this.wins.values()) push(win, { kind: 'overlay', msg });
  }

  private show(): void {
    if (this.hideTimer) {
      clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
    if (this.shown) return;
    this.shown = true;
    for (const win of this.wins.values()) {
      if (!win.isDestroyed()) win.showInactive();
    }
  }

  private scheduleHide(ms = IDLE_HIDE_MS): void {
    if (this.hideTimer) clearTimeout(this.hideTimer);
    this.hideTimer = setTimeout(() => {
      this.hideTimer = null;
      this.shown = false;
      for (const win of this.wins.values()) {
        if (!win.isDestroyed()) win.hide();
      }
    }, ms);
  }

  cursor(x: number, y: number, label?: string, click?: boolean): void {
    if (!this.enabled || !Number.isFinite(x) || !Number.isFinite(y)) return;
    this.show();
    // The first point of a task starts at the real pointer, so the glide reads as "Kelpie took a cursor".
    if (!this.last) {
      const p = screen.getCursorScreenPoint();
      this.broadcast({ kind: 'cursor', x: p.x, y: p.y });
    }
    this.last = { x, y };
    this.broadcast({ kind: 'cursor', x, y, ...(label ? { label } : {}), ...(click ? { click } : {}) });
  }

  highlight(rect: Rect, label?: string, ttlMs = 1800): void {
    if (!this.enabled || !Array.isArray(rect) || rect.length !== 4 || !rect.every(Number.isFinite)) return;
    this.show();
    this.highlightSeq += 1;
    this.broadcast({ kind: 'highlight', id: this.highlightSeq, rect, ...(label ? { label } : {}), ttlMs: Math.max(300, Math.min(15_000, ttlMs)) });
  }

  clear(): void {
    this.last = null;
    this.broadcast({ kind: 'clear' });
    if (this.shown) this.scheduleHide(600);
  }

  windows(): BrowserWindow[] {
    return [...this.wins.values()].filter((w) => !w.isDestroyed());
  }

  windowFor(displayId: number): BrowserWindow | undefined {
    return this.wins.get(displayId);
  }

  setReducedMotion(on: boolean): void {
    this.reducedMotion = on;
    for (const display of screen.getAllDisplays()) {
      const win = this.wins.get(display.id);
      if (win) this.sendOrigin(win, display);
    }
  }

  destroy(): void {
    for (const win of this.wins.values()) win.destroy();
    this.wins.clear();
  }
}
