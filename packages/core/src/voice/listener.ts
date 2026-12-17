/**
 * The always-on listener: turns a continuous stream of VAD utterances into
 * commands.
 *
 *   ambient    the mic is on; each utterance is checked for the wake word and
 *              otherwise dropped (only its first moments are decoded live)
 *   addressed  the user said the name, pressed the talk hotkey, or is
 *              answering a question Kelpie asked; utterances are collected
 *              into the command until a natural pause sends it
 *   conversation  after a command: the next thing said is the next command,
 *              no name needed, until "stop listening" or a quiet minute
 *              (counted from when Kelpie is done working and talking)
 *   off        no stream (always-listening is off and no hotkey session)
 *
 * A pause is the VAD closing an utterance (~0.45 s of silence) plus
 * `endpointMs` more without new speech; longer when the command so far
 * sounds unfinished ("email Dana that"). New speech during the wait cancels
 * it. Each pause also tells core the command so far (`onPause`), so it can
 * start the first model turn before the user is done (speculation); the
 * command itself is only acted on once sent.
 *
 * Pure apart from timers and the handle it opens, so tests drive it with
 * fakes and mock timers.
 */

import { clearlyNotWake, controlWord, matchWake, soundsUnfinished } from './wake.ts';

export type ListenEventIn =
  | { type: 'speech'; utterance: number; t0: number }
  | { type: 'partial'; utterance: number; text: string }
  | { type: 'final'; utterance: number; text: string; t0: number; t1: number }
  | { type: 'level'; rms: number }
  | { type: 'error'; message: string };

export interface ListenHandleLike {
  accept(pcm: Int16Array): void;
  setPartials?(mode: 'all' | 'head'): void;
  stop(): Promise<string>;
  cancel(): void;
}

export type Via = 'wake' | 'hotkey' | 'answer' | 'conversation';
export type ListenerState = 'off' | 'ambient' | 'conversation' | 'addressed';

export interface CommandInfo {
  via: Via;
  /** performance.now() when Kelpie was addressed. */
  addressedAt: number;
}

export interface ListenerDeps {
  open(onEvent: (e: ListenEventIn) => void): ListenHandleLike;
  wakeWord(): string;
  /** Kelpie is speaking right now: speech starting now is its own voice. */
  selfSpeaking(): boolean;
  /** A task asked the user something: speech answers it without the name. */
  expectingAnswer(): boolean;
  /** Kelpie is working or talking: the conversation's quiet clock waits. */
  busy(): boolean;
  onState(state: ListenerState, via?: Via): void;
  onPartial(text: string): void;
  onLevel(rms: number): void;
  /** Just addressed: a good moment to look at the screen and warm the model. */
  onWarm(): void;
  /** A pause with a command so far: speculate on it. */
  onPause(text: string): void;
  /** Speech resumed after a pause: speculation on the old text is stale. */
  onResume(): void;
  onCommand(text: string, info: CommandInfo): void;
  log(level: 'debug' | 'info' | 'warn', message: string): void;
}

export const TIMING = {
  /** Extra silence after the VAD closes an utterance before sending. */
  endpointMs: 550,
  /** The same when the command sounds unfinished. */
  unfinishedMs: 1600,
  /** After just the name ("Kelpie?"), how long to wait for the command. */
  wakeOnlyMs: 6000,
  /** After the hotkey, how long to wait for any speech. */
  hotkeyQuietMs: 8000,
  /** Longest command; sent when reached. */
  maxAddressedMs: 60_000,
  /** A conversation ends after this long with nobody talking and Kelpie idle. */
  conversationMs: 60_000,
  /** Reopen the ambient stream this often (bounds per-listen state). */
  rotateMs: 5 * 60_000,
};

interface Addressed {
  via: Via;
  at: number;
  /** Utterances at or after this one belong to the command. */
  fromUtt: number;
  wakeUtt: number | null;
  parts: Map<number, string>;
}

export class VoiceListener {
  private deps: ListenerDeps;
  private handle: ListenHandleLike | null = null;
  private mode: 'off' | 'ambient' | 'session' = 'off';
  private addressed: Addressed | null = null;
  private ignored = new Set<number>();
  private notWake = new Set<number>();
  private openUtt: number | null = null;
  private lastUtt = -1;
  private openedAt = 0;
  private endpointTimer: NodeJS.Timeout | null = null;
  private quietTimer: NodeJS.Timeout | null = null;
  private maxTimer: NodeJS.Timeout | null = null;
  private convTimer: NodeJS.Timeout | null = null;
  private conversing = false;

  constructor(deps: ListenerDeps) {
    this.deps = deps;
  }

  get state(): ListenerState {
    if (this.mode === 'off') return 'off';
    if (this.addressed) return 'addressed';
    return this.conversing ? 'conversation' : 'ambient';
  }

  get ambient(): boolean {
    return this.mode === 'ambient';
  }

  /** The mic stays on; answer to the wake word. */
  startAmbient(): void {
    if (this.mode === 'ambient') return;
    if (this.mode === 'off') this.openHandle();
    this.mode = 'ambient';
    if (!this.addressed) {
      this.handle?.setPartials?.('head');
      this.deps.onState('ambient');
    }
  }

  /** One command from a hotkey press with always-listening off. */
  startSession(): void {
    if (this.mode === 'off') {
      this.openHandle();
      this.mode = 'session';
    }
    this.address('hotkey');
  }

  accept(pcm: Int16Array): void {
    if (!this.handle) return;
    this.handle.accept(pcm);
    if (this.mode === 'ambient' && !this.addressed && this.openUtt === null && performance.now() - this.openedAt > TIMING.rotateMs) this.rotate();
  }

  /** The hotkey: address now (no name needed), or send if already addressed. */
  press(): void {
    if (this.mode === 'off') this.startSession();
    else if (this.addressed) this.send();
    else this.address('hotkey');
  }

  address(via: Via): void {
    if (this.addressed || this.mode === 'off') return;
    this.addressed = { via, at: performance.now(), fromUtt: this.openUtt ?? this.lastUtt + 1, wakeUtt: null, parts: new Map() };
    this.handle?.setPartials?.('all');
    this.deps.onState('addressed', via);
    this.deps.onWarm();
    if (via !== 'answer') this.armQuiet(via === 'hotkey' ? TIMING.hotkeyQuietMs : TIMING.wakeOnlyMs);
    this.clear('max');
    this.maxTimer = setTimeout(() => {
      this.deps.log('info', 'voice: longest command reached; sending');
      this.send();
    }, TIMING.maxAddressedMs);
  }

  /** Send what has been said so far. */
  send(): void {
    const a = this.addressed;
    if (!a) return;
    const text = this.commandText();
    // Hand the command over before announcing the state change, so the task
    // is already running when the UI hears the new state.
    this.addressed = null;
    if (controlWord(text) === 'sleep') {
      this.deps.log('info', 'voice: stop listening; waiting for the name again');
      this.conversing = false;
    } else if (text) {
      this.deps.onCommand(text, { via: a.via, addressedAt: a.at });
      if (this.mode === 'ambient') this.conversing = true;
    } else this.deps.log('debug', 'voice: addressed but nothing said');
    this.endAddressed();
  }

  /** Drop the command being spoken (the stop hotkey); also ends a conversation. */
  cancel(): void {
    if (!this.addressed) {
      if (this.mode === 'session') this.close();
      else if (this.conversing) this.endConversation();
      return;
    }
    this.conversing = false;
    this.endAddressed();
  }

  /** Kelpie finished working or talking: restart the conversation's quiet clock. */
  keepConversation(): void {
    if (this.conversing && !this.addressed) this.armConversation();
  }

  /** Back to answering only to the name. */
  endConversation(): void {
    if (!this.conversing) return;
    this.conversing = false;
    this.clear('conv');
    if (!this.addressed && this.mode === 'ambient') {
      this.handle?.setPartials?.('head');
      this.deps.onState('ambient');
    }
  }

  /** The mic is going away: send what was said, then close. */
  stop(): void {
    if (this.addressed) this.send();
    this.close();
  }

  dispose(): void {
    this.clearAll();
    this.clear('conv');
    this.conversing = false;
    this.handle?.cancel();
    this.handle = null;
    this.mode = 'off';
  }

  // ── Internals ───────────────────────────────────────────────────────────

  private openHandle(): void {
    this.handle = this.deps.open((e) => this.onEvent(e));
    this.openedAt = performance.now();
    this.openUtt = null;
    this.lastUtt = -1;
    this.ignored.clear();
    this.notWake.clear();
  }

  private rotate(): void {
    const old = this.handle;
    this.openHandle();
    this.handle?.setPartials?.('head');
    old?.cancel();
  }

  private close(): void {
    this.clearAll();
    this.clear('conv');
    this.conversing = false;
    this.handle?.cancel();
    this.handle = null;
    const was = this.mode;
    this.mode = 'off';
    if (was !== 'off') this.deps.onState('off');
  }

  private endAddressed(): void {
    this.addressed = null;
    this.clearAll();
    if (this.mode === 'session') {
      this.close();
      return;
    }
    if (this.mode === 'ambient') {
      this.handle?.setPartials?.('head');
      if (this.openUtt !== null) this.ignored.add(this.openUtt);
      if (this.conversing) {
        this.deps.onState('conversation');
        this.armConversation();
        return;
      }
      this.clear('conv');
      this.deps.onState('ambient');
      if (this.openUtt === null) this.rotate();
    }
  }

  private armConversation(): void {
    this.clear('conv');
    this.convTimer = setTimeout(() => {
      this.convTimer = null;
      if (!this.conversing) return;
      if (this.addressed || this.openUtt !== null || this.deps.busy()) {
        this.armConversation();
        return;
      }
      this.deps.log('info', 'voice: conversation went quiet; waiting for the name again');
      this.endConversation();
    }, TIMING.conversationMs);
  }

  private commandText(): string {
    const a = this.addressed;
    if (!a) return '';
    return [...a.parts.entries()]
      .sort((x, y) => x[0] - y[0])
      .map(([, t]) => t.trim())
      .filter(Boolean)
      .join(' ')
      .trim();
  }

  private onEvent(e: ListenEventIn): void {
    switch (e.type) {
      case 'level':
        if (this.addressed) this.deps.onLevel(e.rms);
        return;
      case 'error':
        this.deps.log('warn', `voice: ${e.message}`);
        return;
      case 'speech':
        this.lastUtt = Math.max(this.lastUtt, e.utterance);
        if (this.deps.selfSpeaking()) {
          this.ignored.add(e.utterance);
          return;
        }
        this.openUtt = e.utterance;
        if (this.addressed) {
          this.clear('endpoint');
          this.clear('quiet');
          this.deps.onResume();
        } else if (this.mode !== 'off' && this.deps.expectingAnswer()) {
          this.address('answer');
          if (this.addressed) (this.addressed as Addressed).fromUtt = e.utterance;
        } else if (this.mode === 'ambient' && this.conversing) {
          // In a conversation everything said is for Kelpie (during a task it steers it); the name is optional.
          this.clear('conv');
          this.address('conversation');
          const a = this.addressed as Addressed | null;
          if (a) {
            a.fromUtt = e.utterance;
            a.wakeUtt = e.utterance;
          }
        }
        return;
      case 'partial':
        this.onPartialEvent(e.utterance, e.text);
        return;
      case 'final':
        this.onFinalEvent(e.utterance, e.text);
        return;
      default:
    }
  }

  private onPartialEvent(u: number, text: string): void {
    this.lastUtt = Math.max(this.lastUtt, u);
    if (this.ignored.has(u)) return;
    if (!this.addressed) {
      if (this.mode !== 'ambient' || this.notWake.has(u)) return;
      const m = matchWake(text, this.deps.wakeWord());
      if (m) {
        this.address('wake');
        const a = this.addressed as Addressed | null;
        if (!a) return;
        a.fromUtt = u;
        a.wakeUtt = u;
        a.parts.set(u, m.rest);
        if (m.rest) this.clear('quiet');
        this.deps.onPartial(this.commandText());
      } else if (clearlyNotWake(text, this.deps.wakeWord())) {
        this.notWake.add(u);
      }
      return;
    }
    const a = this.addressed;
    if (u < a.fromUtt) return;
    if (u === a.wakeUtt) {
      const m = matchWake(text, this.deps.wakeWord());
      if (m) a.parts.set(u, m.rest);
      else if (a.via === 'conversation') a.parts.set(u, text);
    } else {
      a.parts.set(u, text);
    }
    if (this.commandText()) this.clear('quiet');
    this.deps.onPartial(this.commandText());
  }

  private onFinalEvent(u: number, text: string): void {
    this.lastUtt = Math.max(this.lastUtt, u);
    if (this.openUtt === u) this.openUtt = null;
    // "Stop" works any time Kelpie is busy (working, asking, talking): no name,
    // even over Kelpie's own voice. Stopping is always the safe direction.
    if (!this.addressed && this.mode !== 'off' && this.deps.busy() && controlWord(text) === 'stop') {
      this.ignored.delete(u);
      this.notWake.delete(u);
      this.deps.log('info', 'voice: stop');
      this.deps.onCommand(text, { via: 'wake', addressedAt: performance.now() });
      return;
    }
    if (this.ignored.delete(u)) return;
    const wasNotWake = this.notWake.delete(u);
    if (!this.addressed) {
      if (this.mode !== 'ambient') return;
      // During a task in a conversation, "stop", "pause" and "stop listening" work without the name.
      if (this.conversing && controlWord(text)) {
        this.address('conversation');
        const c = this.addressed as Addressed | null;
        if (c) {
          c.fromUtt = u;
          c.parts.set(u, text);
          this.send();
        }
        return;
      }
      const m = matchWake(text, this.deps.wakeWord());
      if (!m) {
        if (!wasNotWake) this.deps.log('debug', 'voice: utterance without the wake word dropped');
        return;
      }
      this.address('wake');
      const a = this.addressed as Addressed | null;
      if (!a) return;
      a.fromUtt = u;
      a.wakeUtt = u;
      a.parts.set(u, m.rest);
    } else {
      const a = this.addressed;
      if (u < a.fromUtt) return;
      if (u === a.wakeUtt) {
        const m = matchWake(text, this.deps.wakeWord());
        // The final decode can lose the name the partial heard; keep what we had then.
        if (m) a.parts.set(u, m.rest);
        else if (a.via === 'conversation') a.parts.set(u, text);
      } else {
        a.parts.set(u, text);
      }
    }
    const command = this.commandText();
    this.deps.onPartial(command);
    if (!command && (this.addressed?.via === 'conversation' || this.addressed?.via === 'answer')) {
      // Noise in a conversation: nothing to send, keep the conversation.
      this.endAddressed();
      return;
    }
    if (!command) {
      // Just the name, or noise: wait a while for the actual command.
      this.armQuiet(this.addressed?.via === 'hotkey' ? TIMING.hotkeyQuietMs : TIMING.wakeOnlyMs);
      return;
    }
    this.clear('quiet');
    if (controlWord(command)) {
      this.send();
      return;
    }
    this.clear('endpoint');
    this.deps.onPause(command);
    this.endpointTimer = setTimeout(() => {
      this.endpointTimer = null;
      if (this.openUtt === null) this.send();
    }, soundsUnfinished(command) ? TIMING.unfinishedMs : TIMING.endpointMs);
  }

  private armQuiet(ms: number): void {
    this.clear('quiet');
    this.quietTimer = setTimeout(() => {
      this.quietTimer = null;
      if (!this.addressed || this.openUtt !== null) return;
      if (this.commandText()) this.send();
      else {
        this.deps.log('info', 'voice: addressed but nothing followed; listening for the name again');
        this.endAddressed();
      }
    }, ms);
  }

  private clear(which: 'endpoint' | 'quiet' | 'max' | 'conv'): void {
    const key = `${which}Timer` as 'endpointTimer' | 'quietTimer' | 'maxTimer' | 'convTimer';
    const t = this[key];
    if (t) clearTimeout(t);
    this[key] = null;
  }

  private clearAll(): void {
    this.clear('endpoint');
    this.clear('quiet');
    this.clear('max');
  }
}
