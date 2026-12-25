/**
 * 편집용 컷 목록의 프레임 계산 (순수 함수).
 *
 * 편집 프로그램(Premiere Pro·DaVinci Resolve)은 컷 목록을 프레임 단위로 읽는다.
 * NTSC 계열(29.97·23.976·59.94)은 이름 붙은 정수 timebase(30·24·60) + ntsc TRUE 로 적고,
 * 타임코드는 NON-DROP FRAME(정수 timebase 로 센 프레임 번호)으로 쓴다.
 */
import type { TimeRange } from "./plan";

export interface FrameRateInfo {
  /** 실제 초당 프레임 (29.97 = 30000/1001) */
  fps: number;
  /** 컷 목록에 적는 정수 timebase */
  timebase: number;
  ntsc: boolean;
  /** 녹음에서 프레임레이트를 읽지 못해 30fps 로 가정함 */
  assumed: boolean;
}

/** 정수 timebase 중 NTSC(×1000/1001) 변형이 흔한 값 */
const NTSC_BASES = [24, 30, 48, 60, 120];

export const DEFAULT_FRAME_RATE: FrameRateInfo = { fps: 30, timebase: 30, ntsc: false, assumed: true };

/** ffprobe 의 "30000/1001"·"25/1"·"0/0" → 숫자 (읽을 수 없거나 0 이면 null) */
export function parseFrameRate(value: string | null | undefined): number | null {
  if (!value) return null;
  const m = /^\s*(\d+(?:\.\d+)?)\s*(?:\/\s*(\d+(?:\.\d+)?))?\s*$/.exec(value);
  if (!m) return null;
  const num = Number(m[1]);
  const den = m[2] === undefined ? 1 : Number(m[2]);
  if (!Number.isFinite(num) || !Number.isFinite(den) || num <= 0 || den <= 0) return null;
  const fps = num / den;
  // 1000fps 같은 값은 타임스탬프 단위(tbr)이지 프레임레이트가 아니다
  return fps >= 1 && fps <= 240 ? fps : null;
}

/**
 * 저장된 프레임레이트(숫자) → 컷 목록에 적을 timebase·ntsc. 없으면 30fps 가정.
 * NTSC 는 ffprobe 가 주는 정확한 값(30000/1001 등)에만 맞춘다 — 대략 30 근처의 가변 프레임(29.98)은 30 으로 본다.
 */
export function resolveFrameRate(fps: number | null | undefined): FrameRateInfo {
  if (typeof fps !== "number" || !Number.isFinite(fps) || fps < 1 || fps > 240) return DEFAULT_FRAME_RATE;
  for (const base of NTSC_BASES) {
    const ntscFps = (base * 1000) / 1001;
    if (Math.abs(fps - ntscFps) < 0.005) return { fps: ntscFps, timebase: base, ntsc: true, assumed: false };
  }
  const timebase = Math.max(1, Math.round(fps));
  return { fps: timebase, timebase, ntsc: false, assumed: false };
}

/** 프레임레이트 표시: 29.97fps · 23.976fps · 25fps */
export function formatFps(fr: FrameRateInfo): string {
  if (!fr.ntsc) return `${fr.timebase}fps`;
  return `${fr.timebase === 24 ? fr.fps.toFixed(3) : fr.fps.toFixed(2)}fps`;
}

export function msToFrames(ms: number, fr: FrameRateInfo): number {
  return Math.round((ms / 1000) * fr.fps);
}

export function framesToSeconds(frames: number, fr: FrameRateInfo): number {
  return frames / fr.fps;
}

/** 프레임 번호 → NON-DROP FRAME 타임코드 HH:MM:SS:FF (정수 timebase 로 센다) */
export function framesToTimecode(frames: number, fr: Pick<FrameRateInfo, "timebase">): string {
  const base = fr.timebase;
  const f = Math.max(0, Math.round(frames));
  const ff = f % base;
  const totalSec = Math.floor(f / base);
  const ss = totalSec % 60;
  const mm = Math.floor(totalSec / 60) % 60;
  const hh = Math.floor(totalSec / 3600);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${two(hh)}:${two(mm)}:${two(ss)}:${String(ff).padStart(base > 100 ? 3 : 2, "0")}`;
}

export interface FrameClip {
  /** 원본 프레임 (out 은 포함하지 않음) */
  srcIn: number;
  srcOut: number;
  /** 타임라인 프레임 (end 는 포함하지 않음) */
  recIn: number;
  recOut: number;
}

/**
 * 남길 구간(ms) → 프레임 단위 클립.
 * 타임라인 위치는 '누적 ms 를 프레임으로 반올림'해서 정한다 — 클립이 많아도 전체 길이가 남긴 길이(keptMs)에서 반 프레임 넘게 어긋나지 않는다.
 * 원본 out 은 in + 타임라인 길이로 정하고 원본 길이를 넘지 않게 자른다. 길이 0 이 된 클립은 뺀다.
 */
export function frameClips(keeps: readonly TimeRange[], fr: FrameRateInfo, sourceDurationMs: number): FrameClip[] {
  const sourceFrames = Math.max(1, msToFrames(sourceDurationMs, fr));
  const clips: FrameClip[] = [];
  let recMs = 0;
  let recFrame = 0;
  for (const k of keeps) {
    recMs += k.endMs - k.startMs;
    const recOut = msToFrames(recMs, fr);
    const srcIn = Math.min(sourceFrames, msToFrames(k.startMs, fr));
    const length = Math.min(recOut - recFrame, sourceFrames - srcIn);
    if (length <= 0) continue;
    clips.push({ srcIn, srcOut: srcIn + length, recIn: recFrame, recOut: recFrame + length });
    recFrame += length;
  }
  return clips;
}

/** 프레임 클립의 타임라인 전체 길이 (프레임) */
export function timelineFrames(clips: readonly FrameClip[]): number {
  return clips.at(-1)?.recOut ?? 0;
}
