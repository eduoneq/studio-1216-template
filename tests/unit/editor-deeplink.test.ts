import { describe, expect, it } from "vitest";
import { MAX_HIGHLIGHT_ROWS, resolveDeepLink, type DeepLinkSegment } from "@/components/editor/deep-link";

/**
 * 전사 편집기 딥링크(?seg=&segEnd=&t=) → 강조할 문장 범위 (S12-F03 · F05 출처 구간 이동)
 */
const SEGS: DeepLinkSegment[] = Array.from({ length: 6 }, (_, i) => ({ id: `sg_${i}`, key: `k${i}`, startMs: i * 4000, endMs: i * 4000 + 4000 }));
const keys = (t: ReturnType<typeof resolveDeepLink>) => [...(t?.keys ?? [])];

describe("딥링크 강조 범위", () => {
  it("highlights a single sentence for a single-sentence citation", () => {
    const t = resolveDeepLink(SEGS, "sg_2", null, 8000)!;
    expect(t).toMatchObject({ key: "k2", ms: 8000, fallback: false });
    expect(keys(t)).toEqual(["k2"]);
  });

  it("highlights every sentence of a multi-sentence citation (seg → segEnd)", () => {
    const t = resolveDeepLink(SEGS, "sg_1", "sg_3", 4000)!;
    expect(t).toMatchObject({ key: "k1", ms: 4000, fallback: false });
    expect(keys(t)).toEqual(["k1", "k2", "k3"]);
  });

  it("falls back to the first sentence when the end sentence was merged or deleted, and ignores a reversed range", () => {
    expect(keys(resolveDeepLink(SEGS, "sg_1", "sg_gone", 4000))).toEqual(["k1"]);
    expect(keys(resolveDeepLink(SEGS, "sg_3", "sg_1", 12000))).toEqual(["k3"]);
  });

  it("uses the time when the first sentence is gone (fallback notice) and still extends to segEnd", () => {
    const t = resolveDeepLink(SEGS, "sg_gone", "sg_4", 9000)!;
    expect(t).toMatchObject({ key: "k2", ms: 9000, fallback: true });
    expect(keys(t)).toEqual(["k2", "k3", "k4"]);
    expect(resolveDeepLink(SEGS, "sg_gone", null, null)).toMatchObject({ key: null, fallback: true });
    expect(keys(resolveDeepLink(SEGS, "sg_gone", null, null))).toEqual([]);
  });

  it("time-only links pick the sentence at that time without a fallback notice", () => {
    const t = resolveDeepLink(SEGS, null, null, 17000)!;
    expect(t).toMatchObject({ key: "k4", ms: 17000, fallback: false });
    expect(resolveDeepLink(SEGS, null, null, null)).toBeNull();
  });

  it("caps very long ranges", () => {
    const many: DeepLinkSegment[] = Array.from({ length: 200 }, (_, i) => ({ id: `s${i}`, key: `k${i}`, startMs: i * 100, endMs: i * 100 + 100 }));
    expect(resolveDeepLink(many, "s0", "s199", 0)!.keys.size).toBe(MAX_HIGHLIGHT_ROWS);
  });
});
