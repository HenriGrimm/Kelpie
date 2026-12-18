/**
 * What stands between Kelpie and working, in the order to fix it. The menu
 * bar shows the first problem as its status line, Settings › Permissions
 * leads with it, and a task that fails for one of them says so in the HUD.
 *
 * Pure: shared by the main process and the renderers, and tested in Node.
 */

import type { AppState } from './ipc.ts';
import { isWindows, osSettingsName, thisComputer } from './platform.ts';

export type ProblemFix =
  /** Restart Kelpie's engine. */
  | { kind: 'restart-core' }
  /** Open the onboarding window. */
  | { kind: 'onboarding' }
  /** Open Kelpie's Settings at a page. */
  | { kind: 'settings'; section: 'permissions' | 'models' };

export interface Problem {
  id: 'engine-missing' | 'engine-failed' | 'setup' | 'driver' | 'screen-recording' | 'accessibility' | 'microphone' | 'models' | 'speech';
  /** Short, for the menu's status line: "Screen Recording is off". */
  title: string;
  /** What it means for the user, one sentence. */
  detail: string;
  fix: ProblemFix;
  /** The fix as a menu item or button: "Fix in Settings…". */
  fixLabel: string;
}

const IN_SETTINGS = 'Fix in Settings…';

/** Every current problem, most important first. Transient states (starting, connecting, downloading) aren't problems. */
export function problems(state: AppState): Problem[] {
  const out: Problem[] = [];
  const core = state.core.state;
  if (core === 'missing') {
    out.push({ id: 'engine-missing', title: 'Kelpie’s engine isn’t built', detail: state.core.detail || 'Build it first with npm run build:app.', fix: { kind: 'settings', section: 'permissions' }, fixLabel: 'Open Settings…' });
    return out;
  }
  if (core === 'failed') {
    out.push({ id: 'engine-failed', title: 'Kelpie’s engine stopped', detail: 'It crashed and didn’t start again on its own.', fix: { kind: 'restart-core' }, fixLabel: 'Restart Engine' });
    return out;
  }
  if (!state.settings.onboarded) {
    out.push({ id: 'setup', title: 'Kelpie isn’t set up yet', detail: 'A few permissions and a model download are left.', fix: { kind: 'onboarding' }, fixLabel: 'Finish Setup…' });
  }
  const s = state.status;
  if (s) {
    if (s.driver === 'missing' || s.driver === 'not_registered' || s.driver === 'error') {
      const detail =
        s.driver === 'missing'
          ? 'KelpieDriver isn’t in this build of Kelpie.'
          : s.driver === 'not_registered'
            ? 'KelpieDriver, the helper that works in your apps, isn’t allowed to run yet.'
            : s.driverDetail || 'KelpieDriver, the helper that works in your apps, stopped.';
      out.push({ id: 'driver', title: 'Kelpie’s screen helper isn’t running', detail, fix: { kind: 'settings', section: 'permissions' }, fixLabel: IN_SETTINGS });
    }
    // Windows has no Accessibility or Screen Recording grants.
    if (!isWindows() && s.permissions) {
      if (!s.permissions.screenRecording) {
        out.push({ id: 'screen-recording', title: 'Screen Recording is off', detail: 'Kelpie can’t see the window it’s working in.', fix: { kind: 'settings', section: 'permissions' }, fixLabel: IN_SETTINGS });
      }
      if (!s.permissions.accessibility) {
        out.push({ id: 'accessibility', title: 'Accessibility is off', detail: 'Kelpie can’t read or press buttons in other apps.', fix: { kind: 'settings', section: 'permissions' }, fixLabel: IN_SETTINGS });
      }
    }
  }
  if (state.microphone === 'denied' || state.microphone === 'restricted') {
    out.push({ id: 'microphone', title: 'The microphone is off', detail: `Kelpie can’t hear you until it’s allowed in ${osSettingsName()}. Typing a task still works.`, fix: { kind: 'settings', section: 'permissions' }, fixLabel: IN_SETTINGS });
  }
  if (s && s.models.length) {
    const broken = s.models.find((m) => m.state === 'error');
    const downloading = s.models.some((m) => m.state === 'downloading');
    if (broken) {
      out.push({ id: 'models', title: 'A model didn’t load', detail: broken.detail || `${broken.name} failed to load.`, fix: { kind: 'settings', section: 'models' }, fixLabel: IN_SETTINGS });
    } else if (!downloading && s.models.some((m) => m.state === 'absent' && m.role !== 'thinker')) {
      out.push({ id: 'models', title: 'Models aren’t downloaded', detail: `Kelpie needs them on ${thisComputer()} before it can do anything.`, fix: { kind: 'settings', section: 'models' }, fixLabel: 'Download in Settings…' });
    }
  }
  if (s?.voice === 'error') {
    out.push({ id: 'speech', title: 'Speech recognition isn’t working', detail: 'Kelpie can’t understand speech right now. Typing a task still works.', fix: { kind: 'settings', section: 'models' }, fixLabel: IN_SETTINGS });
  }
  return out;
}

export function firstProblem(state: AppState): Problem | null {
  return problems(state)[0] ?? null;
}

/** The permission problem behind a task that couldn't act, if there is one. */
export function blockingProblem(state: AppState): Problem | null {
  return problems(state).find((p) => p.id === 'driver' || p.id === 'screen-recording' || p.id === 'accessibility') ?? null;
}
