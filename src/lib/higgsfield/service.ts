import "server-only";
import fsp from "node:fs/promises";
import { z } from "zod";
import { getSqlite } from "@/lib/db/client";
import type { VisualRow } from "@/lib/db/schema";
import { cancelJob } from "@/lib/jobs/cancel";
import { enqueueJob, hasActiveJob } from "@/lib/jobs/queue";
import { getProject, requireProject, touchProject, updateProject } from "@/lib/projects/repo";
import { getConfig } from "@/lib/server/config";
import { AppError } from "@/lib/server/errors";
import { particle } from "@/lib/format";
import { logEvent } from "@/lib/server/events";
import { localFile, removeDataPath, visualPath } from "@/lib/server/storage";
import { getMedia, listMedia } from "@/lib/media/repo";
import type { VisualKind, VisualSourceKind } from "@/lib/types";
import type { VisualEstimateResponse, VisualParams, VisualQuoteOption, VisualSourcesResponse, VisualSuggestResponse, VisualModelsResponse } from "./api-types";
import type { ChannelStyle } from "./channel-style";
import { defaultVisualChannel, findVisualChannel, listVisualChannels } from "./channels";
import { getHiggsfieldClient, isHiggsfieldConfigured, notConfiguredError, type HiggsfieldClient } from "./client";
import { findModel, listModels, nearestAspectRatio, NEGATIVE_NO_TEXT, toModelInfo, type HfModel } from "./models";
import { suggestArticleHeroPrompt, suggestCoverPrompt, suggestMotionPrompt, suggestQuoteCardPrompt, suggestQuoteStoryPrompt, suggestShortformCoverPrompt, type ChannelTail } from "./prompts";
import { countActiveVisuals, deleteVisualRow, getDraftForVisuals, getVisual, insertVisual, isLocalVisualKind, KIND_LABEL, mergeVisualParams, paramsOf, requireVisual } from "./repo";
import { findVisualSource, listVisualSources } from "./sources";
import { VERTICAL_FRAME_LABEL, VERTICAL_HEIGHT, VERTICAL_MAX_SEC, VERTICAL_MIN_SEC, VERTICAL_WIDTH } from "./vertical";

/** 한 프로젝트에서 동시에 진행할 수 있는 생성 수 (실수로 비용이 불어나지 않도록) */
export const MAX_ACTIVE_PER_PROJECT = 6;
/** 모션 원본으로 올린 Higgsfield 공개 URL 재사용 시간 */
const UPLOAD_REUSE_MS = 60 * 60_000;
/** Higgsfield 결과 보존 기간(일) */
export const PROVIDER_RETENTION_DAYS = 7;

export const VISUAL_KINDS = ["cover", "quote_card", "motion", "shortform_cover", "quote_card_story", "article_hero", "shortform_vertical"] as const satisfies readonly VisualKind[];

/** 화면비가 정해진 종류 — 모델이 지원하지 않으면 가장 가까운 비율로 만들고 카드·표지에서 잘라 쓴다 */
export const FIXED_ASPECT: Partial<Record<VisualKind, string>> = { quote_card: "4:5", quote_card_story: "9:16", shortform_cover: "9:16" };
/** 기사 대표 이미지 크기 */
export const ARTICLE_ASPECTS = ["16:9", "1:1"] as const;
/** Higgsfield 공개 API 에 영상 세로 변환(reframe)이 있는지 — 2026-12-23 확인: 없음 → 기본 변환(ffmpeg) */
export const HF_REFRAME_AVAILABLE = false;

/** 이미지(모션 원본으로 쓸 수 있는) 종류 */
export function isImageVisualKind(kind: VisualKind): boolean {
  return kind !== "motion" && kind !== "shortform_vertical";
}

export const VisualInputSchema = z.object({
  kind: z.enum(VISUAL_KINDS),
  model: z.string().trim().max(200).optional(),
  prompt: z.string().max(10_000).default(""),
  aspectRatio: z.string().trim().max(12).optional(),
  resolution: z.string().trim().max(12).optional(),
  durationSec: z.number().int().min(1).max(60).optional(),
  negativePrompt: z.string().max(2000).optional(),
  quoteId: z.string().trim().max(120).optional(),
  sourceVisualId: z.string().trim().max(40).optional(),
  sourceKind: z.enum(["quote", "shortform", "article", "pre_quote", "script_quote", "manual"]).optional(),
  sourceId: z.string().trim().max(120).optional(),
  channel: z.string().trim().max(60).optional(),
  title: z.string().max(200).optional(),
  reason: z.string().max(600).optional(),
  subtitle: z.string().max(600).optional(),
  mediaId: z.string().trim().max(40).optional(),
  startMs: z.number().int().min(0).max(24 * 3_600_000).optional(),
  endMs: z.number().int().min(0).max(24 * 3_600_000).optional(),
  frame: z.enum(["crop", "pad"]).optional(),
});

export type VisualInput = z.infer<typeof VisualInputSchema>;

export function modelDefaults(): { image: string; video: string } {
  const cfg = getConfig().higgsfield;
  return { image: cfg.imageModel, video: cfg.videoModel };
}

export function getModelsResponse(): VisualModelsResponse {
  const defaults = modelDefaults();
  return {
    configured: isHiggsfieldConfigured(),
    defaults,
    models: listModels(defaults).map((m) => toModelInfo(m, defaults)),
    providerRetentionDays: PROVIDER_RETENTION_DAYS,
  };
}

export interface ResolvedVisualInput {
  kind: VisualKind;
  /** Higgsfield 모델 (기본 변환처럼 이 서버에서 만드는 종류는 null) */
  model: HfModel | null;
  modelId: string;
  modelLabel: string;
  provider: "higgsfield" | "local";
  prompt: string;
  params: VisualParams;
  quoteId: string | null;
  source: VisualRow | null;
  /** 예상 비용 계산(estimate)에서는 없을 수 있다 */
  projectId: string | null;
  sourceKind: VisualSourceKind | "manual" | null;
  sourceId: string | null;
  channel: string | null;
}

function bad(code: string, message: string, detail?: string): AppError {
  return new AppError(code, message, { status: 400, detail: detail ?? null });
}

function trimmed(v: string | null | undefined): string | null {
  const t = v?.replace(/\s+/g, " ").trim();
  return t ? t : null;
}

/**
 * 채널: channels 표(정본)에 있으면 slug + 표의 이름, 레시피가 있는 채널이면 소품 꼬리까지.
 * 표에 없으면 적힌 이름 그대로(글자로만 쓴다, 소품 없음).
 */
function resolveChannel(input: { channel?: string | null }): { style: ChannelStyle | null; column: string | null; param: VisualParams["channel"] } {
  const raw = trimmed(input.channel);
  if (!raw) return { style: null, column: null, param: null };
  const ch = findVisualChannel(raw);
  if (ch) return { style: ch.style, column: ch.slug, param: { slug: ch.slug, name: ch.name } };
  return { style: null, column: raw.slice(0, 60), param: { slug: null, name: raw.slice(0, 60) } };
}

export function channelTail(style: ChannelStyle | null): ChannelTail | null {
  return style ? { name: style.name, moodLabel: style.moodLabel, props: style.props } : null;
}

type Origin = NonNullable<VisualParams["origin"]>;

/**
 * 출처 문구 찾기 (숏폼 표지·기사 대표 이미지·세로 숏폼).
 * 출처(sourceKind + sourceId)가 있으면 sources.ts 에서 찾고, 담당자가 고친 제목이 있으면 그 제목을 쓴다.
 * 출처가 없으면 직접 적은 제목(manual)이 필요하다. 예상 비용 계산에는 필요 없다.
 */
function resolveOrigin(projectId: string | null, input: VisualInput, want: "shortform" | "article", mode: "create" | "estimate", titleRequired: boolean): Origin | null {
  const title = trimmed(input.title);
  if (input.sourceKind === want && input.sourceId) {
    if (!projectId) {
      if (mode === "estimate") return null;
      throw bad("VISUAL_PROJECT_REQUIRED", "인터뷰를 골라 주세요.");
    }
    const src = findVisualSource(projectId, want, input.sourceId);
    if (!src) throw bad("VISUAL_SOURCE_NOT_FOUND", want === "shortform" ? "이 숏폼 후보를 찾을 수 없어요. 후보가 바뀌었는지 확인해 주세요." : "이 기사 초안을 찾을 수 없어요. 기사가 바뀌었는지 확인해 주세요.");
    return {
      kind: want,
      id: src.id,
      title: title ?? src.title ?? src.text,
      text: src.text,
      subtitle: want === "article" ? (trimmed(input.subtitle) ?? src.subtitle ?? null) : null,
      reason: want === "shortform" ? (trimmed(input.reason) ?? src.reason ?? null) : null,
      timeRange: src.timeRange ?? null,
      isDemo: src.isDemo,
    };
  }
  if (!title) {
    if (!titleRequired || mode === "estimate") return null;
    throw bad("VISUAL_TITLE_REQUIRED", want === "shortform" ? "숏폼 제목을 적어 주세요." : "기사 제목을 적어 주세요.");
  }
  return {
    kind: "manual",
    id: null,
    title,
    text: title,
    subtitle: want === "article" ? trimmed(input.subtitle) : null,
    reason: want === "shortform" ? trimmed(input.reason) : null,
    timeRange: null,
    isDemo: false,
  };
}

/** 세로 숏폼(기본 변환) 검증 — Higgsfield 를 부르지 않는다 */
function resolveVertical(projectId: string | null, input: VisualInput, mode: "create" | "estimate"): ResolvedVisualInput {
  if (mode === "estimate") throw bad("VISUAL_NO_COST", "세로 숏폼 기본 변환은 이 서버에서 만들어 생성 비용이 들지 않아요.");
  if (!projectId) throw bad("VISUAL_PROJECT_REQUIRED", "인터뷰를 골라 주세요.");
  if (!input.mediaId) throw bad("VISUAL_MEDIA_REQUIRED", "세로로 바꿀 영상 녹음을 골라 주세요.");
  const media = getMedia(input.mediaId);
  if (!media || media.projectId !== projectId) throw bad("VISUAL_MEDIA_NOT_FOUND", "이 인터뷰에서 그 녹음을 찾을 수 없어요.");
  if (media.kind !== "video") throw bad("VISUAL_MEDIA_NOT_VIDEO", "영상 녹음만 세로 숏폼으로 바꿀 수 있어요.");
  if (media.status !== "ready" || !media.storagePath) throw bad("VISUAL_MEDIA_NOT_READY", "녹음 준비가 끝난 뒤 세로 숏폼으로 바꿀 수 있어요.");
  const startMs = input.startMs;
  const endMs = input.endMs;
  if (startMs === undefined || endMs === undefined) throw bad("VISUAL_RANGE_REQUIRED", "바꿀 구간(시작·끝)을 정해 주세요.");
  if (endMs <= startMs) throw bad("VISUAL_RANGE_INVALID", "구간의 끝이 시작보다 뒤여야 해요.");
  const lenSec = (endMs - startMs) / 1000;
  if (lenSec < VERTICAL_MIN_SEC) throw bad("VISUAL_RANGE_TOO_SHORT", `구간은 ${VERTICAL_MIN_SEC}초 이상이어야 해요.`);
  if (lenSec > VERTICAL_MAX_SEC) throw bad("VISUAL_RANGE_TOO_LONG", `한 번에 ${VERTICAL_MAX_SEC}초까지 바꿀 수 있어요(지금 ${Math.round(lenSec)}초). 구간을 줄여 주세요.`);
  if (media.durationMs && startMs >= media.durationMs) throw bad("VISUAL_RANGE_INVALID", "구간이 녹음 길이를 벗어났어요.", `녹음 길이 ${media.durationMs}ms`);
  const end = media.durationMs ? Math.min(endMs, media.durationMs) : endMs;
  // 끝을 녹음 길이로 줄인 뒤에도 최소 길이를 지킨다
  if ((end - startMs) / 1000 < VERTICAL_MIN_SEC) throw bad("VISUAL_RANGE_TOO_SHORT", `구간은 ${VERTICAL_MIN_SEC}초 이상이어야 해요(녹음 끝에 닿아 줄어들었어요).`);
  const frame = input.frame ?? "crop";

  let origin: Origin | null = null;
  if (input.sourceKind === "shortform" && input.sourceId) origin = resolveOrigin(projectId, input, "shortform", mode, false);
  else {
    const title = trimmed(input.title);
    origin = title ? { kind: "manual", id: null, title, text: title, reason: trimmed(input.reason), timeRange: null, isDemo: false } : null;
  }
  const ch = resolveChannel(input);
  return {
    kind: "shortform_vertical",
    model: null,
    modelId: `local/ffmpeg-vertical-${frame}`,
    modelLabel: `기본 변환 · ${VERTICAL_FRAME_LABEL[frame]}`,
    provider: "local",
    prompt: "",
    params: {
      aspectRatio: "9:16",
      vertical: { mediaId: media.id, mediaName: media.originalName, startMs, endMs: end, frame, width: VERTICAL_WIDTH, height: VERTICAL_HEIGHT },
      origin,
      channel: ch.param,
    },
    quoteId: null,
    source: null,
    projectId,
    sourceKind: origin?.kind ?? null,
    sourceId: origin?.id ?? null,
    channel: ch.column,
  };
}

/**
 * 입력 검증 (생성·예상 비용 공통).
 *  - 종류에 맞는 모델(이미지 종류 → 이미지, motion → 영상)과 그 모델이 지원하는 화면비·해상도·길이
 *    · 화면비가 정해진 종류(카드 4:5, 세로 카드·숏폼 표지 9:16)는 모델이 지원하지 않으면 가장 가까운 비율
 *    · 기사 대표 이미지는 16:9 또는 1:1
 *  - quote_card·quote_card_story: 정리(ai_drafts) 또는 사전 인터뷰의 핵심 발언 (예상 비용 계산에는 필요 없음)
 *  - shortform_cover·article_hero: 출처(숏폼 후보·기사) 또는 직접 적은 제목
 *  - motion: 같은 프로젝트의 완성된 이미지 비주얼
 *  - shortform_vertical: Higgsfield 없이 이 서버에서 — 영상 녹음과 구간
 */
export function resolveVisualInput(projectId: string | null, input: VisualInput, mode: "create" | "estimate" = "create"): ResolvedVisualInput {
  if (input.kind === "shortform_vertical") return resolveVertical(projectId, input, mode);
  const defaults = modelDefaults();
  const wantKind = input.kind === "motion" ? "video" : "image";
  const modelId = input.model?.trim() || (wantKind === "video" ? defaults.video : defaults.image);
  const model = findModel(modelId, defaults);
  if (!model) throw bad("VISUAL_BAD_MODEL", "지원하지 않는 모델이에요.", modelId.slice(0, 200));
  if (model.kind !== wantKind) {
    throw bad("VISUAL_BAD_MODEL", wantKind === "video" ? "모션 클립에는 이미지→영상 모델을 골라 주세요." : "이미지 비주얼(커버·카드 배경·표지·대표 이미지)에는 이미지 생성 모델을 골라 주세요.", model.id);
  }

  const prompt = input.prompt.trim();
  if (model.promptRequired && !prompt) throw bad("VISUAL_PROMPT_REQUIRED", "프롬프트를 적어 주세요.");
  if (prompt.length > model.maxPromptLength) {
    throw bad("VISUAL_PROMPT_TOO_LONG", `${model.label}은(는) 프롬프트를 ${model.maxPromptLength.toLocaleString("ko-KR")}자까지 받아요(지금 ${prompt.length.toLocaleString("ko-KR")}자)`);
  }

  const params: VisualParams = {};
  if (model.kind === "image") {
    const fixed = FIXED_ASPECT[input.kind];
    let requested: string;
    let modelRatio: string | null;
    if (fixed) {
      requested = fixed;
      modelRatio = nearestAspectRatio(fixed, model.aspectRatios);
    } else if (input.kind === "article_hero") {
      requested = input.aspectRatio ?? "16:9";
      if (!(ARTICLE_ASPECTS as readonly string[]).includes(requested)) throw bad("VISUAL_BAD_ASPECT", "기사 대표 이미지는 16:9 또는 1:1 로 만들어요.", `요청: ${requested}`);
      modelRatio = nearestAspectRatio(requested, model.aspectRatios);
    } else {
      requested = input.aspectRatio ?? model.defaultAspectRatio ?? "16:9";
      modelRatio = model.aspectRatios.includes(requested) ? requested : null;
    }
    if (!modelRatio) throw bad("VISUAL_BAD_ASPECT", `${model.label}은(는) ${requested} 화면비를 지원하지 않아요.`, `지원: ${model.aspectRatios.join(", ")}`);
    params.aspectRatio = requested;
    params.modelAspectRatio = modelRatio;
  }
  if (input.resolution) {
    if (!model.resolutions.includes(input.resolution))
      throw bad("VISUAL_BAD_RESOLUTION", `${model.label}은(는) ${input.resolution} 해상도를 지원하지 않아요.`, `지원: ${model.resolutions.join(", ") || "선택 없음"}`);
    params.resolution = input.resolution;
  } else params.resolution = model.defaultResolution;
  if (model.kind === "video") {
    const d = input.durationSec ?? model.defaultDuration;
    if (d === null || d === undefined || !model.durations.includes(d))
      throw bad("VISUAL_BAD_DURATION", `${model.label}은(는) ${d ?? "?"}초 길이를 지원하지 않아요.`, `지원: ${model.durations.join(", ")}초`);
    params.durationSec = d;
  }
  if (model.supportsNegativePrompt) params.negativePrompt = input.negativePrompt?.trim() || NEGATIVE_NO_TEXT;

  const ch = resolveChannel(input);
  if (ch.param) params.channel = ch.param;
  let sourceKind: ResolvedVisualInput["sourceKind"] = null;
  let sourceId: string | null = null;

  let quoteId: string | null = null;
  if ((input.kind === "quote_card" || input.kind === "quote_card_story") && mode === "create") {
    if (!projectId) throw bad("VISUAL_QUOTE_REQUIRED", "인터뷰가 필요해요.");
    const other = input.sourceKind === "pre_quote" || input.sourceKind === "script_quote" ? input.sourceKind : null;
    const id = input.sourceId ?? input.quoteId;
    if (!id) throw bad("VISUAL_QUOTE_REQUIRED", "카드에 넣을 핵심 발언을 골라 주세요.");
    if (other) {
      const q = findVisualSource(projectId, other, id);
      if (!q) {
        throw bad(
          "VISUAL_QUOTE_NOT_FOUND",
          other === "pre_quote" ? "사전 인터뷰 노트에서 이 핵심 발언을 찾을 수 없어요. 노트를 승인했는지 확인해 주세요." : "원고 기사 초안에서 이 인용을 찾을 수 없어요. 원고가 바뀌었는지 확인해 주세요.",
        );
      }
      params.quote = { text: q.text, speaker: q.speaker ?? null, context: q.reason ?? "", isDemo: q.isDemo };
    } else {
      const draft = getDraftForVisuals(projectId);
      const q = draft?.keyQuotes.find((x) => x.id === id);
      if (!q) throw bad("VISUAL_QUOTE_NOT_FOUND", "정리에서 이 핵심 발언을 찾을 수 없어요. ‘정리’ 탭에서 핵심 발언을 확인해 주세요.");
      // 데모 초안의 발언이었는지도 남긴다 — 초안이 바뀐 뒤 저장해 둔 문구로 카드를 그려도 '데모' 표시가 유지된다
      params.quote = { text: q.quote, speaker: q.speaker, context: q.context, isDemo: Boolean(draft?.isDemo) };
    }
    quoteId = id;
    sourceKind = other ?? "quote";
    sourceId = id;
  }

  if (input.kind === "shortform_cover" || input.kind === "article_hero") {
    const origin = resolveOrigin(projectId, input, input.kind === "shortform_cover" ? "shortform" : "article", mode, true);
    if (origin) {
      params.origin = origin;
      sourceKind = origin.kind;
      sourceId = origin.id;
    }
  }

  let source: VisualRow | null = null;
  if (input.kind === "motion") {
    if (!input.sourceVisualId) throw bad("VISUAL_SOURCE_REQUIRED", "모션으로 만들 이미지를 골라 주세요.");
    const src = getVisual(input.sourceVisualId);
    const valid = src && (!projectId || src.projectId === projectId) && isImageVisualKind(src.kind) && src.status === "completed" && src.outputPath;
    if (!valid) throw bad("VISUAL_SOURCE_INVALID", "이 인터뷰에서 완성된 이미지(커버·카드 배경·숏폼 표지·기사 대표 이미지)만 모션 원본으로 쓸 수 있어요.");
    source = src;
    const sp = paramsOf(src);
    params.source = { kind: src.kind, aspectRatio: sp.modelAspectRatio ?? sp.aspectRatio ?? null, width: src.width, height: src.height };
  }

  // 생성에는 프로젝트가 필요하고, 예상 비용은 프로젝트 없이도 계산할 수 있다 (모션은 원본 이미지의 프로젝트)
  const effectiveProject = projectId ?? source?.projectId ?? null;
  if (mode === "create" && !effectiveProject) throw bad("VISUAL_PROJECT_REQUIRED", "인터뷰를 골라 주세요.");

  // 본문 형식은 여기서 한 번 미리 검증한다 (영상의 image_url 은 작업에서 업로드 후 채운다 — 검증용 자리표시자는 외부로 보내지 않는다)
  model.buildBody({
    prompt,
    aspectRatio: params.modelAspectRatio,
    resolution: params.resolution,
    negativePrompt: params.negativePrompt,
    durationSec: params.durationSec,
    imageUrl: model.kind === "video" ? "https://placeholder.invalid/source.png" : null,
  });

  return {
    kind: input.kind,
    model,
    modelId: model.id,
    modelLabel: model.label,
    provider: "higgsfield",
    prompt,
    params,
    quoteId,
    source,
    projectId: effectiveProject,
    sourceKind,
    sourceId,
    channel: ch.column,
  };
}

/** 모델에 보낼 본문 (영상은 원본 이미지 공개 URL 필요) */
export function buildRequestBody(model: HfModel, prompt: string, params: VisualParams, imageUrl: string | null): Record<string, unknown> {
  return model.buildBody({
    prompt,
    aspectRatio: params.modelAspectRatio ?? null,
    resolution: params.resolution ?? null,
    negativePrompt: params.negativePrompt ?? null,
    durationSec: params.durationSec ?? null,
    imageUrl,
  });
}

/**
 * 모션 원본 이미지를 Higgsfield 파일 입력으로 올린다(사전 서명 URL). 1시간 안에 다시 쓰면 같은 공개 URL 을 재사용한다.
 * (우리 서버의 파일 URL 은 외부에서 접근할 수 없으므로 업로드가 필요하다)
 */
export async function ensureSourceImageUrl(client: HiggsfieldClient, source: VisualRow, signal?: AbortSignal): Promise<string> {
  const fresh = getVisual(source.id);
  if (!fresh || fresh.status !== "completed" || !fresh.outputPath) {
    throw new AppError("VISUAL_SOURCE_MISSING", "모션 원본 이미지가 지워졌거나 아직 완성되지 않았어요.", { status: 400 });
  }
  const sp = paramsOf(fresh);
  if (sp.hfUpload?.url && Date.now() - sp.hfUpload.at < UPLOAD_REUSE_MS) return sp.hfUpload.url;
  let bytes: Buffer;
  try {
    bytes = await fsp.readFile(await localFile(fresh.outputPath));
  } catch {
    throw new AppError("VISUAL_SOURCE_MISSING", "모션 원본 이미지 파일을 찾을 수 없어요.", { status: 400 });
  }
  const url = await client.uploadFile(bytes, fresh.outputMime ?? "image/png", { signal });
  mergeVisualParams(fresh.id, { hfUpload: { url, at: Date.now() } });
  return url;
}

/** 생성 요청: 레코드(queued) + 작업 등록 (실제 호출은 작업 실행기에서) */
export function createVisual(projectId: string, input: VisualInput): VisualRow {
  requireProject(projectId);
  // 기본 변환(세로 숏폼)은 Higgsfield 를 부르지 않으므로 키가 없어도 만든다 — 그 밖의 종류는 키가 없으면 409
  if (!isLocalVisualKind(input.kind) && !isHiggsfieldConfigured()) throw notConfiguredError();
  const r = resolveVisualInput(projectId, input, "create");
  if (countActiveVisuals(projectId) >= MAX_ACTIVE_PER_PROJECT) {
    throw new AppError("VISUAL_TOO_MANY", `진행 중인 생성이 ${MAX_ACTIVE_PER_PROJECT}개 있어요. 끝난 뒤 다시 요청해 주세요.`, { status: 429 });
  }
  const local = r.provider === "local";
  const row = getSqlite().transaction(() => {
    const v = insertVisual({
      projectId,
      kind: r.kind,
      model: r.modelId,
      prompt: r.prompt,
      params: r.params,
      quoteId: r.quoteId,
      sourceVisualId: r.source?.id ?? null,
      provider: r.provider,
      sourceKind: r.sourceKind,
      sourceId: r.sourceId,
      channel: r.channel,
    });
    enqueueJob({
      type: "visual",
      projectId,
      targetId: v.id,
      provider: r.provider,
      payload: { kind: r.kind, model: r.modelId },
      // 기본 변환은 같은 입력으로 다시 해도 결과가 같다 — 일시적 오류만 한 번 더
      maxAttempts: local ? 2 : 3,
      stage: local ? "세로 숏폼 변환 대기 중" : "Higgsfield 생성 대기 중",
    });
    return v;
  })();
  touchProject(projectId);
  logEvent({ projectId, type: "visual.requested", message: `${KIND_LABEL[r.kind]} ${local ? "변환" : "생성"}을 요청했어요 (${r.modelLabel}).`, data: { visualId: row.id } });
  return row;
}

/** 예상 비용 (Higgsfield /estimate) — 생성하지 않는다 */
export async function estimateVisual(projectId: string | null, input: VisualInput, signal?: AbortSignal): Promise<VisualEstimateResponse> {
  if (projectId) requireProject(projectId);
  if (isLocalVisualKind(input.kind)) resolveVisualInput(projectId, input, "estimate"); // 기본 변환은 비용이 없다고 400 으로 알린다
  if (!isHiggsfieldConfigured()) throw notConfiguredError();
  const r = resolveVisualInput(projectId, input, "estimate");
  const model = r.model!;
  const client = getHiggsfieldClient();
  const imageUrl = model.kind === "video" && r.source ? await ensureSourceImageUrl(client, r.source, signal) : null;
  const body = buildRequestBody(model, r.prompt, r.params, imageUrl);
  const timeout = AbortSignal.timeout(20_000);
  const { usd } = await client.estimate(model.id, body, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  return { usd, model: model.id, modelLabel: model.label };
}

function toQuoteOption(q: { id: string; quote: string; speaker: string | null; context: string }, isDemo: boolean): VisualQuoteOption {
  return { id: q.id, quote: q.quote, speaker: q.speaker ?? null, context: q.context ?? "", isDemo };
}

export interface SuggestOptions {
  quoteId?: string | null;
  sourceKind?: VisualSourceKind | "manual" | null;
  sourceId?: string | null;
  title?: string | null;
  reason?: string | null;
  subtitle?: string | null;
  channel?: string | null;
  aspectRatio?: string | null;
  /** motion: 원본 이미지 (세로면 세로 클립 문구) */
  sourceVisualId?: string | null;
}

/** 추천 프롬프트 (영어) + quote_card 의 핵심 발언 목록 */
export function suggestVisual(projectId: string, kind: VisualKind, opts: SuggestOptions = {}): VisualSuggestResponse {
  const project = requireProject(projectId);
  const draft = getDraftForVisuals(projectId);
  const ctx = {
    title: project.title,
    description: project.description,
    interviewee: project.interviewee,
    tags: project.tags,
    headline: draft?.headline ?? null,
    topics: draft?.topics ?? [],
  };
  const ch = findVisualChannel(opts.channel);
  const style = ch?.style ?? null;
  const channel = ch ? { slug: ch.slug, name: ch.name, moodLabel: style?.moodLabel ?? null } : null;
  const tail = channelTail(style);
  const draftAvailable = Boolean(draft);
  if (kind === "cover") {
    const s = suggestCoverPrompt(ctx);
    return { suggestion: { kind, prompt: s.prompt, aspectRatio: "16:9", negativePrompt: NEGATIVE_NO_TEXT, basedOn: s.basedOn }, quotes: [], draftAvailable };
  }
  if (kind === "quote_card" || kind === "quote_card_story") {
    const quotes = draft?.keyQuotes ?? [];
    const demo = Boolean(draft?.isDemo);
    let q: { quote: string; context: string | null } | null = null;
    if ((opts.sourceKind === "pre_quote" || opts.sourceKind === "script_quote") && opts.sourceId) {
      const other = findVisualSource(projectId, opts.sourceKind, opts.sourceId);
      q = other ? { quote: other.text, context: other.reason ?? null } : null;
    } else {
      const id = opts.sourceId ?? opts.quoteId;
      const found = (id ? quotes.find((x) => x.id === id) : undefined) ?? quotes[0] ?? null;
      q = found ? { quote: found.quote, context: found.context } : null;
    }
    const s = kind === "quote_card" ? suggestQuoteCardPrompt(q, ctx) : suggestQuoteStoryPrompt(q, ctx, tail);
    return {
      suggestion: { kind, prompt: s.prompt, aspectRatio: FIXED_ASPECT[kind]!, negativePrompt: NEGATIVE_NO_TEXT, basedOn: s.basedOn },
      quotes: quotes.map((x) => toQuoteOption(x, demo)),
      draftAvailable,
      channel: kind === "quote_card_story" ? channel : null,
    };
  }
  if (kind === "shortform_cover" || kind === "article_hero") {
    const want = kind === "shortform_cover" ? "shortform" : "article";
    const src = opts.sourceKind === want && opts.sourceId ? findVisualSource(projectId, want, opts.sourceId) : null;
    const title = trimmed(opts.title) ?? src?.title ?? src?.text ?? "";
    const s =
      kind === "shortform_cover"
        ? suggestShortformCoverPrompt({ title, reason: trimmed(opts.reason) ?? src?.reason ?? null }, ctx, tail)
        : suggestArticleHeroPrompt({ title, subtitle: trimmed(opts.subtitle) ?? src?.subtitle ?? null }, ctx, tail);
    const aspectRatio = kind === "shortform_cover" ? "9:16" : opts.aspectRatio === "1:1" ? "1:1" : "16:9";
    return { suggestion: { kind, prompt: s.prompt, aspectRatio, negativePrompt: NEGATIVE_NO_TEXT, basedOn: s.basedOn }, quotes: [], draftAvailable, channel };
  }
  if (kind === "shortform_vertical") {
    return {
      suggestion: { kind, prompt: "", aspectRatio: "9:16", negativePrompt: null, basedOn: ["Higgsfield 공개 API 에 세로 변환이 없어 이 서버에서 기본 변환(가운데 자르기·종이색 여백)으로 만들어요"] },
      quotes: [],
      draftAvailable,
      channel,
    };
  }
  const src = opts.sourceVisualId ? getVisual(opts.sourceVisualId) : undefined;
  const sp = src && src.projectId === projectId ? paramsOf(src) : null;
  const vertical = sp ? (sp.modelAspectRatio ?? sp.aspectRatio) === "9:16" || (src!.width !== null && src!.height !== null && src!.height > src!.width * 1.5) : false;
  const s = suggestMotionPrompt({ vertical });
  return { suggestion: { kind, prompt: s.prompt, aspectRatio: null, negativePrompt: null, basedOn: s.basedOn }, quotes: [], draftAvailable };
}

/** 비주얼 출처 + 세로 숏폼에 쓸 영상 녹음 + 채널 목록 */
export function getVisualSourcesResponse(projectId: string): VisualSourcesResponse {
  requireProject(projectId);
  const videos = listMedia(projectId)
    .filter((m) => m.kind === "video" && m.status === "ready" && m.storagePath)
    .map((m) => ({ id: m.id, name: m.originalName, durationMs: m.durationMs, width: m.width, height: m.height }));
  return {
    sources: listVisualSources(projectId),
    videos,
    channels: listVisualChannels(),
    defaultChannel: defaultVisualChannel(projectId),
    verticalMaxSec: VERTICAL_MAX_SEC,
    reframeAvailable: HF_REFRAME_AVAILABLE,
  };
}

/** 삭제: 진행 중이면 취소 → 파일·레코드 삭제 → 프로젝트 커버였다면 해제 */
export async function deleteVisual(id: string): Promise<{ coverCleared: boolean; projectId: string }> {
  const v = requireVisual(id);
  const active = hasActiveJob({ type: "visual", targetId: id });
  if (active) await cancelJob(active.id).catch(() => undefined);
  deleteVisualRow(id);
  await Promise.all([removeDataPath(v.outputPath), removeDataPath(visualPath(v.projectId, v.id, "part"))]);
  let coverCleared = false;
  if (getProject(v.projectId)?.coverVisualId === id) {
    updateProject(v.projectId, { coverVisualId: null });
    coverCleared = true;
  }
  logEvent({ projectId: v.projectId, type: "visual.deleted", message: `${KIND_LABEL[v.kind]}${particle(KIND_LABEL[v.kind], "을", "를")} 지웠어요.${coverCleared ? " 인터뷰 커버는 기본 이미지로 돌아가요." : ""}` });
  return { coverCleared, projectId: v.projectId };
}
