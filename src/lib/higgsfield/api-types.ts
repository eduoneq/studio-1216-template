/**
 * Higgsfield 비주얼 API 의 요청·응답 형태 (서버·클라이언트 공용 — 타입만, server-only 아님).
 * 공용 DTO(VisualDTO 등)는 src/lib/types.ts 에 있다.
 */
import type { VisualKind, VisualSourceKind } from "@/lib/types";

export type HfModelKind = "image" | "video";

/** 화면에 보여 줄 모델 정보 (GET /api/visuals/models) */
export interface VisualModelInfo {
  /** Higgsfield endpoint id (예: recraft/v4.1/text-to-image) */
  id: string;
  label: string;
  vendor: string;
  kind: HfModelKind;
  description: string;
  aspectRatios: string[];
  defaultAspectRatio: string | null;
  resolutions: string[];
  defaultResolution: string | null;
  /** 영상 길이(초) 선택지 */
  durations: number[];
  defaultDuration: number | null;
  maxPromptLength: number;
  /** 프롬프트 필수 여부 (Seedance 는 선택, Kling·Hailuo 는 필수) */
  promptRequired: boolean;
  supportsNegativePrompt: boolean;
  /** 환경 변수로 지정한 기본 모델 */
  isDefault: boolean;
  /** 등록부에 없는 모델(환경 변수로 지정) — 최소 필드만 보낸다 */
  custom: boolean;
}

export interface VisualModelsResponse {
  configured: boolean;
  defaults: { image: string; video: string };
  models: VisualModelInfo[];
  /** Higgsfield 쪽 보존 기간(일) — 결과는 이 서버에 따로 저장된다 */
  providerRetentionDays: number;
}

/** AI 초안의 핵심 발언 (카드 문구) */
export interface VisualQuoteOption {
  id: string;
  quote: string;
  speaker: string | null;
  context: string;
  /** 데모 AI 초안이거나 데모 전사를 근거로 만든 초안의 발언 — 화면·카드 PNG 에 '데모' 표시 */
  isDemo: boolean;
}

/**
 * 비주얼 출처 한 항목 (sources.ts listVisualSources). 종류별로 쓰는 칸이 다르다:
 *  - quote · pre_quote · script_quote: text = 발언, speaker, reason = 맥락(정리) · 쓰임새(사전 인터뷰) · 없음(원고 인용)
 *  - shortform: title = text = 숏폼 제목, timeRange = 구간, reason = 이유
 *  - article: title = 원고 기사 초안의 인용 제목, subtitle = 부제(text = 부제, 없으면 제목)
 */
export interface VisualSource {
  kind: VisualSourceKind;
  id: string;
  text: string;
  speaker?: string | null;
  title?: string | null;
  subtitle?: string | null;
  timeRange?: { startMs: number; endMs: number; mediaId?: string | null } | null;
  reason?: string | null;
  /** 승인한 출처인지 (정리 핵심 발언은 검수의 '검토 완료', 사전 인터뷰 노트·원고는 각 화면의 승인). 목록은 승인한 것이 먼저 */
  approved: boolean;
  /** 승인 시각 (승인 전이면 null) */
  approvedAt?: number | null;
  /** 화면에 보이는 출처 이름 (source-labels.ts SOURCE_LABEL) */
  sourceLabel: string;
  /** 데모 정리·데모 데이터에서 온 문구 — 화면·PNG 에 '데모' 표시 */
  isDemo: boolean;
}

/** 비주얼에서 고를 수 있는 채널 (channels 표 한 줄 + 비주얼 레시피 여부) */
export interface VisualChannelOption {
  id: string;
  slug: string;
  /** 채널 표의 이름 — 표지·카드에 글자로만 쓴다 */
  name: string;
  /** 레시피가 있는 채널만 (예: 일·창업 소품). 없으면 이름만 쓰고 소품·채널 사진 없이 만든다 */
  moodLabel: string | null;
}

/** 세로 숏폼(기본 변환)에 쓸 수 있는 영상 녹음 */
export interface VisualVideoOption {
  id: string;
  name: string;
  durationMs: number | null;
  width: number | null;
  height: number | null;
}

/** GET /api/projects/:id/visuals/sources */
export interface VisualSourcesResponse {
  sources: VisualSource[];
  videos: VisualVideoOption[];
  /** 채널 표(channels, 설정 › 채널)가 정본 — 이름은 표에서, 소품·사진은 slug 로 맞춘 비주얼 레시피(없으면 moodLabel null) */
  channels: VisualChannelOption[];
  /** 이 인터뷰 출연자의 채널 slug (출연 확정 때 고른 채널). 숏폼 표지·기사 대표 이미지의 처음 선택 */
  defaultChannel: string | null;
  /** 세로 숏폼 기본 변환의 최대 길이(초) */
  verticalMaxSec: number;
  /** Higgsfield 공개 API 에 세로 변환(reframe)이 있는지 — 없으면 '기본 변환'(이 서버의 ffmpeg) */
  reframeAvailable: boolean;
}

export interface VisualSuggestion {
  kind: VisualKind;
  /** 영어 프롬프트 (이미지 안에 글자가 생기지 않도록 요청) */
  prompt: string;
  /** 요청 화면비 (motion 은 원본 이미지를 따른다) */
  aspectRatio: string | null;
  negativePrompt: string | null;
  /** 추천 근거 (한국어 설명) */
  basedOn: string[];
}

export interface VisualSuggestResponse {
  suggestion: VisualSuggestion;
  /** quote_card: AI 초안의 핵심 발언 목록 */
  quotes: VisualQuoteOption[];
  /** AI 초안이 있는지 */
  draftAvailable: boolean;
  /** 프롬프트에 반영한 채널 (채널 표에 없으면 null, 레시피가 없는 채널은 moodLabel null) */
  channel?: { slug: string; name: string; moodLabel: string | null } | null;
}

/** POST /api/projects/:id/visuals · POST /api/visuals/estimate 본문 */
export interface CreateVisualBody {
  kind: VisualKind;
  model?: string;
  prompt: string;
  aspectRatio?: string;
  resolution?: string;
  durationSec?: number;
  negativePrompt?: string;
  quoteId?: string;
  sourceVisualId?: string;
  /** 출처 (카드·표지·대표 이미지·세로 숏폼). manual = 담당자가 직접 적은 문구 */
  sourceKind?: VisualSourceKind | "manual";
  sourceId?: string;
  /** 채널 슬러그 또는 이름 */
  channel?: string;
  /** 직접 적은 제목(숏폼 표지·기사 대표 이미지) */
  title?: string;
  /** 직접 적은 이유(숏폼) */
  reason?: string;
  /** 직접 적은 부제(기사) */
  subtitle?: string;
  /** 세로 숏폼: 영상 녹음 · 구간(ms) · 9:16 맞추는 방식(가운데 자르기 · 종이색 여백) */
  mediaId?: string;
  startMs?: number;
  endMs?: number;
  frame?: "crop" | "pad";
}

export interface EstimateVisualBody extends CreateVisualBody {
  projectId: string;
}

export interface VisualEstimateResponse {
  usd: string;
  model: string;
  modelLabel: string;
}

/** visuals.params 에 저장하는 생성 설정 (VisualDTO.params) */
export interface VisualParams {
  /** 요청한 화면비 (quote_card 는 4:5) */
  aspectRatio?: string | null;
  /** 모델에 실제로 보낸 화면비 (모델이 지원하는 가장 가까운 값) */
  modelAspectRatio?: string | null;
  resolution?: string | null;
  durationSec?: number | null;
  negativePrompt?: string | null;
  /** quote_card: 생성 당시 핵심 발언 (초안이 다시 생성돼도 카드를 그릴 수 있게). isDemo = 데모 초안의 발언이었는지 */
  quote?: { text: string; speaker: string | null; context: string; isDemo?: boolean } | null;
  /** motion: 원본 이미지 정보 */
  source?: { kind: VisualKind; aspectRatio: string | null; width: number | null; height: number | null } | null;
  /** Higgsfield 에 실제로 보낸 본문 (재시도 시 같은 본문·같은 Idempotency-Key 로 다시 보낸다) */
  body?: Record<string, unknown> | null;
  /** 이 이미지를 모션 원본으로 올려 둔 Higgsfield 공개 URL (짧게 재사용) */
  hfUpload?: { url: string; at: number } | null;
  /** Higgsfield 에 요청을 접수한 시각 */
  submittedAt?: number | null;
  /** 출처 문구 (숏폼 표지·기사 대표 이미지·세로 카드 — 출처가 바뀌어도 그릴 수 있게 생성 당시 값을 남긴다) */
  origin?: {
    kind: VisualSourceKind | "manual";
    id: string | null;
    title: string | null;
    text: string | null;
    subtitle?: string | null;
    speaker?: string | null;
    reason?: string | null;
    timeRange?: { startMs: number; endMs: number; mediaId?: string | null } | null;
    isDemo: boolean;
  } | null;
  /** 채널 (slug 는 알려진 채널만) */
  channel?: { slug: string | null; name: string } | null;
  /** 세로 숏폼 기본 변환 설정 */
  vertical?: { mediaId: string; mediaName: string; startMs: number; endMs: number; frame: "crop" | "pad"; width: number; height: number } | null;
}
