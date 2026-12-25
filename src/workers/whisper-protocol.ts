/**
 * 브라우저 Whisper Web Worker ↔ 메인 스레드 메시지 형식 (S12-F02 브라우저 제공자).
 */

export interface WorkerTranscribeRequest {
  type: "transcribe";
  runId: string;
  /** 16kHz mono PCM */
  audio: Float32Array;
  model: string;
  /** ISO 코드 또는 null(자동 감지) */
  language: string | null;
  /** "auto"(WebGPU 가능하면 사용) | "webgpu" | "wasm" */
  device?: "auto" | "webgpu" | "wasm";
  /** ONNX Runtime WASM 바이너리 주소(같은 출처) — 없으면 번들 기본값 */
  wasmUrl?: string | null;
}

export type WorkerRequest = WorkerTranscribeRequest;

export type WorkerEvent =
  | { type: "phase"; runId: string; phase: "loading-model" | "transcribing"; device: "webgpu" | "wasm"; dtype: string }
  | { type: "download"; runId: string; loaded: number; total: number; progress: number; file?: string | null }
  | { type: "model-ready"; runId: string; device: "webgpu" | "wasm"; cached: boolean }
  | { type: "progress"; runId: string; done: number; total: number }
  | { type: "partial"; runId: string; text: string }
  | {
      type: "result";
      runId: string;
      text: string;
      chunks: Array<{ start: number | null; end: number | null; text: string }>;
      device: "webgpu" | "wasm";
      elapsedMs: number;
    }
  | { type: "error"; runId: string; message: string; detail?: string | null };

/** transformers.js 파이프라인이 만드는 30초 창(window) 수 — 진행률 분모 */
export function countWindows(samples: number, sampleRate = 16_000, chunkLengthS = 30, strideLengthS = 5): number {
  const window = sampleRate * chunkLengthS;
  const stride = sampleRate * strideLengthS;
  const jump = window - 2 * stride;
  if (samples <= window) return 1;
  return 1 + Math.ceil((samples - window) / jump);
}
