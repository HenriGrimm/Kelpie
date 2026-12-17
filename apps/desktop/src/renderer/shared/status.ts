/** Human wording for core status, shared by Settings and Onboarding. */

import type { CoreStatus } from '@kelpie/protocol';

import type { AppState } from '../../shared/ipc.ts';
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
