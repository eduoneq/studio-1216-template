/// <reference lib="webworker" />
/**
 * 브라우저 Whisper (S12-F02 "browser" 제공자) — transformers.js + ONNX Runtime Web.
 * 인식은 이 브라우저에서 하고 외부 STT 서비스로 음성을 보내지 않는다 — 오디오는 이 앱 서버(/api/media/:id/audio)에서 받아 오고,
 * 모델 파일만 Hugging Face 에서 한 번 내려받아 브라우저 캐시에 저장한다. (업로드한 원본·추출 오디오는 서버 DATA_DIR 에 보관된다)
 * WebGPU 가 있으면 사용하고, 없거나 실패하면 WASM(CPU)으로 실행한다.
 */
import { env, pipeline, WhisperTextStreamer, type AutomaticSpeechRecognitionPipeline } from "@huggingface/transformers";
import { countWindows, type WorkerEvent, type WorkerRequest } from "./whisper-protocol";

const scope = self as unknown as DedicatedWorkerGlobalScope;

env.allowLocalModels = false;
env.useBrowserCache = true;

type Device = "webgpu" | "wasm";
type Dtype = Record<string, "fp32" | "fp16" | "q8" | "q4">;

interface Loaded {
  key: string;
  device: Device;
  pipe: AutomaticSpeechRecognitionPipeline;
}

let current: Loaded | null = null;
let busy = false;

function post(ev: WorkerEvent): void {
  scope.postMessage(ev);
}

interface GpuAdapterLike {
  features: { has(name: string): boolean };
  isFallbackAdapter?: boolean;
  info?: { isFallbackAdapter?: boolean };
}
interface GpuLike {
  requestAdapter(opts?: { powerPreference?: string }): Promise<GpuAdapterLike | null>;
}

async function webgpuInfo(): Promise<{ available: boolean; fp16: boolean }> {
  try {
    const gpu = (navigator as unknown as { gpu?: GpuLike }).gpu;
    if (!gpu) return { available: false, fp16: false };
    const adapter = await gpu.requestAdapter({ powerPreference: "high-performance" });
    // 소프트웨어 WebGPU(SwiftShader 등)는 WASM 보다 느리므로 쓰지 않는다
    if (!adapter || adapter.isFallbackAdapter || adapter.info?.isFallbackAdapter) return { available: false, fp16: false };
    return { available: true, fp16: adapter.features.has("shader-f16") };
  } catch {
    return { available: false, fp16: false };
  }
}

/**
 * 정밀도: WebGPU → 인코더 fp32(Turbo 는 fp16) + 디코더 q4, WASM → 인코더·디코더 q8(내려받기·메모리 절약).
 */
function dtypeFor(model: string, device: Device): Dtype {
  if (device === "webgpu") {
    return { encoder_model: /large-v3-turbo/.test(model) ? "fp16" : "fp32", decoder_model_merged: "q4" };
  }
  return { encoder_model: "q8", decoder_model_merged: "q8" };
}

function configureWasm(wasmUrl: string | null | undefined): void {
  const onnx = env.backends.onnx as { wasm?: { wasmPaths?: unknown } };
  if (!onnx.wasm) return;
  // transformers.js 는 기본으로 jsDelivr CDN 의 ONNX Runtime 을 가리킨다 →
  // 같은 출처(이 앱이 번들한 파일)를 쓰도록 바꾼다. (CDN 차단 환경·개인정보 보호)
  onnx.wasm.wasmPaths = wasmUrl ? { wasm: wasmUrl } : undefined;
}

async function load(runId: string, model: string, requested: "auto" | Device): Promise<Loaded> {
  const gpu = await webgpuInfo();
  const turbo = /large-v3-turbo/.test(model);
  let device: Device = requested === "wasm" ? "wasm" : gpu.available ? "webgpu" : "wasm";
  if (requested === "webgpu" && !gpu.available) throw new Error("이 브라우저에서는 WebGPU(그래픽 가속)를 쓸 수 없습니다.");
  if (turbo && (device !== "webgpu" || !gpu.fp16)) {
    throw new Error("Whisper Large v3 Turbo 는 WebGPU(shader-f16 지원)가 필요합니다. 더 작은 모델을 선택해 주세요.");
  }
  const key = `${model}|${device}`;
  if (current?.key === key) {
    post({ type: "model-ready", runId, device, cached: true });
    return current;
  }
  if (current) {
    try {
      await current.pipe.dispose();
    } catch {
      /* 무시 */
    }
    current = null;
  }

  const files = new Map<string, { loaded: number; total: number }>();
  let lastPost = 0;
  const create = async (dev: Device) => {
    const dtype = dtypeFor(model, dev);
    post({ type: "phase", runId, phase: "loading-model", device: dev, dtype: Object.values(dtype).join("/") });
    return (await pipeline("automatic-speech-recognition", model, {
      device: dev,
      dtype,
      progress_callback: (info) => {
        if (info.status === "progress_total") {
          const now = Date.now();
          if (now - lastPost < 200 && info.progress < 100) return;
          lastPost = now;
          post({ type: "download", runId, loaded: info.loaded, total: info.total, progress: Math.max(0, Math.min(1, info.progress / 100)) });
        } else if (info.status === "progress") {
          files.set(info.file, { loaded: info.loaded, total: info.total });
          const now = Date.now();
          if (now - lastPost < 200) return;
          lastPost = now;
          let loaded = 0;
          let total = 0;
          for (const f of files.values()) {
            loaded += f.loaded;
            total += f.total;
          }
          post({ type: "download", runId, loaded, total, progress: total ? loaded / total : 0, file: info.file });
        }
      },
    })) as AutomaticSpeechRecognitionPipeline;
  };

  let pipe: AutomaticSpeechRecognitionPipeline;
  try {
    pipe = await create(device);
  } catch (err) {
    if (device !== "webgpu" || requested === "webgpu") throw err;
    // WebGPU 초기화 실패 → WASM 으로 다시
    device = "wasm";
    pipe = await create(device);
  }
  current = { key, device, pipe };
  post({ type: "model-ready", runId, device, cached: false });
  return current;
}

function describe(err: unknown): { message: string; detail: string | null } {
  const raw = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  const text = raw.toLowerCase();
  if (/failed to fetch|networkerror|load failed|404|could not locate file|unauthorized/.test(text)) {
    return { message: "Whisper 모델 파일을 내려받지 못했습니다. 인터넷 연결(huggingface.co 접속)을 확인해 주세요.", detail: raw.slice(0, 1500) };
  }
  if (/out of memory|memory|allocation|rangeerror: array buffer/.test(text)) {
    return { message: "브라우저 메모리가 부족합니다. 더 작은 모델을 선택하거나 다른 탭을 닫고 다시 시도해 주세요.", detail: raw.slice(0, 1500) };
  }
  if (err instanceof Error && /[가-힣]/.test(err.message)) return { message: err.message, detail: null };
  return { message: "브라우저에서 음성 인식을 실행하지 못했습니다.", detail: raw.slice(0, 1500) };
}

scope.addEventListener("message", (e: MessageEvent<WorkerRequest>) => {
  const msg = e.data;
  if (!msg || msg.type !== "transcribe") return;
  void (async () => {
    const { runId } = msg;
    if (busy) {
      post({ type: "error", runId, message: "이미 다른 브라우저 전사가 진행 중입니다.", detail: null });
      return;
    }
    busy = true;
    const started = performance.now();
    try {
      configureWasm(msg.wasmUrl);
      const loaded = await load(runId, msg.model, msg.device ?? "auto");
      const total = countWindows(msg.audio.length);
      let done = 0;
      post({ type: "phase", runId, phase: "transcribing", device: loaded.device, dtype: "" });
      post({ type: "progress", runId, done, total });
      let partial = "";
      let lastPartial = 0;
      const streamer = new WhisperTextStreamer(loaded.pipe.tokenizer as ConstructorParameters<typeof WhisperTextStreamer>[0], {
        skip_prompt: true,
        callback_function: (text: string) => {
          partial = (partial + text).slice(-400);
          const now = Date.now();
          if (now - lastPartial > 500) {
            lastPartial = now;
            post({ type: "partial", runId, text: partial.trim() });
          }
        },
        on_finalize: () => {
          done = Math.min(total, done + 1);
          post({ type: "progress", runId, done, total });
        },
      });
      const output = (await loaded.pipe(msg.audio, {
        return_timestamps: true,
        chunk_length_s: 30,
        stride_length_s: 5,
        language: msg.language ?? undefined,
        task: "transcribe",
        streamer,
      })) as { text: string; chunks?: Array<{ timestamp: [number | null, number | null]; text: string }> };
      const chunks = (output.chunks ?? []).map((c) => ({
        start: typeof c.timestamp?.[0] === "number" ? c.timestamp[0] : null,
        end: typeof c.timestamp?.[1] === "number" ? c.timestamp[1] : null,
        text: c.text,
      }));
      post({
        type: "result",
        runId,
        text: output.text ?? "",
        chunks: chunks.length ? chunks : [{ start: 0, end: msg.audio.length / 16_000, text: output.text ?? "" }],
        device: loaded.device,
        elapsedMs: Math.round(performance.now() - started),
      });
    } catch (err) {
      const d = describe(err);
      post({ type: "error", runId, message: d.message, detail: d.detail });
    } finally {
      busy = false;
    }
  })();
});
