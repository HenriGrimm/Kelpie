/** Human wording for core status, shared by Settings and Onboarding. */

import type { AutonomyLevel, CoreStatus } from '@kelpie/protocol';

import type { AppState } from '../../shared/ipc.ts';
import { isWindows } from '../../shared/platform.ts';
import type { Tone } from './controls.ts';

export function driverStatus(s: CoreStatus | null, state: AppState): { text: string; tone: Tone; detail: string } {
  if (state.core.state === 'missing') return { text: 'Engine not built', tone: 'bad', detail: 'Build kelpie-core first (npm run build:app).' };
  if (!s) return { text: 'Waiting for engine', tone: 'busy', detail: '' };
  switch (s.driver) {
    case 'connected':
      return { text: 'Connected', tone: 'ok', detail: 'KelpieDriver is running.' };
    case 'connecting':
      return { text: 'Connecting…', tone: 'busy', detail: '' };
    case 'not_registered':
      return { text: 'Not set up', tone: 'warn', detail: 'KelpieDriver needs to be registered as a login item.' };
    case 'missing':
      return { text: 'Not installed', tone: 'bad', detail: 'KelpieDriver isn’t in this build.' };
    case 'error':
      return { text: 'Error', tone: 'bad', detail: s.driverDetail ?? '' };
    default:
      return { text: s.driver, tone: 'idle', detail: '' };
  }
}

export function grantStatus(granted: boolean | undefined): { text: string; tone: Tone } {
  if (granted === undefined) return { text: 'Unknown', tone: 'idle' };
  return granted ? { text: 'Allowed', tone: 'ok' } : { text: 'Not allowed', tone: 'warn' };
}

export function micStatus(m: AppState['microphone']): { text: string; tone: Tone } {
  switch (m) {
    case 'granted':
      return { text: 'Allowed', tone: 'ok' };
    case 'denied':
      return { text: 'Denied', tone: 'bad' };
    case 'restricted':
      return { text: 'Restricted', tone: 'bad' };
    case 'not-determined':
      return { text: 'Not asked yet', tone: 'idle' };
    default:
      return { text: 'Unknown', tone: 'idle' };
  }
}

export function modelTone(state: string): { text: string; tone: Tone } {
  switch (state) {
    case 'warm':
      return { text: 'Ready', tone: 'ok' };
    case 'cold':
      return { text: 'Ready (unloaded)', tone: 'ok' };
    case 'loading':
      return { text: 'Loading', tone: 'busy' };
    case 'downloading':
      return { text: 'Downloading', tone: 'busy' };
    case 'absent':
      return { text: 'Not downloaded', tone: 'idle' };
    case 'error':
      return { text: 'Error', tone: 'bad' };
    default:
      return { text: state, tone: 'idle' };
  }
}

export const ROLE_NAMES: Record<string, string> = {
  stt: 'Speech recognition',
  vad: 'Voice detection',
  pilot: 'Pilot (plans and acts)',
  grounder: 'Grounder (finds things on screen)',
  thinker: 'Thinker (hard problems)',
  tts: 'Speech',
};

export function coreStatusText(state: AppState): { text: string; tone: Tone } {
  switch (state.core.state) {
    case 'up':
      return { text: 'Running', tone: 'ok' };
    case 'mock':
      return { text: 'Demo mode', tone: 'warn' };
    case 'starting':
      return { text: 'Starting…', tone: 'busy' };
    case 'restarting':
      return { text: 'Restarting…', tone: 'busy' };
    case 'failed':
      return { text: 'Crashed', tone: 'bad' };
    case 'missing':
      return { text: 'Not built', tone: 'bad' };
    default:
      return { text: state.core.state, tone: 'idle' };
  }
}

/** Where Kelpie's own update stands, for Settings. */
export function updateStatus(u: AppState['update'], now = Date.now()): { text: string; tone: Tone; detail: string } {
  const ago = (t: number | null): string => {
    if (!t) return '';
    const min = Math.round((now - t) / 60_000);
    if (min < 1) return 'just now';
    if (min < 60) return `${min} min ago`;
    const hours = Math.round(min / 60);
    if (hours < 24) return `${hours} h ago`;
    return `${Math.round(hours / 24)} d ago`;
  };
  switch (u.state) {
    case 'unsupported':
      return {
        text: 'Off',
        tone: 'idle',
        detail:
          u.unsupported === 'not-installed'
            ? isWindows()
              ? 'This copy wasn’t installed with the Kelpie installer, so it can’t update itself. Install Kelpie with Kelpie-Setup to get updates.'
              : 'Move Kelpie to the Applications folder to get updates.'
            : u.unsupported === 'unsigned'
              ? 'This build isn’t signed with Kelpie’s Developer ID, so it can’t update itself.'
              : u.unsupported === 'dev'
                ? 'Development builds don’t update themselves.'
                : 'Updates are only available on macOS and Windows.',
      };
    case 'checking':
      return { text: 'Checking…', tone: 'busy', detail: '' };
    case 'downloading':
      return { text: u.percent ? `Downloading ${u.percent}%` : 'Downloading…', tone: 'busy', detail: `Kelpie ${u.version ?? ''} downloads in the background.` };
    case 'ready':
      return { text: `${u.version} ready`, tone: 'ok', detail: u.installQueued ? 'Kelpie restarts to install it when the current task ends.' : 'Restart to install it now, or it installs the next time Kelpie quits.' };
    case 'error':
      return { text: 'Failed', tone: 'warn', detail: u.error ?? 'The last update check failed.' };
    default:
      return { text: 'Up to date', tone: 'ok', detail: u.lastCheckedAt ? `Checked ${ago(u.lastCheckedAt)}.` : u.automatic ? 'Kelpie checks shortly after it starts.' : 'Automatic checks are off.' };
  }
}

// ── Autonomy, in the same words in Settings and Onboarding ──────────────────

export const AUTONOMY_OPTIONS: { value: AutonomyLevel; label: string; hint: string; badge?: string }[] = [
  { value: 'ask', label: 'Ask first', hint: 'Gets on with ordinary steps. Waits for your OK before anything you may want back.' },
  { value: 'auto', label: 'Auto', badge: 'Recommended', hint: 'Gets on with ordinary steps, gives you 3 seconds to stop changes, and waits for your OK on what can’t be undone.' },
  { value: 'full', label: 'Full', hint: 'Never asks. Everything it does goes in the activity log.' },
];

/**
 * What each level does, as the safety classifier decides it (core's
 * safety/classify.ts `decide`): local steps always go ahead, notable ones ask
 * (with a countdown under Auto), irreversible ones wait, the floor is never.
 */
export function AUTONOMY_ROWS(): { what: string; ask: string; auto: string; full: string }[] {
  return [
    { what: 'Type, click or open something', ask: 'Goes ahead', auto: 'Goes ahead', full: 'Goes ahead' },
    { what: 'Change something you may want back, like moving files to the Trash', ask: 'Asks and waits', auto: 'Asks, then goes ahead after 3 s', full: 'Goes ahead' },
    { what: 'Send, delete, pay or anything else that can’t be undone', ask: 'Asks and waits', auto: 'Asks and waits', full: 'Goes ahead' },
    { what: isWindows() ? 'Touch passwords, Credential Manager or security settings' : 'Touch passwords, Keychain or security settings', ask: 'Never', auto: 'Never', full: 'Never' },
  ];
}
