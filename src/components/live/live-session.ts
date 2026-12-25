"use client";

import { useSyncExternalStore } from "react";
import { LOGO_BAR_RATIOS } from "@/components/common/capsule-bars";
import { openRecorder } from "@/lib/interview/recording-format";
import { LIVE_AUDIO_BITS_PER_SECOND, LIVE_AUDIO_CANDIDATES, LIVE_CHUNK_MS, liveAudioExt, liveAudioMime, liveFileName, type LiveAudioExt } from "@/lib/live/audio-format";
import { CaptionAssembler, planCaptions, type CaptionEngine, type CaptionLine, type CaptionSupport } from "@/lib/live/captions";
import { createRecordingClock, formatClock } from "@/lib/live/clock";
import { interruptCause, isStalled, shouldAutoContinue, type InterruptKind } from "@/lib/live/recorder-health";
import { createScreenKeeper, pageVisible } from "@/lib/live/screen-keeper";
import { MAX_LIVE_MARKERS, MAX_MARKER_TEXT } from "@/lib/media/live-markers";
import type { LiveMarker } from "@/lib/types";
import * as store from "./recording-db";
import { detectCaptionSupport, installLocalLanguage, localAvailability, startCaptionSession, type CaptionErrorKind, type CaptionSession } from "./speech";

/**
 * 바로 녹음 상태 (녹음 탭 S12-F01 확장) — 모듈 단위 저장소.
 *
 * 작업공간 탭을 옮기거나 다른 화면으로 가도 녹음이 끊기지 않도록 녹음기·마이크·자막을 컴포넌트 밖(이 모듈)에 둔다.
 * 한 브라우저 탭에서 한 번에 하나만 녹음한다.
 *
 *  준비(마이크 열기·소리 크기·자막 지원 확인) → 녹음(2초마다 조각을 이 브라우저에 적어 둠) ⇄ 일시정지
 *  → 마치기: 조각을 이어 붙인 파일을 pending 에 두면, 녹음 탭이 기존 올리기(useUploader)로 올리고 받아쓰기·정리가 이어진다.
 *  녹음 중 마이크가 끊기거나 녹음기가 스스로 멈추거나 조각이 오지 않으면(recorder-health.ts) 거기까지를 마친 녹음으로 넘기고
 *  (잘린 앞부분을 잃지 않는다), 마이크를 다시 열어 새 파일로 이어서 녹음한다. 짧은 시간에 계속 끊기면 담당자에게 맡긴다.
 *  실시간 자막·소리 크기 표시는 부가 기능이다 — 자막에는 마이크 트랙의 복제본을 넘겨 자막 쪽 오류가 녹음 트랙을 건드리지 않게 한다.
 */

export type LivePhase = "idle" | "preparing" | "blocked" | "ready" | "recording" | "paused" | "finishing";
export type CaptionStatus = "off" | "on" | "error";

export interface LiveMarkerItem extends LiveMarker {
  id: string;
}

export interface LiveCaptions {
  support: CaptionSupport | null;
  /** 지금(또는 녹음을 시작하면) 쓰는 방식 */
  engine: CaptionEngine | null;
  status: CaptionStatus;
  /** 기기 안 한국어 언어 팩을 내려받는 중 */
  downloading: boolean;
  error: string | null;
  lines: CaptionLine[];
  interim: string;
  interimAtMs: number | null;
}

/** 끊긴 뒤 새 파일로 이어서 녹음하는 중 */
export interface LiveResume {
  /** 지금 녹음하는 파일이 몇 번째인가(2부터) */
  part: number;
  /** 앞 파일들에 저장한 녹음 길이 합(ms) */
  savedMs: number;
  kind: InterruptKind;
}

export interface FinishedRecording {
  sessionId: string;
  projectId: string;
  file: File;
  markers: LiveMarker[];
  durationMs: number;
  /** 마이크가 끊기는 등으로 저절로 마쳤다 */
  interrupted: boolean;
}

export interface LiveState {
  projectId: string | null;
  phase: LivePhase;
  error: string | null;
  devices: Array<{ id: string; label: string }>;
  deviceId: string | null;
  deviceLabel: string | null;
  elapsedMs: number;
  startedAt: number | null;
  markers: LiveMarkerItem[];
  captions: LiveCaptions;
  /** 이 브라우저 저장소에 조각을 적어 두는 중(되살리기 가능) */
  persisted: boolean;
  bytes: number;
  /** 마쳤지만 아직 올리기로 넘기지 않은 녹음(여럿이면 맨 앞 — 녹음 탭이 하나씩 가져간다) */
  pending: FinishedRecording | null;
  notice: string | null;
  /** 마이크 트랙이 음소거됨(소리가 들어오지 않음) — 녹음은 이어진다 */
  micMuted: boolean;
  /** 끊겨서 새 파일로 이어서 녹음하는 중이면 그 정보 */
  resumed: LiveResume | null;
}

const EMPTY_CAPTIONS: LiveCaptions = { support: null, engine: null, status: "off", downloading: false, error: null, lines: [], interim: "", interimAtMs: null };

function initial(): LiveState {
  return {
    projectId: null,
    phase: "idle",
    error: null,
    devices: [],
    deviceId: null,
    deviceLabel: null,
    elapsedMs: 0,
    startedAt: null,
    markers: [],
    captions: EMPTY_CAPTIONS,
    persisted: true,
    bytes: 0,
    pending: null,
    notice: null,
    micMuted: false,
    resumed: null,
  };
}

let state: LiveState = initial();
const listeners = new Set<() => void>();

function set(patch: Partial<LiveState>): void {
  state = { ...state, ...patch };
  for (const l of listeners) l();
}

function setCaptions(patch: Partial<LiveCaptions>): void {
  set({ captions: { ...state.captions, ...patch } });
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

const SERVER_STATE = initial();

export function useLiveSession(): LiveState {
  return useSyncExternalStore(subscribe, () => state, () => SERVER_STATE);
}

export function liveSnapshot(): LiveState {
  return state;
}

// ───────────────────────── 소리 크기 (따로 둔 작은 저장소 — 초당 12번 바뀌므로 화면 전체를 다시 그리지 않게) ─────────────────────────

let levels: readonly number[] | null = null;
const levelListeners = new Set<() => void>();

function setLevels(next: readonly number[] | null): void {
  levels = next;
  for (const l of levelListeners) l();
}

export function useLiveLevels(): readonly number[] | null {
  return useSyncExternalStore(
    (l) => {
      levelListeners.add(l);
      return () => levelListeners.delete(l);
    },
    () => levels,
    () => null,
  );
}

// ───────────────────────── 실행 중인 것들 (상태가 아니라 손잡이) ─────────────────────────

let stream: MediaStream | null = null;
let recorder: MediaRecorder | null = null;
let chunks: Blob[] = [];
let seq = 0;
let bytes = 0;
let mime = "";
let ext: LiveAudioExt = "weba";
let sessionId: string | null = null;
let expectedStop = false;
let stopWaiter: (() => void) | null = null;
let clock = createRecordingClock();
let tick: ReturnType<typeof setInterval> | null = null;
let meterStop: (() => void) | null = null;
let caption: CaptionSession | null = null;
let assembler = new CaptionAssembler();
const screenKeeper = createScreenKeeper();
let localPoll: ReturnType<typeof setInterval> | null = null;
let lang = "ko-KR";
let markerSeq = 0;
/** 자막에 넘긴 마이크 트랙 복제본 — 자막을 멈출 때 함께 멈춘다 */
let captionTrack: MediaStreamTrack | null = null;
/** 녹음기 건강: 마지막 조각을 받은 때, 판단을 새로 시작한 때(시작·이어서·화면 복귀·음소거 해제) */
let lastDataAt = 0;
let healthSince = 0;
/** 지금 녹음기의 stop 사건이 왔는가 */
let recorderStopped = false;
/** 이 녹음(바로 녹음 한 번)에서 끊긴 시각들, 지금 파일 번호, 앞 파일들 길이 합 */
let interrupts: number[] = [];
let part = 1;
let savedMs = 0;
/** 끊긴 뒤 마이크를 다시 여는 중 — 녹음 탭을 잠깐 떠나도 닫지 않는다 */
let continuing = false;
/** 마쳤지만 녹음 탭이 아직 가져가지 않은 녹음들(끊겨서 이어 녹음하면 여럿이 될 수 있다) */
const pendingQueue: FinishedRecording[] = [];

const CLOUD_PREF = "studio:live-captions-cloud";

export function cloudCaptionsChosen(): boolean {
  try {
    return window.localStorage.getItem(CLOUD_PREF) === "on";
  } catch {
    return false;
  }
}

function rememberCloud(on: boolean): void {
  try {
    if (on) window.localStorage.setItem(CLOUD_PREF, "on");
    else window.localStorage.removeItem(CLOUD_PREF);
  } catch {
    /* 저장소 막힘 — 이번 화면에서만 */
  }
}

/** 받아쓰기 언어(ko·en…) → 음성 인식 언어 태그 */
export function recognitionLang(language: string | null | undefined): string {
  switch (language) {
    case "en":
      return "en-US";
    case "ja":
      return "ja-JP";
    case "zh":
      return "zh-CN";
    default:
      return "ko-KR";
  }
}

const CAPTION_ERRORS: Record<CaptionErrorKind, string> = {
  denied: "이 브라우저가 음성 인식을 막았어요. 녹음은 계속돼요.",
  language: "이 브라우저는 이 언어의 실시간 자막을 지원하지 않아요. 녹음은 계속돼요.",
  network: "음성 인식 서버에 닿지 않아 자막을 멈췄어요. 녹음은 계속돼요.",
  other: "실시간 자막을 이어 가지 못했어요. 녹음은 계속돼요.",
};

function micError(err: unknown): string {
  const name = (err as { name?: string })?.name ?? "";
  if (name === "NotAllowedError" || name === "SecurityError") return "마이크 권한이 막혀 있어요. 주소창 왼쪽의 사이트 설정에서 마이크를 허용한 뒤 다시 시도해 주세요.";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "마이크를 찾지 못했어요. 마이크가 연결돼 있는지 확인해 주세요.";
  if (name === "NotReadableError" || name === "AbortError") return "다른 프로그램이 마이크를 쓰고 있어요. 화상회의 등 마이크를 쓰는 프로그램을 닫고 다시 시도해 주세요.";
  return "마이크를 열지 못했어요. 다시 시도해 주세요.";
}

function canRecord(): boolean {
  return typeof window !== "undefined" && typeof window.MediaRecorder !== "undefined" && Boolean(navigator.mediaDevices?.getUserMedia);
}

// ───────────────────────── 소리 크기 · 화면 꺼짐 방지 · 나가기 경고 ─────────────────────────

function startMeter(s: MediaStream): () => void {
  if (typeof window.AudioContext === "undefined" || !s.getAudioTracks().length) return () => undefined;
  let ctx: AudioContext;
  try {
    ctx = new window.AudioContext();
  } catch {
    return () => undefined;
  }
  const source = ctx.createMediaStreamSource(s);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 512;
  source.connect(analyser);
  const data = new Uint8Array(analyser.fftSize);
  let frame = 0;
  let last = 0;
  const loop = (now: number) => {
    frame = requestAnimationFrame(loop);
    if (now - last < 80) return;
    last = now;
    analyser.getByteTimeDomainData(data);
    let sum = 0;
    for (const v of data) {
      const x = (v - 128) / 128;
      sum += x * x;
    }
    const level = Math.min(1, Math.sqrt(sum / data.length) * 5);
    // 조용할 때도 로고 모양(작게)을 지키고, 목소리가 커지면 로고 높이까지 선다 (화상 답변과 같은 식)
    setLevels(LOGO_BAR_RATIOS.map((r) => r * (0.45 + level * 0.55)));
  };
  void ctx.resume().catch(() => undefined);
  frame = requestAnimationFrame(loop);
  return () => {
    cancelAnimationFrame(frame);
    source.disconnect();
    void ctx.close().catch(() => undefined);
    setLevels(null);
  };
}

function onVisibility(): void {
  if (document.visibilityState !== "visible" || (state.phase !== "recording" && state.phase !== "paused")) return;
  // 가려진 동안 브라우저가 놓은 화면 꺼짐 방지를 다시 요청하고, 녹음기 건강 판단은 돌아온 때부터 다시 센다
  void screenKeeper.refresh();
  healthSince = performance.now();
}

function onBeforeUnload(e: BeforeUnloadEvent): void {
  e.preventDefault();
}

function guardPage(on: boolean): void {
  if (on) {
    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("visibilitychange", onVisibility);
  } else {
    window.removeEventListener("beforeunload", onBeforeUnload);
    document.removeEventListener("visibilitychange", onVisibility);
  }
}

function releaseDevices(): void {
  meterStop?.();
  meterStop = null;
  dropCaptionTrack();
  for (const t of stream?.getTracks() ?? []) {
    t.onended = null;
    t.onmute = null;
    t.onunmute = null;
    t.stop();
  }
  stream = null;
  screenKeeper.release();
  if (localPoll) clearInterval(localPoll);
  localPoll = null;
  guardPage(false);
}

// ───────────────────────── 자막 ─────────────────────────

function pushCaptions(): void {
  setCaptions({ lines: [...assembler.lines], interim: assembler.interim, interimAtMs: assembler.interimAtMs });
}

function dropCaptionTrack(): void {
  const t = captionTrack;
  captionTrack = null;
  try {
    t?.stop();
  } catch {
    /* 이미 멈춤 */
  }
}

/** 자막에는 녹음 트랙의 복제본을 넘긴다 — 음성 인식이 받은 트랙을 멈추거나 끝내도 녹음 트랙은 그대로다 */
function captionInput(): MediaStreamTrack | null {
  dropCaptionTrack();
  const base = stream?.getAudioTracks()[0] ?? null;
  if (!base || base.readyState !== "live") return null;
  try {
    captionTrack = base.clone();
  } catch {
    captionTrack = null;
  }
  // 복제하지 못하면 트랙 없이 시작한다(음성 인식이 마이크를 따로 연다) — 녹음 트랙은 넘기지 않는다
  return captionTrack;
}

function startCaptions(): void {
  caption?.stop();
  caption = null;
  const plan = planCaptions(state.captions.support, cloudCaptionsChosen());
  if (!plan.engine) {
    dropCaptionTrack();
    setCaptions({ engine: null, status: "off" });
    return;
  }
  const track = captionInput();
  let session: CaptionSession | null = null;
  let failed = false;
  setCaptions({ engine: plan.engine, status: "on", error: null });
  session = startCaptionSession(
    { lang, engine: plan.engine, track },
    {
      onSessionStart: () => assembler.beginSession(),
      onResult: (results, index) => {
        assembler.handle(results, index, clock.elapsed());
        pushCaptions();
      },
      onSessionEnd: () => {
        assembler.flush(clock.elapsed());
        pushCaptions();
      },
      onFatal: (kind) => {
        failed = true;
        if (session && caption === session) caption = null;
        dropCaptionTrack();
        setCaptions({ status: "error", error: CAPTION_ERRORS[kind] });
      },
    },
  );
  // 시작하자마자 실패했으면(바로 onFatal) 손잡이를 두지 않는다
  caption = failed ? null : session;
}

function stopCaptions(): void {
  caption?.stop();
  caption = null;
  dropCaptionTrack();
  assembler.flush(clock.elapsed());
  pushCaptions();
  if (state.captions.status === "on") setCaptions({ status: "off" });
}

/** 브라우저 서버 자막 켜기·끄기 — 고른 값은 이 브라우저에 기억한다 */
export function setCloudCaptions(on: boolean): void {
  rememberCloud(on);
  const plan = planCaptions(state.captions.support, on);
  setCaptions({ engine: plan.engine, error: null, status: state.captions.status === "error" ? "off" : state.captions.status });
  if (state.phase === "recording") {
    if (plan.engine) startCaptions();
    else stopCaptions();
  }
}

/** 자막이 오류로 멈췄을 때 다시 켜기(녹음 중에만) */
export function retryCaptions(): void {
  if (state.phase !== "recording") return;
  setCaptions({ error: null });
  startCaptions();
}

/** 기기 안 자막 언어 팩 내려받기 — 끝나면(available) 저절로 기기 안 자막으로 바꾼다 */
export function downloadLocalCaptions(): void {
  if (state.captions.downloading || !state.captions.support) return;
  setCaptions({ downloading: true, error: null });
  void installLocalLanguage(lang);
  let tries = 0;
  if (localPoll) clearInterval(localPoll);
  localPoll = setInterval(() => {
    tries += 1;
    void localAvailability(lang).then((local) => {
      if (local === "available") {
        if (localPoll) clearInterval(localPoll);
        localPoll = null;
        const support = state.captions.support ? { ...state.captions.support, local } : null;
        setCaptions({ support, downloading: false, engine: planCaptions(support, cloudCaptionsChosen()).engine });
        if (state.phase === "recording") startCaptions();
      } else if (tries > 120) {
        // 10분이 지나도 끝나지 않으면 멈춘다(다시 누를 수 있다)
        if (localPoll) clearInterval(localPoll);
        localPoll = null;
        setCaptions({ downloading: false, error: "기기 안 자막을 아직 내려받지 못했어요. 잠시 뒤 다시 눌러 주세요." });
      }
    });
  }, 5_000);
}

// ───────────────────────── 준비 ─────────────────────────

async function acquire(deviceId: string | null): Promise<void> {
  const s = await navigator.mediaDevices.getUserMedia({
    audio: {
      deviceId: deviceId ? { exact: deviceId } : undefined,
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  });
  meterStop?.();
  for (const t of stream?.getTracks() ?? []) t.stop();
  stream = s;
  const track = s.getAudioTracks()[0] ?? null;
  meterStop = startMeter(s);
  let devices: Array<{ id: string; label: string }> = [];
  try {
    devices = (await navigator.mediaDevices.enumerateDevices())
      .filter((d) => d.kind === "audioinput" && d.deviceId && d.deviceId !== "default" && d.deviceId !== "communications")
      .map((d, i) => ({ id: d.deviceId, label: d.label || `마이크 ${i + 1}` }));
  } catch {
    devices = [];
  }
  set({ devices, deviceId: track?.getSettings().deviceId ?? deviceId, deviceLabel: track?.label || null });
}

/** 녹음 탭에서 '바로 녹음'을 누르면 — 마이크를 열고 소리 크기를 보여 준다(아직 녹음하지 않는다) */
export async function openLive(projectId: string, language?: string | null): Promise<void> {
  if (state.phase !== "idle" && state.phase !== "blocked") return;
  // 끊긴 뒤 마이크를 열지 못해 '다시 시도'를 누른 것이면 파일 번호를 이어 간다(같은 인터뷰를 이어서 녹음)
  const afterInterruption = state.phase === "blocked" && state.projectId === projectId && savedMs > 0;
  if (!afterInterruption) {
    part = 1;
    savedMs = 0;
    interrupts = [];
  }
  lang = recognitionLang(language);
  set({ ...initial(), projectId, phase: "preparing", pending: state.pending, resumed: afterInterruption ? state.resumed : null });
  if (!canRecord()) {
    set({ phase: "blocked", error: "이 브라우저에서는 바로 녹음을 할 수 없어요. 컴퓨터의 Chrome·Edge·Safari 최신 버전에서 열어 주세요. 녹음 파일은 위에서 올릴 수 있어요." });
    return;
  }
  try {
    await acquire(null);
  } catch (err) {
    set({ phase: "blocked", error: micError(err) });
    return;
  }
  const now = liveSnapshot();
  if (now.projectId !== projectId || now.phase !== "preparing") {
    // 그사이 닫았다
    releaseDevices();
    return;
  }
  const [support, persisted] = await Promise.all([detectCaptionSupport(lang), store.storageAvailable()]);
  const plan = planCaptions(support, cloudCaptionsChosen());
  set({ phase: "ready", persisted, captions: { ...EMPTY_CAPTIONS, support, engine: plan.engine, downloading: support.local === "downloading" } });
  if (support.local === "downloading") downloadLocalCaptions();
}

export async function selectDevice(deviceId: string): Promise<void> {
  if (state.phase !== "ready") return;
  try {
    await acquire(deviceId);
    set({ error: null });
  } catch (err) {
    set({ error: micError(err) });
  }
}

// ───────────────────────── 녹음 ─────────────────────────

function onData(r: MediaRecorder, e: BlobEvent): void {
  if (r !== recorder || !e.data || e.data.size === 0) return;
  lastDataAt = performance.now();
  chunks.push(e.data);
  bytes += e.data.size;
  const n = seq++;
  const id = sessionId;
  if (id && state.persisted) {
    void store.appendChunk(id, n, e.data, { elapsedMs: clock.elapsed(), bytes }).then((ok) => {
      if (!ok && state.persisted && sessionId === id) set({ persisted: false });
    });
  }
  set({ bytes });
}

function onRecorderStop(r: MediaRecorder): void {
  if (r !== recorder) return;
  recorderStopped = true;
  const waiter = stopWaiter;
  stopWaiter = null;
  waiter?.();
  if (!expectedStop) void interrupt("recorder");
}

function onTrackEnded(): void {
  void interrupt("track");
}

function onTrackMute(): void {
  if (state.phase === "recording" || state.phase === "paused") set({ micMuted: true });
}

function onTrackUnmute(): void {
  healthSince = performance.now();
  if (state.micMuted) set({ micMuted: false });
}

/** 녹음 중 0.25초마다 — 트랙이 끝났는데 사건을 놓쳤거나, 조각이 오지 않으면 끊긴 것으로 처리한다 */
function checkHealth(): void {
  if (state.phase !== "recording" || !recorder || recorder.state !== "recording") return;
  const track = stream?.getAudioTracks()[0] ?? null;
  if (!track || track.readyState === "ended") {
    void interrupt("track");
    return;
  }
  if (isStalled({ nowMs: performance.now(), lastDataAtMs: lastDataAt, sinceMs: healthSince, visible: pageVisible(), muted: track.muted })) void interrupt("stalled");
}

function newSessionId(now: number): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `lv_${now.toString(36)}_${rand}`;
}

export async function startRecording(): Promise<void> {
  if (state.phase !== "ready" || !stream || !state.projectId) return;
  const s = stream;
  const MR = window.MediaRecorder;
  const construct = (m: string | null) => {
    const r = m ? new MR(s, { mimeType: m, audioBitsPerSecond: LIVE_AUDIO_BITS_PER_SECOND }) : new MR(s, { audioBitsPerSecond: LIVE_AUDIO_BITS_PER_SECOND });
    r.ondataavailable = (e) => onData(r, e);
    r.onstop = () => onRecorderStop(r);
    r.onerror = () => {
      if (r === recorder) void interrupt("recorder");
    };
    return r;
  };
  const cleanup = (r: MediaRecorder) => {
    r.ondataavailable = null;
    r.onstop = null;
    r.onerror = null;
    try {
      if (r.state !== "inactive") r.stop();
    } catch {
      /* 이미 멈춤 */
    }
  };
  chunks = [];
  seq = 0;
  bytes = 0;
  expectedStop = false;
  let opened: { recorder: MediaRecorder; mime: string } | null = null;
  try {
    opened = openRecorder(MR.isTypeSupported?.bind(MR), (m) => construct(m), {
      candidates: LIVE_AUDIO_CANDIDATES,
      accept: (m) => liveAudioExt(m) !== null,
      start: (r) => r.start(LIVE_CHUNK_MS),
      actualMime: (r) => r.mimeType,
      discard: cleanup,
    });
  } catch {
    // 후보를 하나도 모르는 브라우저 — 기본 형식이 소리 형식이면 그것으로
    try {
      const r = construct(null);
      r.start(LIVE_CHUNK_MS);
      if (liveAudioExt(r.mimeType)) opened = { recorder: r, mime: r.mimeType };
      else cleanup(r);
    } catch {
      opened = null;
    }
  }
  if (!opened) {
    set({ error: "이 브라우저는 녹음 형식을 만들지 못해요. 컴퓨터의 Chrome·Edge·Safari 최신 버전에서 열어 주세요." });
    return;
  }
  recorder = opened.recorder;
  recorderStopped = false;
  mime = (recorder.mimeType || opened.mime).trim();
  ext = liveAudioExt(mime) ?? "weba";
  const startedAt = Date.now();
  sessionId = newSessionId(startedAt);
  store.lockSession(sessionId);
  clock = createRecordingClock();
  clock.start();
  lastDataAt = performance.now();
  healthSince = lastDataAt;
  assembler = new CaptionAssembler();
  markerSeq = 0;
  for (const t of s.getAudioTracks()) {
    t.onended = onTrackEnded;
    t.onmute = onTrackMute;
    t.onunmute = onTrackUnmute;
  }
  const persisted = state.persisted
    ? await store.putSession({
        id: sessionId,
        projectId: state.projectId,
        startedAt,
        mime,
        ext,
        name: liveFileName(startedAt, ext, part),
        elapsedMs: 0,
        markers: [],
        state: "recording",
        chunkCount: 0,
        bytes: 0,
        updatedAt: startedAt,
      })
    : false;
  set({
    phase: "recording",
    startedAt,
    elapsedMs: 0,
    markers: [],
    persisted,
    error: null,
    notice: null,
    micMuted: Boolean(s.getAudioTracks()[0]?.muted),
    captions: { ...state.captions, lines: [], interim: "", interimAtMs: null, error: null },
  });
  tick = setInterval(() => {
    set({ elapsedMs: clock.elapsed() });
    checkHealth();
  }, 250);
  guardPage(true);
  void screenKeeper.hold();
  startCaptions();
}

export function pauseRecording(): void {
  if (state.phase !== "recording" || !recorder) return;
  try {
    recorder.pause();
  } catch {
    return;
  }
  clock.pause();
  stopCaptions();
  set({ phase: "paused", elapsedMs: clock.elapsed() });
}

export function resumeRecording(): void {
  if (state.phase !== "paused" || !recorder) return;
  try {
    recorder.resume();
  } catch {
    return;
  }
  clock.resume();
  healthSince = performance.now();
  set({ phase: "recording" });
  startCaptions();
}

function persistMarkers(markers: LiveMarkerItem[]): void {
  if (sessionId && state.persisted) void store.patchSession(sessionId, { markers: markers.map(({ atMs, text }) => ({ atMs, text })), elapsedMs: clock.elapsed() });
}

/** '이 질문으로' — 지금 녹음 시각에 질문을 표시한다 */
export function markQuestion(text: string): LiveMarkerItem | null {
  if (state.phase !== "recording" && state.phase !== "paused") return null;
  const t = text.trim().slice(0, MAX_MARKER_TEXT);
  if (!t) return null;
  const marker: LiveMarkerItem = { id: `mk${++markerSeq}`, atMs: clock.elapsed(), text: t };
  const markers = [...state.markers, marker].slice(-MAX_LIVE_MARKERS);
  set({ markers });
  persistMarkers(markers);
  return marker;
}

export function removeMarker(id: string): void {
  const markers = state.markers.filter((m) => m.id !== id);
  set({ markers });
  persistMarkers(markers);
}

/** 녹음기가 멈출 때까지(stop 사건) 기다린다 — 마지막 조각은 stop 바로 앞에 온다 */
function waitForStop(r: MediaRecorder, callStop: boolean, ms: number): Promise<void> {
  return new Promise<void>((resolve) => {
    let done = false;
    const end = () => {
      if (done) return;
      done = true;
      resolve();
    };
    stopWaiter = end;
    if (callStop) {
      try {
        r.stop();
      } catch {
        end();
      }
    }
    setTimeout(end, ms);
  });
}

/**
 * 지금 파일을 마친다. keepOpen 이면(끊겨서 이어 녹음) 화면을 닫지 않고 '마이크 여는 중'으로 둔다.
 * 마친 파일은 pending 줄에 넣고, 녹음 탭이 하나씩 가져가 올린다.
 */
async function finish(interrupted: boolean, notice: string | null, keepOpen = false): Promise<FinishedRecording | null> {
  if (state.phase !== "recording" && state.phase !== "paused") return null;
  const projectId = state.projectId!;
  const id = sessionId!;
  const markers = state.markers.map(({ atMs, text }) => ({ atMs, text }));
  set({ phase: "finishing" });
  if (tick) clearInterval(tick);
  tick = null;
  stopCaptions();
  const durationMs = clock.elapsed();
  clock.pause();
  const r = recorder;
  if (r) {
    expectedStop = true;
    if (r.state !== "inactive") await waitForStop(r, true, 5_000);
    // 브라우저가 스스로 멈췄는데 마지막 조각·stop 사건이 아직 오지 않았다면 잠깐 기다린다
    else if (!recorderStopped) await waitForStop(r, false, 1_500);
    r.ondataavailable = null;
    r.onstop = null;
    r.onerror = null;
  }
  recorder = null;
  stopWaiter = null;
  const keep = keepOpen
    ? {
        devices: state.devices,
        deviceId: state.deviceId,
        deviceLabel: state.deviceLabel,
        persisted: state.persisted,
        resumed: state.resumed,
        captions: { ...EMPTY_CAPTIONS, support: state.captions.support, engine: state.captions.engine, downloading: state.captions.downloading },
      }
    : null;
  releaseDevices();
  const type = mime.split(";")[0]!.trim() || liveAudioMime(ext);
  const blob = new Blob(chunks, { type });
  chunks = [];
  const reopen = (patch: Partial<LiveState>) => set({ ...initial(), ...keep, projectId, phase: "preparing", pending: pendingQueue[0] ?? null, ...patch });
  if (blob.size === 0) {
    void store.deleteSession(id).finally(() => store.unlockSession(id));
    sessionId = null;
    if (keep) reopen({});
    else set({ ...initial(), pending: pendingQueue[0] ?? null, notice: "녹음된 소리가 없어 저장하지 않았어요." });
    return null;
  }
  const startedAt = state.startedAt ?? Date.now();
  const file = new File([blob], liveFileName(startedAt, ext, part), { type });
  if (state.persisted) await store.patchSession(id, { state: "stopped", elapsedMs: durationMs, markers });
  const finished: FinishedRecording = { sessionId: id, projectId, file, markers, durationMs, interrupted };
  sessionId = null;
  pendingQueue.push(finished);
  if (keep) reopen({});
  else set({ ...initial(), pending: pendingQueue[0] ?? null, notice: interrupted ? notice : null });
  return finished;
}

/**
 * 녹음 중 끊김(마이크 트랙 끝남·녹음기 멈춤·조각이 오지 않음) — 앞부분을 파일로 남기고 마이크를 다시 열어 새 파일로 이어서 녹음한다.
 * 짧은 시간에 계속 끊기거나 마이크를 다시 열 수 없으면 '녹음할 수 없음'으로 두고 까닭과 할 일을 알린다(앞부분은 이미 저장).
 * 일시정지 중에 끊겼으면 마이크만 다시 열고, 이어서 녹음은 담당자가 '녹음 시작'으로 한다.
 */
async function interrupt(kind: InterruptKind): Promise<void> {
  if (state.phase !== "recording" && state.phase !== "paused") return;
  const wasPaused = state.phase === "paused";
  const projectId = state.projectId!;
  const deviceId = state.deviceId;
  const at = Date.now();
  interrupts.push(at);
  continuing = true;
  const partMs = clock.elapsed();
  const finished = await finish(true, null, true);
  savedMs += finished?.durationMs ?? 0;
  const thisPart = part;
  if (finished) part = thisPart + 1;
  const cause = interruptCause(kind);
  const saved = finished ? `앞부분(${formatClock(partMs)})은 저장했어요.` : "앞부분에는 녹음된 소리가 없었어요.";
  const resumed: LiveResume | null = savedMs > 0 ? { part, savedMs, kind } : null;
  const stillHere = () => continuing && state.projectId === projectId && state.phase === "preparing";
  if (!stillHere()) {
    continuing = false;
    return;
  }
  if (!shouldAutoContinue(interrupts, at)) {
    continuing = false;
    set({ phase: "blocked", resumed, error: `${cause} ${saved} 짧은 시간에 여러 번 끊겨서 이어서 녹음하지 않았어요. 마이크 연결을 확인한 뒤 다시 시도해 주세요.` });
    return;
  }
  try {
    await acquire(deviceId);
  } catch {
    try {
      // 쓰던 마이크가 빠졌으면 기본 마이크로
      await acquire(null);
    } catch (err) {
      if (!stillHere()) {
        continuing = false;
        return;
      }
      continuing = false;
      set({ phase: "blocked", resumed, error: `${cause} ${saved} ${micError(err)}` });
      return;
    }
  }
  if (!stillHere()) {
    continuing = false;
    releaseDevices();
    return;
  }
  continuing = false;
  set({ phase: "ready", resumed });
  if (wasPaused) {
    set({ notice: `${cause} ${saved} 이어서 녹음하려면 녹음 시작을 눌러 주세요.` });
    return;
  }
  await startRecording();
  if (state.phase === "recording") set({ notice: `${cause} ${saved} 이어서 새 파일로 녹음하고 있어요.` });
  else set({ notice: `${cause} ${saved} 녹음 시작을 눌러 이어서 녹음해 주세요.` });
}

/** 녹음 마치기 — 파일은 pending 으로 넘어가고, 녹음 탭이 올린다 */
export function finishRecording(): Promise<FinishedRecording | null> {
  return finish(false, null);
}

/** 녹음 탭이 올리기로 넘겨받았다 */
export function takePending(sessionIdToTake: string): FinishedRecording | null {
  const p = pendingQueue[0];
  if (!p || p.sessionId !== sessionIdToTake) return null;
  pendingQueue.shift();
  set({ pending: pendingQueue[0] ?? null });
  return p;
}

export function dismissNotice(): void {
  if (state.notice) set({ notice: null });
}

/** 준비 화면 닫기, 또는 녹음 버리기(녹음 중이면 적어 둔 조각도 지운다) */
export async function cancelLive(): Promise<void> {
  const id = sessionId;
  continuing = false;
  if (tick) clearInterval(tick);
  tick = null;
  caption?.stop();
  caption = null;
  const r = recorder;
  recorder = null;
  if (r && r.state !== "inactive") {
    expectedStop = true;
    r.ondataavailable = null;
    try {
      r.stop();
    } catch {
      /* 이미 멈춤 */
    }
  }
  chunks = [];
  releaseDevices();
  sessionId = null;
  part = 1;
  savedMs = 0;
  interrupts = [];
  if (id) {
    await store.deleteSession(id);
    store.unlockSession(id);
  }
  set({ ...initial(), pending: state.pending });
}

/** 녹음 탭을 떠날 때: 아직 녹음을 시작하지 않았으면 마이크를 닫는다(녹음 중이면 그대로 둔다) */
export function closeIfNotRecording(): void {
  // 끊긴 뒤 마이크를 다시 여는 중이면 닫지 않는다(곧 이어서 녹음한다)
  if (continuing) return;
  if (state.phase === "ready" || state.phase === "preparing" || state.phase === "blocked") void cancelLive();
}

/** 지금 이 탭이 녹음 중인 세션(되살리기 목록에서 뺀다) */
export function activeSessionId(): string | null {
  return sessionId ?? state.pending?.sessionId ?? null;
}
