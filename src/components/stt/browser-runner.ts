import { useSyncExternalStore } from "react";
import { api, ApiError } from "@/lib/client/api";
import type { JobDTO } from "@/lib/types";
import type { WorkerEvent, WorkerTranscribeRequest } from "@/workers/whisper-protocol";

/**
 * 브라우저 Whisper 실행기 (S12-F02 "browser" 제공자, 메인 스레드 쪽).
 *
 *  1) POST /api/media/:id/transcribe {provider:"browser"} 로 만든 processing 작업을 받아
 *  2) /api/media/:id/audio(16kHz mono)를 내려받아 디코딩 → Web Worker(transformers.js)로 전달
 *  3) 진행률·단계를 PATCH /api/jobs/:id/client 로 5초마다 보고(생존 신호 — 2분 끊기면 서버가 중단 처리)
 *  4) 끝나면 POST /api/media/:id/transcript/import, 실패하면 사유를 PATCH {status:"failed"} 로 남긴다
 *
 * 상태는 모듈 단위 저장소(useSyncExternalStore)에 있어 탭 이동·화면 전환에도 진행 상황이 유지된다.
 * 한 번에 하나만 실행한다(모델이 메모리를 많이 쓴다).
 */

export type BrowserRunPhase = "fetching" | "decoding" | "loading-model" | "transcribing" | "saving" | "done" | "failed" | "canceled";

export interface BrowserRunState {
  runId: string;
  jobId: string;
  mediaId: string;
  projectId: string;
  model: string;
  language: string | null;
  phase: BrowserRunPhase;
  device: "webgpu" | "wasm" | null;
  download: { loaded: number; total: number; progress: number } | null;
  modelCached: boolean;
  transcribe: { done: number; total: number } | null;
  partialText: string;
  error: string | null;
  startedAt: number;
  audioSeconds: number | null;
}

type Snapshot = Readonly<Record<string, BrowserRunState>>;

const EMPTY: Snapshot = Object.freeze({});
let snapshot: Snapshot = EMPTY;
const listeners = new Set<() => void>();

function emit(next: Snapshot): void {
  snapshot = next;
  for (const l of listeners) l();
}

function patchRun(mediaId: string, patch: Partial<BrowserRunState>): BrowserRunState | undefined {
  const cur = snapshot[mediaId];
  if (!cur) return undefined;
  const next = { ...cur, ...patch };
  emit({ ...snapshot, [mediaId]: next });
  return next;
}

function removeRun(mediaId: string, runId?: string): void {
  if (!snapshot[mediaId]) return;
  // 같은 파일을 곧바로 다시 시작한 경우 새 실행을 지우지 않는다
  if (runId && snapshot[mediaId]!.runId !== runId) return;
  const next = { ...snapshot };
  delete next[mediaId];
  emit(Object.keys(next).length ? next : EMPTY);
  if (!Object.keys(next).length) detachUnloadGuards();
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

const getSnapshot = () => snapshot;
const getServerSnapshot = () => EMPTY;

export function useBrowserRuns(): Snapshot {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

export function useBrowserRun(mediaId: string): BrowserRunState | undefined {
  return useBrowserRuns()[mediaId];
}

export function isRunActive(r: BrowserRunState | undefined): boolean {
  return Boolean(r && r.phase !== "done" && r.phase !== "failed" && r.phase !== "canceled");
}

export function activeBrowserRun(): BrowserRunState | undefined {
  return Object.values(snapshot).find(isRunActive);
}

// ───────────────────────── WebGPU 지원 여부 (안내용 — 실제 선택은 작업자가 다시 확인) ─────────────────────────

export interface GpuSupport {
  checked: boolean;
  available: boolean;
  /** shader-f16 (Large v3 Turbo 에 필요) */
  fp16: boolean;
}

const GPU_UNKNOWN: GpuSupport = Object.freeze({ checked: false, available: false, fp16: false });
let gpuState: GpuSupport = GPU_UNKNOWN;
let gpuChecking = false;
const gpuListeners = new Set<() => void>();

interface GpuAdapterLike {
  features: { has(name: string): boolean };
  isFallbackAdapter?: boolean;
  info?: { isFallbackAdapter?: boolean };
}

/** navigator.gpu.requestAdapter() 로 한 번 확인 (소프트웨어 WebGPU 는 '없음'으로 본다) */
export function checkWebGpu(): void {
  if (gpuChecking || gpuState.checked || typeof navigator === "undefined") return;
  gpuChecking = true;
  void (async () => {
    let next: GpuSupport = { checked: true, available: false, fp16: false };
    try {
      const gpu = (navigator as unknown as { gpu?: { requestAdapter(o?: { powerPreference?: string }): Promise<GpuAdapterLike | null> } }).gpu;
      const adapter = gpu ? await gpu.requestAdapter({ powerPreference: "high-performance" }) : null;
      if (adapter && !adapter.isFallbackAdapter && !adapter.info?.isFallbackAdapter) {
        next = { checked: true, available: true, fp16: adapter.features.has("shader-f16") };
      }
    } catch {
      /* 없음 */
    }
    gpuState = next;
    gpuChecking = false;
    for (const l of gpuListeners) l();
  })();
}

function subscribeGpu(l: () => void): () => void {
  gpuListeners.add(l);
  return () => gpuListeners.delete(l);
}

export function useWebGpuSupport(): GpuSupport {
  return useSyncExternalStore(
    subscribeGpu,
    () => gpuState,
    () => GPU_UNKNOWN,
  );
}

// ───────────────────────── 진행률 → 서버 표시 ─────────────────────────

export function runProgress(r: BrowserRunState): number {
  switch (r.phase) {
    case "fetching":
      return 0.02;
    case "decoding":
      return 0.05;
    case "loading-model":
      return 0.05 + 0.3 * (r.download?.progress ?? 0);
    case "transcribing":
      return 0.35 + 0.6 * (r.transcribe && r.transcribe.total ? r.transcribe.done / r.transcribe.total : 0);
    case "saving":
      return 0.97;
    default:
      return 1;
  }
}

export function runStage(r: BrowserRunState): string {
  switch (r.phase) {
    case "fetching":
      return "이 브라우저에서 녹음을 불러오는 중이에요";
    case "decoding":
      return "이 브라우저에서 소리를 읽는 중이에요";
    case "loading-model":
      return r.download && r.download.total > 0 && r.download.progress < 1
        ? `받아쓰기 모델을 내려받는 중이에요 (${Math.round(r.download.progress * 100)}%)`
        : "받아쓰기 모델을 준비하는 중이에요";
    case "transcribing":
      return r.transcribe ? `이 브라우저에서 받아쓰는 중이에요 (${r.transcribe.done}/${r.transcribe.total} 부분)` : "이 브라우저에서 받아쓰는 중이에요";
    case "saving":
      return "결과를 저장하는 중이에요";
    case "done":
      return "완료";
    case "failed":
      return "실패";
    case "canceled":
      return "취소됨";
  }
}

// ───────────────────────── Worker ─────────────────────────

let worker: Worker | null = null;

function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL("../../workers/whisper.worker.ts", import.meta.url), { type: "module", name: "studio-whisper" });
  }
  return worker;
}

function killWorker(): void {
  worker?.terminate();
  worker = null;
}

// ───────────────────────── 탭 닫힘 대비 ─────────────────────────

let guardsAttached = false;

function onBeforeUnload(e: BeforeUnloadEvent): void {
  if (activeBrowserRun()) e.preventDefault();
}

function onPageHide(): void {
  for (const r of Object.values(snapshot)) {
    if (!isRunActive(r)) continue;
    try {
      const body = JSON.stringify({ status: "failed", code: "BROWSER_TAB_CLOSED", message: "브라우저 탭이 닫히거나 새로고침되어 받아쓰기가 멈췄어요." });
      navigator.sendBeacon(`/api/jobs/${r.jobId}/client`, new Blob([body], { type: "application/json" }));
    } catch {
      /* 무시 — 서버가 2분 뒤 중단 처리 */
    }
  }
}

function attachUnloadGuards(): void {
  if (guardsAttached || typeof window === "undefined") return;
  guardsAttached = true;
  window.addEventListener("beforeunload", onBeforeUnload);
  window.addEventListener("pagehide", onPageHide);
}

function detachUnloadGuards(): void {
  if (!guardsAttached) return;
  guardsAttached = false;
  window.removeEventListener("beforeunload", onBeforeUnload);
  window.removeEventListener("pagehide", onPageHide);
}

// ───────────────────────── 오디오 디코딩 ─────────────────────────

type AudioContextCtor = typeof AudioContext;

/** MP3 → 16kHz mono Float32Array (Whisper 입력) */
export async function decodeTo16kMono(data: ArrayBuffer): Promise<Float32Array> {
  const Ctor: AudioContextCtor | undefined = window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioContextCtor }).webkitAudioContext;
  if (!Ctor) throw Object.assign(new Error("이 브라우저에서는 소리 파일을 읽을 수 없어요. 다른 브라우저에서 시도해 주세요."), { detail: "Web Audio API 없음" });
  let ctx: AudioContext;
  try {
    ctx = new Ctor({ sampleRate: 16_000 });
  } catch {
    ctx = new Ctor();
  }
  try {
    const decoded = await ctx.decodeAudioData(data);
    if (decoded.sampleRate === 16_000 && decoded.numberOfChannels === 1) {
      const out = new Float32Array(decoded.length);
      decoded.copyFromChannel(out, 0);
      return out;
    }
    const length = Math.max(1, Math.ceil(decoded.duration * 16_000));
    const off = new OfflineAudioContext(1, length, 16_000);
    const src = off.createBufferSource();
    src.buffer = decoded;
    src.connect(off.destination);
    src.start();
    const rendered = await off.startRendering();
    const out = new Float32Array(rendered.length);
    rendered.copyFromChannel(out, 0);
    return out;
  } finally {
    void ctx.close().catch(() => undefined);
  }
}

// ───────────────────────── 실행 ─────────────────────────

interface Control {
  canceled: boolean;
  fetchAbort: AbortController;
  heartbeat: ReturnType<typeof setInterval> | null;
  lastSent: number;
  lastStage: string;
}

const controls = new Map<string, Control>();

class StoppedError extends Error {
  constructor(message = "stopped") {
    super(message);
    this.name = "StoppedError";
  }
}

async function sendProgress(r: BrowserRunState, ctl: Control, force = false): Promise<void> {
  // 결과를 등록하는 중에는 보고하지 않는다(등록이 먼저 끝나면 409 가 와서 멈춘 것으로 오인)
  if (r.phase === "saving" || !isRunActive(r)) return;
  const stage = runStage(r);
  const now = Date.now();
  if (!force && stage === ctl.lastStage && now - ctl.lastSent < 4_500) return;
  if (!force && now - ctl.lastSent < 1_000) return;
  ctl.lastSent = now;
  ctl.lastStage = stage;
  try {
    await api(`/api/jobs/${r.jobId}/client`, { method: "PATCH", json: { progress: runProgress(r), stage } });
  } catch (err) {
    const now = snapshot[r.mediaId];
    if (err instanceof ApiError && (err.status === 409 || err.status === 404) && now?.runId === r.runId && now.phase !== "saving" && isRunActive(now)) {
      // 서버에서 이미 취소·실패·종료됨(다른 곳에서 취소 등) → 실행 중단
      stopRun(r.mediaId, "canceled", err.message);
    }
  }
}

function stopRun(mediaId: string, phase: "canceled" | "failed", error: string | null): void {
  const ctl = controls.get(mediaId);
  if (ctl) {
    ctl.canceled = true;
    ctl.fetchAbort.abort();
    if (ctl.heartbeat) clearInterval(ctl.heartbeat);
  }
  killWorker();
  patchRun(mediaId, { phase, error });
}

export interface StartBrowserRunInput {
  job: JobDTO;
  mediaId: string;
  projectId: string;
  model: string;
  language: string | null;
  /** 끝(성공·실패·취소) 후 캐시 무효화 등 */
  onSettled?: (outcome: "done" | "failed" | "canceled") => void;
}

/** 작업(job)은 이미 서버에 만들어져 있어야 한다 */
export function startBrowserRun(input: StartBrowserRunInput): void {
  if (activeBrowserRun()) throw new Error("브라우저 받아쓰기는 한 번에 하나만 할 수 있어요. 지금 받아쓰는 녹음이 끝난 뒤 시작해 주세요.");
  const runId = `${input.job.id}-${Date.now().toString(36)}`;
  const state: BrowserRunState = {
    runId,
    jobId: input.job.id,
    mediaId: input.mediaId,
    projectId: input.projectId,
    model: input.model,
    language: input.language,
    phase: "fetching",
    device: null,
    download: null,
    modelCached: false,
    transcribe: null,
    partialText: "",
    error: null,
    startedAt: Date.now(),
    audioSeconds: null,
  };
  emit({ ...snapshot, [input.mediaId]: state });
  attachUnloadGuards();
  const ctl: Control = { canceled: false, fetchAbort: new AbortController(), heartbeat: null, lastSent: 0, lastStage: "" };
  controls.set(input.mediaId, ctl);
  const cur = () => snapshot[input.mediaId];
  ctl.heartbeat = setInterval(() => {
    const r = cur();
    if (r && isRunActive(r)) void sendProgress(r, ctl, true);
  }, 5_000);

  const set = (patch: Partial<BrowserRunState>) => {
    if (ctl.canceled) return;
    const r = patchRun(input.mediaId, patch);
    if (r) void sendProgress(r, ctl);
  };

  void (async () => {
    let outcome: "done" | "failed" | "canceled" = "failed";
    try {
      void sendProgress(state, ctl, true);
      const res = await fetch(`/api/media/${input.mediaId}/audio`, { signal: ctl.fetchAbort.signal, credentials: "same-origin" });
      if (!res.ok) throw Object.assign(new Error("받아쓰기용 소리를 불러오지 못했어요."), { detail: `GET /api/media/${input.mediaId}/audio · HTTP ${res.status}` });
      const buf = await res.arrayBuffer();
      if (ctl.canceled) throw new StoppedError();
      set({ phase: "decoding" });
      const audio = await decodeTo16kMono(buf);
      if (ctl.canceled) throw new StoppedError();
      if (audio.length < 1_600) throw new Error("소리가 너무 짧아 받아쓸 수 없어요.");
      set({ phase: "loading-model", audioSeconds: audio.length / 16_000 });

      const result = await new Promise<Extract<WorkerEvent, { type: "result" }>>((resolve, reject) => {
        const w = getWorker();
        const onMessage = (e: MessageEvent<WorkerEvent>) => {
          const ev = e.data;
          if (!ev || ev.runId !== runId) return;
          switch (ev.type) {
            case "phase":
              set({ phase: ev.phase, device: ev.device });
              break;
            case "download":
              set({ download: { loaded: ev.loaded, total: ev.total, progress: ev.progress } });
              break;
            case "model-ready":
              set({ device: ev.device, modelCached: ev.cached, download: cur()?.download ? { ...cur()!.download!, progress: 1 } : null });
              break;
            case "progress":
              set({ phase: "transcribing", transcribe: { done: ev.done, total: ev.total } });
              break;
            case "partial":
              if (!ctl.canceled) patchRun(input.mediaId, { partialText: ev.text });
              break;
            case "result":
              cleanup();
              resolve(ev);
              break;
            case "error":
              cleanup();
              reject(Object.assign(new Error(ev.message), { detail: ev.detail ?? null }));
              break;
          }
        };
        const onError = (e: ErrorEvent) => {
          cleanup();
          reject(Object.assign(new Error("이 브라우저에서 받아쓰기를 시작하지 못했어요."), { detail: e.message || null }));
        };
        const poll = setInterval(() => {
          if (ctl.canceled) {
            cleanup();
            reject(new StoppedError());
          }
        }, 300);
        function cleanup() {
          clearInterval(poll);
          w.removeEventListener("message", onMessage);
          w.removeEventListener("error", onError);
        }
        w.addEventListener("message", onMessage);
        w.addEventListener("error", onError);
        const msg: WorkerTranscribeRequest = { type: "transcribe", runId, audio, model: input.model, language: input.language, device: "auto", wasmUrl: null };
        w.postMessage(msg, [audio.buffer]);
      });

      if (ctl.canceled) throw new StoppedError();
      set({ phase: "saving" });
      await api(`/api/media/${input.mediaId}/transcript/import`, {
        method: "POST",
        json: {
          jobId: input.job.id,
          model: input.model,
          language: input.language,
          device: result.device,
          elapsedMs: result.elapsedMs,
          segments: result.chunks.map((c) => ({
            startMs: c.start === null ? null : Math.max(0, Math.round(c.start * 1000)),
            endMs: c.end === null ? null : Math.max(0, Math.round(c.end * 1000)),
            text: c.text,
          })),
        },
      });
      outcome = "done";
      patchRun(input.mediaId, { phase: "done" });
    } catch (err) {
      if (ctl.canceled || err instanceof StoppedError || (err as Error).name === "AbortError") {
        outcome = "canceled";
      } else {
        outcome = "failed";
        const message = err instanceof ApiError || err instanceof Error ? err.message : String(err);
        const detail = (err as { detail?: string | null }).detail ?? null;
        patchRun(input.mediaId, { phase: "failed", error: message });
        // 서버에 실패 사유 기록 (import 422 는 서버가 이미 기록함)
        if (!(err instanceof ApiError && err.status === 422)) {
          await api(`/api/jobs/${input.job.id}/client`, { method: "PATCH", json: { status: "failed", message, detail: detail ?? undefined } }).catch(() => undefined);
        }
        // 메모리 정리를 위해 작업자를 내린다(다음 실행 시 다시 만든다)
        killWorker();
      }
    } finally {
      if (ctl.heartbeat) clearInterval(ctl.heartbeat);
      if (controls.get(input.mediaId) === ctl) controls.delete(input.mediaId);
      input.onSettled?.(outcome);
      // 서버 상태가 갱신될 시간을 두고 정리
      setTimeout(() => removeRun(input.mediaId, runId), outcome === "done" ? 800 : 300);
    }
  })();
}

/** 실행 중지(사용자 취소) — 작업자를 즉시 내리고 서버 작업도 취소한다 */
export async function cancelBrowserRun(mediaId: string): Promise<void> {
  const r = snapshot[mediaId];
  if (!r) return;
  stopRun(mediaId, "canceled", null);
  await api(`/api/jobs/${r.jobId}/cancel`, { method: "POST" }).catch(() => undefined);
}
