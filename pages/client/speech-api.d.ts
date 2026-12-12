// Browser extensions and the small subset of the pinned on-device runtimes we use.
interface DictationRecognizer {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onresult: ((event: { results: SpeechRecognitionResultList }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  start(): void;
  abort(): void;
  stop(): void;
}

interface Window {
  SpeechRecognition?: new () => DictationRecognizer;
  webkitSpeechRecognition?: new () => DictationRecognizer;
  webkitAudioContext?: typeof AudioContext;
}

declare module '*/voice-assets/kokoro.web.js' {
  export const env: { wasmPaths: string };
  export const KokoroTTS: {
    from_pretrained(model: string, options: { dtype: 'q8'; device: 'wasm' }): Promise<{
      generate(text: string, options: { voice: string }): Promise<{ toBlob(): Blob }>;
    }>;
  };
}

declare module '*/whisper-assets/transformers.min.js' {
  export const env: {
    allowRemoteModels: boolean;
    allowLocalModels: boolean;
    localModelPath: string;
    backends: { onnx: { wasm: { numThreads: number; wasmPaths: string } } };
  };
  export interface GenerationConfig {
    lang_to_id: Record<string, number>;
    task_to_id: { transcribe: number };
    no_timestamps_token_id: number;
    decoder_start_token_id: number;
  }
  export type Scores = { data: Float32Array };
  interface Whisper {
    model: { generation_config: GenerationConfig };
    (samples: Float32Array, options: {
      decoder_input_ids: number[];
      logits_processor: ((tokens: bigint[][], scores: Scores) => Scores)[];
    }): Promise<{ text: string }>;
  }
  export function pipeline(
    task: 'automatic-speech-recognition',
    model: string,
    options: { device: 'wasm'; dtype: 'q8' },
  ): Promise<Whisper>;
}
