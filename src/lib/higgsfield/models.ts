import { z, ZodError } from "zod";
import { AppError } from "@/lib/server/errors";
import type { HfModelKind, VisualModelInfo } from "./api-types";
import { cssAspectRatio, nearestAspectRatio } from "./aspect";

export { cssAspectRatio, nearestAspectRatio };

/**
 * Higgsfield 모델 등록부 (docs.higgsfield.ai 모델 문서 기준, 2026-11 확인).
 * 모델마다 지원 화면비·옵션이 다르므로 요청 본문은 각 모델의 zod 스키마로 마지막에 한 번 더 검증한다.
 */

export interface ModelInput {
  prompt: string;
  aspectRatio?: string | null;
  resolution?: string | null;
  negativePrompt?: string | null;
  durationSec?: number | null;
  /** 영상 모델: Higgsfield 가 접근할 수 있는 공개 이미지 URL */
  imageUrl?: string | null;
}

export interface HfModel {
  id: string;
  label: string;
  vendor: string;
  kind: HfModelKind;
  description: string;
  aspectRatios: string[];
  defaultAspectRatio: string | null;
  resolutions: string[];
  defaultResolution: string | null;
  durations: number[];
  defaultDuration: number | null;
  maxPromptLength: number;
  promptRequired: boolean;
  supportsNegativePrompt: boolean;
  custom: boolean;
  buildBody(input: ModelInput): Record<string, unknown>;
}

/** 브랜드 팔레트 (globals.css 의 --palette-primary #7A3BFF · --palette-ink #0F172A · --palette-surface #F5F5F5) */
export const BRAND_PALETTE = {
  violet: [122, 59, 255] as [number, number, number],
  ink: [15, 23, 42] as [number, number, number],
  paper: [245, 245, 245] as [number, number, number],
};

/** 글자·로고가 생기지 않도록 하는 제외 프롬프트 (지원 모델만) */
export const NEGATIVE_NO_TEXT = "text, letters, words, numbers, typography, captions, logo, watermark, signature, low quality, blurry";

const RECRAFT_RATIOS = ["1:1", "2:1", "1:2", "3:2", "2:3", "4:3", "3:4", "5:4", "4:5", "6:10", "14:10", "10:14", "16:9", "9:16"];
const QWEN_RATIOS = ["1:1", "2:3", "3:2", "3:4", "4:3", "7:9", "9:7", "9:16", "16:9", "21:9"];
const GROK_RATIOS = ["auto", "1:1", "1:2", "2:1", "3:2", "2:3", "4:3", "3:4", "16:9", "9:16"];

function parseBody<S extends z.ZodType>(schema: S, value: unknown, modelId: string): Record<string, unknown> {
  try {
    return schema.parse(value) as Record<string, unknown>;
  } catch (err) {
    if (err instanceof ZodError) {
      const detail = err.issues.map((i) => `${i.path.join(".") || "(본문)"}: ${i.message}`).join("; ");
      throw new AppError("VISUAL_INVALID", "생성 옵션이 고른 모델의 조건에 맞지 않아요.", { status: 400, detail: `${modelId} · ${detail}`.slice(0, 2000) });
    }
    throw err;
  }
}

const rgb = z.object({ rgb: z.tuple([z.number().int().min(0).max(255), z.number().int().min(0).max(255), z.number().int().min(0).max(255)]) });
const publicUrl = z.url().max(4000);

function stripped(v: string | null | undefined): string | undefined {
  const t = v?.trim();
  return t ? t : undefined;
}

// ───────────────────────── 이미지 모델 ─────────────────────────

const recraft: HfModel = {
  id: "recraft/v4.1/text-to-image",
  label: "Recraft V4.1",
  vendor: "Recraft",
  kind: "image",
  description: "브랜드 색 팔레트(보라·잉크·종이)를 직접 지정하는 일러스트·3D 스타일 이미지",
  aspectRatios: RECRAFT_RATIOS,
  defaultAspectRatio: "16:9",
  resolutions: ["1k"],
  defaultResolution: "1k",
  durations: [],
  defaultDuration: null,
  maxPromptLength: 10_000,
  promptRequired: true,
  supportsNegativePrompt: false,
  custom: false,
  buildBody(i) {
    return parseBody(
      z.object({
        prompt: z.string().min(1).max(10_000),
        resolution: z.literal("1k"),
        aspect_ratio: z.enum(RECRAFT_RATIOS as [string, ...string[]]),
        output_format: z.enum(["jpg", "png", "webp"]),
        colors: z.array(rgb).min(1).max(5),
        background_color: rgb,
      }),
      {
        prompt: i.prompt.trim(),
        resolution: "1k",
        aspect_ratio: i.aspectRatio ?? "16:9",
        output_format: "png",
        colors: [BRAND_PALETTE.violet, BRAND_PALETTE.ink, BRAND_PALETTE.paper].map((c) => ({ rgb: [...c] })),
        background_color: { rgb: [...BRAND_PALETTE.paper] },
      },
      "recraft/v4.1/text-to-image",
    );
  },
};

const qwen: HfModel = {
  id: "alibaba/qwen-image-3/text-to-image",
  label: "Qwen Image 3",
  vendor: "Alibaba",
  kind: "image",
  description: "사실적인 묘사, 제외 프롬프트(글자·로고 금지) 지원, 2K 해상도 가능",
  aspectRatios: QWEN_RATIOS,
  defaultAspectRatio: "16:9",
  resolutions: ["1k", "2k"],
  defaultResolution: "1k",
  durations: [],
  defaultDuration: null,
  maxPromptLength: 5000,
  promptRequired: true,
  supportsNegativePrompt: true,
  custom: false,
  buildBody(i) {
    return parseBody(
      z
        .object({
          prompt: z.string().min(1).max(5000),
          resolution: z.enum(["1k", "2k"]),
          aspect_ratio: z.enum(QWEN_RATIOS as [string, ...string[]]),
          negative_prompt: z.string().max(2000).optional(),
          prompt_extend: z.boolean(),
          enable_thinking: z.boolean(),
        })
        .refine((b) => !b.enable_thinking || b.prompt_extend, { message: "enable_thinking 은 prompt_extend 가 켜져 있어야 해요.", path: ["enable_thinking"] }),
      {
        prompt: i.prompt.trim(),
        resolution: i.resolution ?? "1k",
        aspect_ratio: i.aspectRatio ?? "16:9",
        negative_prompt: stripped(i.negativePrompt) ?? NEGATIVE_NO_TEXT,
        // 프롬프트 자동 확장은 글자를 넣는 경우가 있어 끈다 (브랜드 문구를 그대로 쓴다)
        prompt_extend: false,
        enable_thinking: false,
      },
      "alibaba/qwen-image-3/text-to-image",
    );
  },
};

const zImage: HfModel = {
  id: "z-image/turbo",
  label: "Z-Image Turbo",
  vendor: "Tongyi-MAI",
  kind: "image",
  description: "가장 빠르고 저렴한 생성 (프롬프트 800자 제한)",
  aspectRatios: QWEN_RATIOS,
  defaultAspectRatio: "16:9",
  resolutions: ["1k", "2k"],
  defaultResolution: "1k",
  durations: [],
  defaultDuration: null,
  maxPromptLength: 800,
  promptRequired: true,
  supportsNegativePrompt: false,
  custom: false,
  buildBody(i) {
    return parseBody(
      z.object({
        prompt: z.string().min(1).max(800),
        resolution: z.enum(["1k", "2k"]),
        aspect_ratio: z.enum(QWEN_RATIOS as [string, ...string[]]),
      }),
      { prompt: i.prompt.trim(), resolution: i.resolution ?? "1k", aspect_ratio: i.aspectRatio ?? "16:9" },
      "z-image/turbo",
    );
  },
};

const grok: HfModel = {
  id: "xai/grok-imagine-image-2.0",
  label: "Grok Imagine Image 2.0",
  vendor: "xAI",
  kind: "image",
  description: "자유로운 스타일의 이미지 (품질 medium)",
  aspectRatios: GROK_RATIOS.filter((r) => r !== "auto"),
  defaultAspectRatio: "16:9",
  resolutions: ["1k", "2k"],
  defaultResolution: "1k",
  durations: [],
  defaultDuration: null,
  maxPromptLength: 4000,
  promptRequired: true,
  supportsNegativePrompt: false,
  custom: false,
  buildBody(i) {
    return parseBody(
      z.object({
        prompt: z.string().min(1).max(4000),
        quality: z.enum(["low", "medium"]),
        resolution: z.enum(["1k", "2k"]),
        aspect_ratio: z.enum(GROK_RATIOS as [string, ...string[]]),
      }),
      { prompt: i.prompt.trim(), quality: "medium", resolution: i.resolution ?? "1k", aspect_ratio: i.aspectRatio ?? "16:9" },
      "xai/grok-imagine-image-2.0",
    );
  },
};

// ───────────────────────── 영상 모델 (이미지 → 영상) ─────────────────────────

const seedance: HfModel = {
  id: "bytedance/seedance-2.0/image-to-video",
  label: "Seedance 2.0",
  vendor: "ByteDance",
  kind: "video",
  description: "이미지를 4–15초 영상으로 (소리 없음, 720p 기본)",
  aspectRatios: [],
  defaultAspectRatio: null,
  resolutions: ["480p", "720p", "1080p", "4k"],
  defaultResolution: "720p",
  durations: [4, 5, 6, 8, 10, 12, 15],
  defaultDuration: 5,
  maxPromptLength: 3000,
  promptRequired: false,
  supportsNegativePrompt: false,
  custom: false,
  buildBody(i) {
    return parseBody(
      z.object({
        image_url: publicUrl,
        prompt: z.string().max(3000).optional(),
        duration: z.number().int().min(4).max(15),
        resolution: z.enum(["480p", "720p", "1080p", "4k"]),
        generate_audio: z.literal(false),
      }),
      { image_url: i.imageUrl, prompt: stripped(i.prompt), duration: i.durationSec ?? 5, resolution: i.resolution ?? "720p", generate_audio: false },
      "bytedance/seedance-2.0/image-to-video",
    );
  },
};

const kling: HfModel = {
  id: "kling-video/v3.0/std/image-to-video",
  label: "Kling 3.0 Standard",
  vendor: "Kuaishou",
  kind: "video",
  description: "이미지를 3–15초 영상으로 (소리 끔)",
  aspectRatios: [],
  defaultAspectRatio: null,
  resolutions: [],
  defaultResolution: null,
  durations: [3, 5, 8, 10, 15],
  defaultDuration: 5,
  maxPromptLength: 2500,
  promptRequired: true,
  supportsNegativePrompt: false,
  custom: false,
  buildBody(i) {
    return parseBody(
      z.object({
        image_url: publicUrl,
        prompt: z.string().min(1).max(2500),
        duration: z.number().int().min(3).max(15),
        sound: z.enum(["on", "off"]),
        cfg_scale: z.number().min(0).max(1),
      }),
      { image_url: i.imageUrl, prompt: i.prompt.trim(), duration: i.durationSec ?? 5, sound: "off", cfg_scale: 0.5 },
      "kling-video/v3.0/std/image-to-video",
    );
  },
};

const hailuo: HfModel = {
  id: "minimax/hailuo-2.3/standard/image-to-video",
  label: "Hailuo 2.3 Standard",
  vendor: "MiniMax",
  kind: "video",
  description: "이미지를 6초 또는 10초 영상으로",
  aspectRatios: [],
  defaultAspectRatio: null,
  resolutions: [],
  defaultResolution: null,
  durations: [6, 10],
  defaultDuration: 6,
  maxPromptLength: 2000,
  promptRequired: true,
  supportsNegativePrompt: false,
  custom: false,
  buildBody(i) {
    return parseBody(
      z.object({
        image_url: publicUrl,
        prompt: z.string().min(1).max(2000),
        duration: z.union([z.literal(6), z.literal(10)]),
        prompt_optimizer: z.boolean(),
      }),
      { image_url: i.imageUrl, prompt: i.prompt.trim(), duration: i.durationSec ?? 6, prompt_optimizer: false },
      "minimax/hailuo-2.3/standard/image-to-video",
    );
  },
};

export const MODEL_REGISTRY: HfModel[] = [recraft, qwen, zImage, grok, seedance, kling, hailuo];

const COMMON_RATIOS = ["1:1", "3:4", "4:3", "16:9", "9:16"];

/** 등록부에 없는 endpoint id (환경 변수로 지정) — 문서상 공통 필드만 보낸다 */
function customModel(id: string, kind: HfModelKind): HfModel {
  return {
    id,
    label: id,
    vendor: "Higgsfield",
    kind,
    description: "서버 설정으로 지정한 모델 — 공통 옵션만 보내요",
    aspectRatios: kind === "image" ? COMMON_RATIOS : [],
    defaultAspectRatio: kind === "image" ? "16:9" : null,
    resolutions: [],
    defaultResolution: null,
    durations: kind === "video" ? [5] : [],
    defaultDuration: kind === "video" ? 5 : null,
    maxPromptLength: 2000,
    promptRequired: true,
    supportsNegativePrompt: false,
    custom: true,
    buildBody(i) {
      return kind === "image"
        ? parseBody(z.object({ prompt: z.string().min(1).max(2000), aspect_ratio: z.string().min(1) }), { prompt: i.prompt.trim(), aspect_ratio: i.aspectRatio ?? "16:9" }, id)
        : parseBody(
            z.object({ image_url: publicUrl, prompt: z.string().min(1).max(2000), duration: z.number().int().min(1).max(30) }),
            { image_url: i.imageUrl, prompt: i.prompt.trim(), duration: i.durationSec ?? 5 },
            id,
          );
    },
  };
}

const ENDPOINT_RE = /^[a-z0-9][a-z0-9._-]*(?:\/[a-z0-9][a-z0-9._-]*)*$/i;

/** 사용 가능한 모델: 등록부 + (등록부에 없는) 환경 변수 기본 모델 */
export function listModels(defaults: { image: string; video: string }): HfModel[] {
  const list = [...MODEL_REGISTRY];
  for (const [kind, id] of [
    ["image", defaults.image],
    ["video", defaults.video],
  ] as const) {
    if (id && !list.some((m) => m.id === id) && ENDPOINT_RE.test(id) && !id.includes("..")) list.push(customModel(id, kind));
  }
  return list;
}

export function findModel(id: string, defaults: { image: string; video: string }): HfModel | undefined {
  return listModels(defaults).find((m) => m.id === id);
}

export function toModelInfo(m: HfModel, defaults: { image: string; video: string }): VisualModelInfo {
  return {
    id: m.id,
    label: m.label,
    vendor: m.vendor,
    kind: m.kind,
    description: m.description,
    aspectRatios: m.aspectRatios,
    defaultAspectRatio: m.defaultAspectRatio,
    resolutions: m.resolutions,
    defaultResolution: m.defaultResolution,
    durations: m.durations,
    defaultDuration: m.defaultDuration,
    maxPromptLength: m.maxPromptLength,
    promptRequired: m.promptRequired,
    supportsNegativePrompt: m.supportsNegativePrompt,
    isDefault: m.id === (m.kind === "image" ? defaults.image : defaults.video),
    custom: m.custom,
  };
}
