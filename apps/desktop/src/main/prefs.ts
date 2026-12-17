/**
 * App-local preferences (things core doesn't own) and a mirror of the last
 * settings core reported, so the app can decide about onboarding and
 * hotkeys while core is still starting or down.
 */

import fs from 'node:fs';
import path from 'node:path';

import type { Settings } from '@kelpie/protocol';
import { DEFAULT_SETTINGS } from '@kelpie/protocol';

import type { AppPrefs } from '../shared/ipc.ts';
import { scoped } from './log.ts';

const log = scoped('prefs');

export const DEFAULT_PREFS: AppPrefs = { entryHotkey: 'ctrl+alt+k' };

interface Stored {
  prefs: AppPrefs;
  lastSettings: Settings | null;
}

export class PrefsStore {
  private file: string;
  private data: Stored;

  constructor(dir: string) {
    this.file = path.join(dir, 'app-prefs.json');
    this.data = { prefs: { ...DEFAULT_PREFS }, lastSettings: null };
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Partial<Stored>;
      this.data = {
        prefs: { ...DEFAULT_PREFS, ...(raw.prefs ?? {}) },
        lastSettings: raw.lastSettings ? { ...DEFAULT_SETTINGS, ...raw.lastSettings } : null,
      };
    } catch {
      /* first run */
    }
  }

  get prefs(): AppPrefs {
    return this.data.prefs;
  }

  get lastSettings(): Settings | null {
    return this.data.lastSettings;
  }

  setPrefs(patch: Partial<AppPrefs>): AppPrefs {
    this.data.prefs = { ...this.data.prefs, ...patch };
    this.save();
    return this.data.prefs;
  }

  rememberSettings(settings: Settings): void {
    this.data.lastSettings = settings;
    this.save();
  }

  private save(): void {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
      fs.renameSync(tmp, this.file);
    } catch (error) {
      log.warn('could not save prefs', error);
    }
  }
}
