/**
 * Voice engine API used by kelpie-core. Implementation: ./engine-host.ts
 * forks ./engine/child.ts (sherpa-onnx, CPU only) so a native crash costs one
 * utterance, not core.
 */
export interface VoiceModelPaths {
  /** Parakeet transducer directory: encoder.int8.onnx, decoder.int8.onnx, joiner.int8.onnx, tokens.txt */
  dictationDir: string;
  /** silero_vad.onnx */
  vadPath: string;
  /** Speaker embedding model (optional): finals then carry the speaker's voiceprint. */
  speakerPath?: string;
}

/** `utterance` numbers VAD utterances within one listen; times are ms of that listen's audio. */
export type ListenEvent =
  | { type: 'speech'; utterance: number; t0: number } // the VAD heard speech start
  // tail: only the latest moments of a long utterance (while Kelpie works, for "stop")
  | { type: 'partial'; utterance: number; text: string; tail?: boolean }
  // one per VAD utterance; voice: the speaker's voiceprint when a speaker model is loaded
  | { type: 'final'; utterance: number; text: string; t0: number; t1: number; voice?: Float32Array }
  | { type: 'level'; rms: number }
  | { type: 'error'; message: string };

export interface ListenHandle {
  /** 16 kHz mono Int16 PCM. */
  accept(pcm: Int16Array): void;
  /** 'head': partials only for the first moments of each utterance (wake word); 'all': throughout; 'tail': the head, then only the latest moments. */
  setPartials(mode: 'all' | 'head' | 'tail'): void;
  /** Flush: resolves with the full transcript (all finals joined) once decoding is done. */
  stop(): Promise<string>;
  cancel(): void;
}

export interface VoiceEngine {
  /** Loads models in the child; idempotent. */
  warm(): Promise<void>;
  listen(opts: { onEvent: (e: ListenEvent) => void; hotwords?: string[] }): ListenHandle;
  /** System voice (`say`); resolves when finished. */
  speak(text: string): Promise<void>;
  stopSpeaking(): void;
  /** Load the speaker model (once downloaded): later finals carry voiceprints. */
  setSpeakerModel?(path: string): void;
  dispose(): Promise<void>;
}
