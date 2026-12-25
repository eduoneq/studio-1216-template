/**
 * 무음 빼기 — 화면과 서버가 함께 쓰는 선택지·결과물·막힌 사유·API 형태 (순수 모듈).
 */
import type { ExportDTO, ExportFormat, JobDTO } from "@/lib/types";
import type { TimeRange } from "./plan";

// ───────────────────────── 선택지 ─────────────────────────

/** 민감도 — silencedetect 의 소음 기준(dB). 높을수록(덜 음수) 더 큰 소리까지 무음으로 본다 */
export const NOISE_LEVELS = [-40, -35, -30] as const;
export type NoiseDb = (typeof NOISE_LEVELS)[number];

export const NOISE_LABELS: Record<NoiseDb, { label: string; hint: string }> = {
  [-40]: { label: "조용한 곳", hint: "-40dB" },
  [-35]: { label: "보통", hint: "-35dB" },
  [-30]: { label: "시끄러운 곳", hint: "-30dB" },
};

export const MIN_SILENCE_CHOICES = [500, 800, 1200, 2000] as const;
export const PADDING_CHOICES = [
  { value: 100, label: "짧게" },
  { value: 200, label: "보통" },
  { value: 350, label: "넉넉하게" },
] as const;

export const DEFAULT_CUT_SETTINGS = { noiseDb: -35 as NoiseDb, minSilenceMs: 800, paddingMs: 200 };

/** 무음 검출 최소 길이(silencedetect d) — 화면의 최소 무음 길이(0.5초~)보다 짧게 두고, 계획에서 거른다 */
export const DETECT_MIN_SILENCE_SEC = 0.3;

export function isNoiseDb(n: unknown): n is NoiseDb {
  return typeof n === "number" && (NOISE_LEVELS as readonly number[]).includes(n);
}

/** 0.8초 · 0.35초 · 2초 (소수 둘째 자리까지, 끝의 0은 뺀다) */
export function formatSeconds(ms: number): string {
  return `${String(Math.round(ms / 10) / 100)}초`;
}

/** 1분 12초 · 45초 · 1시간 2분 (줄어드는 길이 문구) */
export function formatSpan(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h) return `${h}시간${m ? ` ${m}분` : ""}`;
  if (m) return `${m}분${s ? ` ${s}초` : ""}`;
  return `${s}초`;
}

/** 24:10 · 1:02:03 (녹음 길이) */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const two = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}

// ───────────────────────── 결과물 ─────────────────────────

export type CutOutput = "xml" | "edl" | "csv" | "srt" | "srt_source" | "vtt" | "audio" | "video";
export const CUT_OUTPUTS: CutOutput[] = ["xml", "edl", "csv", "srt", "srt_source", "vtt", "audio", "video"];

/** 결과물 → 내보낸 파일 형식 */
export const CUT_OUTPUT_FORMAT: Record<CutOutput, ExportFormat> = { xml: "xml", edl: "edl", csv: "csv", srt: "srt", srt_source: "srt", vtt: "vtt", audio: "m4a", video: "mp4" };

/**
 * 컷 계획 종류 (촬영본 편집): 무음만 · 삭제 표시 줄만 · 둘 다.
 * 줄 삭제가 들어가면 '컷 구간을 확인했고 승인합니다' 체크 뒤에만 만든다(서버도 검사).
 */
export type CutMode = "silence" | "lines" | "both";
export const CUT_MODES: CutMode[] = ["silence", "lines", "both"];

/** 음성·영상 작업의 종류 — 컷 계획 3종 + 숏폼 후보 한 구간 */
export type CutVariant = CutMode | "clip";

export const CUT_MODE_INFO: Record<CutMode, { label: string; description: string; fileLabel: string }> = {
  silence: { label: "무음만", description: "말이 없는 구간만 빼요", fileLabel: "무음뺌" },
  lines: { label: "줄 삭제만", description: "삭제 표시한 자막 줄만 빼요", fileLabel: "컷반영" },
  both: { label: "둘 다", description: "무음과 삭제 표시한 줄을 함께 빼요", fileLabel: "컷반영" },
};

export const CLIP_FILE_LABEL = "숏폼";
export const SOURCE_SUBTITLE_NOTE = "원본시간";

export function isCutMode(v: unknown): v is CutMode {
  return v === "silence" || v === "lines" || v === "both";
}

/** 이 종류로 만든 결과물의 화면 이름 ('무음 뺀 자막' / '컷 반영 자막' …) */
export function cutOutputLabel(output: CutOutput, mode: CutMode = "silence"): string {
  const base = CUT_OUTPUT_INFO[output].label;
  return mode === "silence" ? base : base.replace(/^무음 뺀 /, "컷 반영 ");
}

export interface CutOutputInfo {
  label: string;
  format: string;
  description: string;
  /** 요청 즉시 만드는 것(true) / 작업으로 만드는 것(false) */
  instant: boolean;
}

export const CUT_OUTPUT_INFO: Record<CutOutput, CutOutputInfo> = {
  xml: { label: "편집용 컷 목록", format: "XML", description: "Premiere Pro·DaVinci Resolve 에서 가져오기 — 원본 화질 그대로 편집", instant: true },
  edl: { label: "편집용 컷 목록", format: "EDL", description: "EDL 을 읽는 편집 프로그램용(CMX3600) — 원본 파일 이름으로 다시 연결", instant: true },
  csv: { label: "컷 리스트", format: "CSV", description: "시작·끝·길이·사유·유지/삭제를 구간마다 한 줄씩 — 엑셀·구글 시트에서 열기", instant: true },
  srt: { label: "무음 뺀 자막", format: "SRT", description: "뺀 뒤 시간에 맞춘 자막 — 아래 음성·영상과 함께 쓰기", instant: true },
  srt_source: { label: "원본 시간 자막", format: "SRT", description: "원본 녹음 시간 그대로의 자막 — 원본 위에서 편집할 때(삭제 표시 줄은 빼요)", instant: true },
  vtt: { label: "무음 뺀 자막", format: "VTT", description: "웹 플레이어용 자막(WebVTT), 시간은 SRT 와 같아요", instant: true },
  audio: { label: "무음 뺀 음성", format: "M4A", description: "바로 듣고 나눌 수 있는 음성 파일(AAC)", instant: false },
  video: { label: "무음 뺀 영상", format: "MP4", description: "바로 볼 수 있는 영상 파일(H.264) — 다시 압축해 화질이 조금 달라질 수 있어요", instant: false },
};

/** 결과물 기본 선택 — 영상이면 XML·자막·영상, 음성이면 음성·자막 */
export function defaultOutputs(kind: "audio" | "video" | "unknown"): CutOutput[] {
  return kind === "video" ? ["xml", "srt", "video"] : ["audio", "srt"];
}

// ───────────────────────── 서버 처리 한도 ─────────────────────────

/** 서버 설정(환경 변수)에서 온 처리 한도 — null 이면 한도 없음(상시 서버) */
export interface CutLimits {
  /** 영상 만들기 예산(초) */
  videoMaxSeconds: number | null;
  /** 1080p 기준 예상 인코딩 속도(실시간 배수) — 시작 전 예상 시간 계산용 */
  videoSpeed1080p: number;
  /** 영상 원본 크기 한도(바이트) — 서버 임시 공간 */
  videoSourceMaxBytes: number | null;
  /** 음성을 원본에서 만들 수 있는 원본 크기 한도(바이트). 넘으면 받아쓰기용 음성으로 만든다 */
  audioSourceMaxBytes: number | null;
  /** 서버리스(Vercel) 배포인지 */
  serverless: boolean;
}

/** 영상 인코딩 예상 시간(초): 남길 길이 / (1080p 기준 속도 × 화소 비율) + 여유 10초 */
export function estimateVideoSeconds(input: { keptMs: number; width: number | null; height: number | null }, limits: Pick<CutLimits, "videoSpeed1080p">): number {
  const pixels = Math.max(1, (input.width ?? 1920) * (input.height ?? 1080));
  const speed = Math.max(0.05, Math.min(20, limits.videoSpeed1080p * ((1920 * 1080) / pixels)));
  return Math.round(input.keptMs / 1000 / speed) + 10;
}

// ───────────────────────── 막힌 사유 ─────────────────────────

export interface CutBlockReason {
  code: string;
  message: string;
  tab?: "files" | "editor";
  tabLabel?: string;
}

export const XML_FALLBACK_HINT = "XML 컷 목록으로 편집 프로그램에서 열어 주세요";

export function videoTimeLimitMessage(maxSeconds: number): string {
  return `영상은 서버 처리 시간 한도(약 ${maxSeconds}초) 안에 끝나지 않아요. ${XML_FALLBACK_HINT}.`;
}

export interface CutTarget {
  kind: "audio" | "video" | "unknown";
  sizeBytes: number;
  width: number | null;
  height: number | null;
  /** 이 녹음의 전사문 (없으면 null) */
  transcript: { hasTimestamps: boolean; isDemo: boolean } | null;
}

/**
 * 고른 결과물을 만들 수 없는 이유 (없으면 null). 서버도 같은 함수로 다시 검사한다.
 * keptMs: 무음을 뺀 뒤 길이 (영상 예상 시간 계산)
 */
export function cutOutputBlockReason(output: CutOutput, target: CutTarget, plan: { keptMs: number }, limits: CutLimits): CutBlockReason | null {
  if (output === "srt" || output === "srt_source" || output === "vtt") {
    if (!target.transcript) return { code: "NO_TRANSCRIPT", message: "이 녹음에는 아직 전사문이 없어요. 받아쓰기를 마치면 자막도 만들 수 있어요.", tab: "files", tabLabel: "녹음으로 이동" };
    if (!target.transcript.hasTimestamps) return { code: "NO_TIMESTAMPS", message: "문장 시간이 없어 자막을 만들 수 없어요.", tab: "editor", tabLabel: "전사문으로 이동" };
    return null;
  }
  if (output === "video") {
    if (target.kind !== "video") return { code: "NOT_VIDEO", message: "영상이 아닌 녹음이라 영상 파일은 만들지 않아요. 무음 뺀 음성을 골라 주세요." };
    if (limits.videoSourceMaxBytes !== null && target.sizeBytes > limits.videoSourceMaxBytes) {
      return { code: "CUT_SOURCE_TOO_LARGE", message: `원본 영상이 커서 서버에서 처리할 수 없어요. ${XML_FALLBACK_HINT}.` };
    }
    if (limits.videoMaxSeconds !== null && estimateVideoSeconds({ keptMs: plan.keptMs, width: target.width, height: target.height }, limits) > limits.videoMaxSeconds) {
      return { code: "CUT_TIME_LIMIT", message: videoTimeLimitMessage(limits.videoMaxSeconds) };
    }
  }
  return null;
}

/** 음성을 받아쓰기용 음성(16kHz mono)으로 만들게 되는지 — 원본이 서버 한도보다 클 때 */
export function audioUsesTranscriptionCopy(target: Pick<CutTarget, "sizeBytes">, limits: Pick<CutLimits, "audioSourceMaxBytes">): boolean {
  return limits.audioSourceMaxBytes !== null && target.sizeBytes > limits.audioSourceMaxBytes;
}

export const STT_QUALITY_LABEL = "받아쓰기용 음질";

// ───────────────────────── API ─────────────────────────

/** POST /api/media/:id/silence 본문 */
export interface SilenceAnalyzeBody {
  noiseDb: NoiseDb;
}

/** POST /api/media/:id/silence 응답 */
export interface SilenceAnalysis {
  mediaId: string;
  noiseDb: NoiseDb;
  durationMs: number;
  silences: TimeRange[];
  analyzedAt: number;
  /** 저장해 둔 분석 결과를 다시 썼는지 */
  cached: boolean;
}

/** media_files.silence_cache — 민감도(dB)별 무음 목록 */
export type SilenceCache = Record<string, { silences: TimeRange[]; analyzedAt: number; minDetectMs: number }>;

/** POST /api/media/:id/cut 본문 */
export interface CutRequestBody {
  noiseDb: NoiseDb;
  minSilenceMs: number;
  paddingMs: number;
  outputs: CutOutput[];
  /** 컷 계획 종류 (없으면 무음만) */
  mode?: CutMode;
  /** 화면이 본 편집 목록 버전 — 줄 삭제가 들어갈 때 그 사이 바뀌었으면 만들지 않는다 */
  editVersion?: number;
}

/** POST /api/media/:id/cut 응답 */
export interface CutResponse {
  /** 바로 만든 파일 (XML·EDL·자막) */
  exports: ExportDTO[];
  /** 음성·영상 작업 (고르지 않았으면 null) */
  job: JobDTO | null;
  plan: { durationMs: number; keptMs: number; removedMs: number; cutCount: number };
}

/** GET /api/media/:id/cut 응답 — 최근 작업과 서버 처리 한도 */
export interface CutInfo {
  job: JobDTO | null;
  limits: CutLimits;
}

/** 작업(media_cut) payload */
export interface CutJobPayload {
  /** 없으면 무음만 (이 기능 전에 넣은 작업) */
  variant?: CutVariant;
  /** 숏폼 후보 한 구간 */
  clip?: { highlightId: string; title: string; index: number } | null;
  /** 무음을 뺄 때만 */
  noiseDb: NoiseDb | null;
  minSilenceMs: number;
  paddingMs: number;
  outputs: Array<"audio" | "video">;
  keeps: TimeRange[];
  durationMs: number;
  keptMs: number;
  removedMs: number;
  cutCount: number;
}
