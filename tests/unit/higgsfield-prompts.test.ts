import { describe, expect, it } from "vitest";
import { BRAND_STYLE, containsHangul, DEFAULT_MOTIF, MOTION_CORE, pickMotifs, pickMotifTiered, suggestCoverPrompt, suggestMotionPrompt, suggestQuoteCardPrompt } from "@/lib/higgsfield/prompts";

describe("프롬프트 추천", () => {
  const ctx = {
    title: "공방 플랫폼 창업 인터뷰",
    interviewee: "김대표",
    tags: ["창업", "로컬"],
    headline: "지역 공방의 판로를 연 플랫폼 창업기",
    topics: ["해외 진출", "인재 채용", "재구매율 성장"],
  };

  it("커버: 영어, 한글 없음, 브랜드 스타일·글자 금지, 주제에서 고른 상징 오브젝트", () => {
    const s = suggestCoverPrompt(ctx);
    expect(containsHangul(s.prompt)).toBe(false);
    expect(s.prompt).toContain(BRAND_STYLE);
    expect(s.prompt).toContain("no text");
    expect(s.prompt).toContain("no letters");
    expect(s.motifs).toHaveLength(2);
    expect(s.prompt.length).toBeLessThan(800); // Z-Image Turbo 제한 안
    // 근거는 한국어로 보여 준다
    expect(s.basedOn.join(" ")).toContain("정리 주제: 해외 진출 · 인재 채용 · 재구매율 성장");
    expect(s.basedOn.join(" ")).toContain("인터뷰 태그: 창업 · 로컬");
  });

  it("주제 키워드 → 상징 오브젝트 (해외 → 지구본, 사람 → 인형 말)", () => {
    expect(pickMotifs([{ text: "해외 진출과 일본 편집숍", weight: 3 }], 1)[0]!.key).toBe("global");
    expect(pickMotifs([{ text: "좋은 사람을 채용하는 일", weight: 3 }], 1)[0]!.key).toBe("people");
    const cover = suggestCoverPrompt({ topics: ["해외 진출"], tags: [] });
    expect(cover.prompt).toContain("globe");
    // 아무것도 찾지 못하면 인터뷰 자체(마이크·노트)
    expect(pickMotifs([{ text: "그냥 이야기", weight: 1 }])[0]).toBe(DEFAULT_MOTIF);
    expect(suggestCoverPrompt({}).prompt).toContain("microphone");
    // 영어 키워드는 단어 단위로만 (said 안의 ai 는 기술 주제가 아님)
    expect(pickMotifs([{ text: "she said hello", weight: 1 }])[0]).toBe(DEFAULT_MOTIF);
  });

  it("핵심 발언 카드 배경: 발언 주제의 오브젝트 + 위쪽 2/3 여백, 4:5 카드용", () => {
    const s = suggestQuoteCardPrompt({ quote: "해외 판매를 시작하는 것입니다. 일본과 대만의 소규모 편집숍과 이야기를 나누고 있습니다.", context: "3년 목표" }, ctx);
    expect(containsHangul(s.prompt)).toBe(false);
    expect(s.prompt).toContain("globe");
    expect(s.prompt).toContain("negative space");
    expect(s.prompt).toContain("upper two thirds");
    expect(s.prompt).toContain(BRAND_STYLE);
    expect(s.basedOn).toContain("선택한 핵심 발언과 맥락");
  });

  it("카드 배경은 발언 자체의 주제가 프로젝트 주제보다 먼저다 (회귀: '재구매율' 의 '구매' 가 '해외 판매' 를 덮지 않음)", () => {
    const projectCtx = { headline: "지역 공방의 판로를 연 플랫폼 창업기", topics: ["해외 진출", "인재 채용", "재구매율"] };
    const global = suggestQuoteCardPrompt({ quote: "해외 판매를 시작하는 것입니다.", context: "앞으로 3년의 목표" }, projectCtx);
    expect(global.motifs).toEqual(["global"]);
    expect(global.prompt).toContain("globe");
    // 발언에 키워드가 없으면 맥락 → 프로젝트 정보 순서로
    expect(suggestQuoteCardPrompt({ quote: "그때는 정말 몰랐죠.", context: "앞으로 3년의 목표" }, projectCtx).motifs).toEqual(["future"]);
    expect(suggestQuoteCardPrompt({ quote: "그때는 정말 몰랐죠.", context: "" }, projectCtx).motifs).toEqual(["people"]); // 주제: 인재 채용
    expect(suggestQuoteCardPrompt({ quote: "그때는 정말 몰랐죠.", context: "" }, {}).motifs).toEqual([DEFAULT_MOTIF.key]);
    // 여러 주제가 겹치면 사전 순서(더 구체적인 주제) — 사람·자금·어려움 중 사람
    expect(pickMotifTiered([[{ text: "자금보다 사람을 구하는 게 더 어려웠어요.", weight: 1 }]]).key).toBe("people");
  });

  it("모션: 느린 푸시인·미세한 움직임·끊김 없는 반복", () => {
    const s = suggestMotionPrompt();
    expect(s.prompt.toLowerCase()).toContain(MOTION_CORE);
    expect(s.prompt).toContain("No text");
    expect(containsHangul(s.prompt)).toBe(false);
  });
});
