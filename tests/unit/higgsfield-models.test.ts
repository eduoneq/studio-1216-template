import { describe, expect, it } from "vitest";
import { BRAND_PALETTE, cssAspectRatio, findModel, listModels, MODEL_REGISTRY, NEGATIVE_NO_TEXT, nearestAspectRatio, toModelInfo } from "@/lib/higgsfield/models";
import { AppError } from "@/lib/server/errors";

const DEFAULTS = { image: "recraft/v4.1/text-to-image", video: "bytedance/seedance-2.0/image-to-video" };
const model = (id: string) => {
  const m = findModel(id, DEFAULTS);
  if (!m) throw new Error(`no model ${id}`);
  return m;
};

function invalid(fn: () => unknown): AppError {
  try {
    fn();
  } catch (e) {
    if (e instanceof AppError) return e;
    throw e;
  }
  throw new Error("expected VISUAL_INVALID");
}

describe("모델 등록부", () => {
  it("문서의 7개 endpoint 를 이미지·영상으로 구분한다", () => {
    expect(MODEL_REGISTRY.map((m) => m.id)).toEqual([
      "recraft/v4.1/text-to-image",
      "alibaba/qwen-image-3/text-to-image",
      "z-image/turbo",
      "xai/grok-imagine-image-2.0",
      "bytedance/seedance-2.0/image-to-video",
      "kling-video/v3.0/std/image-to-video",
      "minimax/hailuo-2.3/standard/image-to-video",
    ]);
    expect(MODEL_REGISTRY.filter((m) => m.kind === "image")).toHaveLength(4);
    const info = toModelInfo(model(DEFAULTS.image), DEFAULTS);
    expect(info.isDefault).toBe(true);
    expect(info.custom).toBe(false);
  });

  it("등록부에 없는 기본 모델(환경 변수)은 사용자 지정 모델로 추가된다", () => {
    const list = listModels({ image: "acme/new-model/text-to-image", video: DEFAULTS.video });
    const custom = list.find((m) => m.id === "acme/new-model/text-to-image");
    expect(custom?.custom).toBe(true);
    expect(custom?.buildBody({ prompt: "a ring", aspectRatio: "1:1" })).toEqual({ prompt: "a ring", aspect_ratio: "1:1" });
    // 경로 탈출 같은 이상한 값은 무시
    expect(listModels({ image: "../etc", video: DEFAULTS.video }).some((m) => m.id === "../etc")).toBe(false);
  });

  it("가장 가까운 화면비 (4:5 카드 → Qwen 7:9, Grok 3:4, Recraft 4:5)", () => {
    expect(nearestAspectRatio("4:5", model("recraft/v4.1/text-to-image").aspectRatios)).toBe("4:5");
    expect(nearestAspectRatio("4:5", model("alibaba/qwen-image-3/text-to-image").aspectRatios)).toBe("7:9");
    expect(nearestAspectRatio("4:5", model("xai/grok-imagine-image-2.0").aspectRatios)).toBe("3:4");
    expect(nearestAspectRatio("16:9", ["1:1", "16:9"])).toBe("16:9");
    expect(nearestAspectRatio("bad", ["1:1"])).toBeNull();
    expect(cssAspectRatio("4:5")).toBe("4 / 5");
  });
});

describe("요청 본문 (모델별 zod 검증)", () => {
  it("Recraft V4.1: 브랜드 팔레트 colors·background_color, 1k, png", () => {
    const body = model("recraft/v4.1/text-to-image").buildBody({ prompt: "  a cobalt ring  ", aspectRatio: "4:5" });
    expect(body).toEqual({
      prompt: "a cobalt ring",
      resolution: "1k",
      aspect_ratio: "4:5",
      output_format: "png",
      colors: [{ rgb: [122, 59, 255] }, { rgb: [15, 23, 42] }, { rgb: [245, 245, 245] }],
      background_color: { rgb: [245, 245, 245] },
    });
    // 브랜드 주 색 #7A3BFF
    expect(BRAND_PALETTE.violet).toEqual([122, 59, 255]);
    expect(invalid(() => model("recraft/v4.1/text-to-image").buildBody({ prompt: "x", aspectRatio: "7:9" })).code).toBe("VISUAL_INVALID");
    expect(invalid(() => model("recraft/v4.1/text-to-image").buildBody({ prompt: "   " })).code).toBe("VISUAL_INVALID");
  });

  it("Qwen Image 3: 제외 프롬프트 기본값(글자 금지), prompt_extend 꺼짐", () => {
    const body = model("alibaba/qwen-image-3/text-to-image").buildBody({ prompt: "a globe", aspectRatio: "7:9", resolution: "2k" });
    expect(body).toMatchObject({ prompt: "a globe", aspect_ratio: "7:9", resolution: "2k", negative_prompt: NEGATIVE_NO_TEXT, prompt_extend: false, enable_thinking: false });
    expect(invalid(() => model("alibaba/qwen-image-3/text-to-image").buildBody({ prompt: "a", aspectRatio: "4:5" })).detail).toContain("aspect_ratio");
  });

  it("Z-Image Turbo: 프롬프트 800자 제한", () => {
    const m = model("z-image/turbo");
    expect(m.buildBody({ prompt: "a".repeat(800), aspectRatio: "16:9" })).toMatchObject({ resolution: "1k", aspect_ratio: "16:9" });
    expect(invalid(() => m.buildBody({ prompt: "a".repeat(801) })).code).toBe("VISUAL_INVALID");
  });

  it("Grok Imagine Image 2.0: quality medium", () => {
    expect(model("xai/grok-imagine-image-2.0").buildBody({ prompt: "p", aspectRatio: "3:4" })).toEqual({ prompt: "p", quality: "medium", resolution: "1k", aspect_ratio: "3:4" });
  });

  it("Seedance 2.0: image_url 필수, 정수 길이 4–15, 소리 없음", () => {
    const m = model("bytedance/seedance-2.0/image-to-video");
    expect(m.buildBody({ prompt: "push in", imageUrl: "https://cdn.test/a.png", durationSec: 5 })).toEqual({
      image_url: "https://cdn.test/a.png",
      prompt: "push in",
      duration: 5,
      resolution: "720p",
      generate_audio: false,
    });
    expect(invalid(() => m.buildBody({ prompt: "x", imageUrl: null, durationSec: 5 })).detail).toContain("image_url");
    expect(invalid(() => m.buildBody({ prompt: "x", imageUrl: "https://a.test/i.png", durationSec: 3 })).detail).toContain("duration");
    expect(invalid(() => m.buildBody({ prompt: "x", imageUrl: "https://a.test/i.png", durationSec: 4.5 })).code).toBe("VISUAL_INVALID");
  });

  it("Kling 3.0: 프롬프트 필수(2500자), sound off", () => {
    const m = model("kling-video/v3.0/std/image-to-video");
    expect(m.buildBody({ prompt: "slow", imageUrl: "https://a.test/i.png", durationSec: 10 })).toEqual({
      image_url: "https://a.test/i.png",
      prompt: "slow",
      duration: 10,
      sound: "off",
      cfg_scale: 0.5,
    });
    expect(invalid(() => m.buildBody({ prompt: "", imageUrl: "https://a.test/i.png" })).code).toBe("VISUAL_INVALID");
    expect(invalid(() => m.buildBody({ prompt: "a".repeat(2501), imageUrl: "https://a.test/i.png" })).code).toBe("VISUAL_INVALID");
  });

  it("Hailuo 2.3: 6초·10초만", () => {
    const m = model("minimax/hailuo-2.3/standard/image-to-video");
    expect(m.buildBody({ prompt: "p", imageUrl: "https://a.test/i.png", durationSec: 10 })).toEqual({ image_url: "https://a.test/i.png", prompt: "p", duration: 10, prompt_optimizer: false });
    expect(invalid(() => m.buildBody({ prompt: "p", imageUrl: "https://a.test/i.png", durationSec: 8 })).code).toBe("VISUAL_INVALID");
  });
});
