import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { QuoteCard } from "@/components/visuals/quote-card";
import { ShortformCover } from "@/components/visuals/shortform-cover";

/**
 * 데모 도장 — 데모 데이터(데모 정리·데모 후보)로 만든 숏폼 표지·세로 카드는 미리보기와 저장한 PNG 모두에 '데모'가 남는다.
 * PNG 는 이 노드를 그대로 그리므로(html-to-image) 노드에 도장이 있으면 PNG 에도 있다.
 */

const cover = (demo: boolean, backgroundUrl: string | null = "/brand/channels/booktalk-lg.webp") =>
  renderToStaticMarkup(createElement(ShortformCover, { title: "책 한 권이 바꾼 가게", channelName: "북톡", backgroundUrl, demo }));

describe("숏폼 표지", () => {
  it("데모면 도장과 설명이 들어가고 data-demo 가 붙는다", () => {
    const html = cover(true);
    expect(html).toContain('data-testid="quote-card-demo-stamp"');
    expect(html).toContain("데모 데이터로 만든 표지");
    expect(html).toMatch(/data-testid="shortform-cover-preview"[^>]*data-demo="true"|data-demo="true"[^>]*data-testid="shortform-cover-preview"/);
  });

  it("데모가 아니면 도장이 없다", () => {
    const html = cover(false);
    expect(html).not.toContain("quote-card-demo-stamp");
    expect(html).not.toContain("데모 데이터로 만든");
  });

  it("제목·채널 이름은 글자로, 사진 위 글자 아래에는 한 색 반투명 면(그라데이션 없음)", () => {
    const html = cover(false);
    expect(html).toContain("책 한 권이 바꾼 가게");
    expect(html).toContain("북톡");
    expect(html).not.toMatch(/gradient|backdrop-filter|blur\(/);
    expect(html).toMatch(/rgba\(255,\s*255,\s*255,\s*0?\.\d+\)/);
    const white = cover(false, null);
    expect(white).toMatch(/data-background="white"/);
  });
});

describe("세로 카드 (9:16)", () => {
  it("story 형식은 9:16, 데모 도장 유지", () => {
    const html = renderToStaticMarkup(createElement(QuoteCard, { quote: "자금보다 사람을 구하는 게 더 어려웠어요.", speaker: "김대표", projectTitle: "인터뷰", backgroundUrl: null, demo: true, format: "story" }));
    expect(html).toContain('data-format="story"');
    expect(html).toContain("aspect-[9/16]");
    expect(html).toContain('data-testid="quote-card-demo-stamp"');
  });
});
