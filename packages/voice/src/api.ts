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
}

/** `utterance` numbers VAD utterances within one listen; times are ms of that listen's audio. */
export type ListenEvent =
  | { type: 'speech'; utterance: number; t0: number } // the VAD heard speech start
  | { type: 'partial'; utterance: number; text: string }
  | { type: 'final'; utterance: number; text: string; t0: number; t1: number } // one per VAD utterance
  | { type: 'level'; rms: number }
  | { type: 'error'; message: string };

export interface ListenHandle {
  /** 16 kHz mono Int16 PCM. */
  accept(pcm: Int16Array): void;
  /** 'head': partials only for the first moments of each utterance (wake word); 'all': throughout. */
  setPartials(mode: 'all' | 'head'): void;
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
  dispose(): Promise<void>;
}
