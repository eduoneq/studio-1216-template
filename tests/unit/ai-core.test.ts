import { describe, expect, it } from "vitest";
import { buildTranscriptContext, formatCitationBlock, formatPromptLine, parseRefKey, resolveRefs } from "@/lib/ai/context";
import { combineSources, isDemoBasis, mapModelDraft, mergeSections, modelDraftSchema, normalizeSections, resetReview, uniformBasis, verifyQuote } from "@/lib/ai/drafts";
import { buildQaAnswer, keysToRawCitations, mapCitation, sameSources } from "@/lib/ai/qa";
import { DraftContentSchema, basedOnDemoSources, emptyDraftContent, emptyReview, isDemoSource, normalizeDraftContent, sameValue } from "@/lib/ai/shared";
import { demoProvider, demoRetrieve, particle } from "@/lib/ai/providers/demo";
import { loadProjectTranscripts } from "@/lib/transcripts/repo";
import type { DraftContent } from "@/lib/types";
import { SAMPLE_SEGMENTS, seedProject } from "./helpers";

const EXTRA = [
  ...SAMPLE_SEGMENTS,
  { startMs: 33000, endMs: 40500, speaker: "인터뷰어", text: "앞으로 3년 동안의 목표는 무엇인가요?" },
  { startMs: 40500, endMs: 49000, speaker: "김대표", text: "해외 판매를 시작하는 것입니다. 일본과 대만의 소규모 편집숍과 이미 이야기를 나누고 있습니다." },
];

function ctxFor(segments = EXTRA) {
  const { project, media } = seedProject({ segments });
  const loaded = loadProjectTranscripts(project.id);
  return { project, media, loaded, ctx: buildTranscriptContext(loaded) };
}

describe("전사 컨텍스트 (짧은 문장 ID)", () => {
  it("assigns M1-S1… keys, formats lines and records sources", () => {
    const { ctx, media, loaded } = ctxFor();
    expect(ctx.docs).toHaveLength(1);
    expect(ctx.docs[0]!.segments.map((s) => s.key).slice(0, 3)).toEqual(["M1-S1", "M1-S2", "M1-S3"]);
    expect(ctx.segmentCount).toBe(EXTRA.length);
    expect(formatPromptLine(ctx.byKey.get("M1-S2")!)).toBe(`[M1-S2 | 00:04 | 김대표] ${EXTRA[1]!.text}`);
    expect(formatCitationBlock(ctx.byKey.get("M1-S2")!)).toBe(`[00:04] 김대표: ${EXTRA[1]!.text}`);
    // 생성 시점의 데모 여부도 근거에 기록한다 (나중에 다시 전사해도 이 결과의 근거가 데모였는지 남도록)
    expect(ctx.sources).toEqual([{ mediaId: media.id, transcriptId: loaded[0]!.transcript.id, version: 1, isDemo: false }]);
  });

  it("parses model ids leniently (case, brackets, lists, ranges)", () => {
    expect(parseRefKey("M1-S12")).toEqual(["M1-S12"]);
    expect(parseRefKey("[m1-s3]")).toEqual(["M1-S3"]);
    expect(parseRefKey("M1 S4")).toEqual(["M1-S4"]);
    expect(parseRefKey("M1-S2, M1-S5")).toEqual(["M1-S2", "M1-S5"]);
    expect(parseRefKey("M1-S2~S4")).toEqual(["M1-S2", "M1-S3", "M1-S4"]);
    expect(parseRefKey("M1-S2–M1-S3")).toEqual(["M1-S2", "M1-S3"]);
    expect(parseRefKey("M1-S2-M2-S1")).toEqual(["M1-S2", "M2-S1"]);
    expect(parseRefKey("문장 없음")).toEqual([]);
  });

  it("maps ids back to SegmentRef and drops unknown ids", () => {
    const { ctx } = ctxFor();
    const seg = ctx.byKey.get("M1-S4")!;
    const refs = resolveRefs(ctx, ["M1-S4", "M9-S99", "M1-S4", "M1-S100"]);
    expect(refs).toEqual([{ mediaId: seg.mediaId, segmentId: seg.segmentId, startMs: 17500, endMs: 26000 }]);
  });
});

describe("근거 질의 인용 매핑 (S12-F05)", () => {
  it("maps a content_block_location range with an EXCLUSIVE end", () => {
    const { ctx, media } = ctxFor();
    const c = mapCitation(ctx, { docIndex: 0, start: 1, end: 3 })!;
    const segs = ctx.docs[0]!.segments;
    expect(c.mediaId).toBe(media.id);
    expect(c.segmentIds).toEqual([segs[1]!.segmentId, segs[2]!.segmentId]);
    expect(c.startMs).toBe(4200);
    expect(c.endMs).toBe(17500);
    expect(c.label).toBe("interview-1.m4a · 00:04–00:17");
    expect(c.citedText).toContain("대학 때부터");
    expect(c.citedText).not.toContain("[00:04]");
    // 블록 1개
    expect(mapCitation(ctx, { docIndex: 0, start: 4, end: 5 })!.segmentIds).toEqual([segs[4]!.segmentId]);
  });

  it("clamps out-of-range indices and rejects empty/unknown ranges", () => {
    const { ctx } = ctxFor();
    const last = ctx.docs[0]!.segments.length - 1;
    expect(mapCitation(ctx, { docIndex: 0, start: last, end: last + 10 })!.segmentIds).toHaveLength(1);
    expect(mapCitation(ctx, { docIndex: 0, start: 3, end: 3 })).toBeNull();
    expect(mapCitation(ctx, { docIndex: 5, start: 0, end: 1 })).toBeNull();
    expect(mapCitation(ctx, { docIndex: 0, start: 99, end: 100 })).toBeNull();
  });

  it("builds answer blocks: merges uncited text, dedupes citations in first-seen order", () => {
    const { ctx } = ctxFor();
    const built = buildQaAnswer(ctx, [
      { text: "  인터뷰이는 ", citations: [] },
      { text: "공방 판로 문제를 말했습니다", citations: [{ docIndex: 0, start: 1, end: 2 }] },
      { text: ". 또 ", citations: [] },
      { text: "사람을 구하기 어려웠다고 했습니다", citations: [{ docIndex: 0, start: 3, end: 4 }, { docIndex: 0, start: 1, end: 2 }, { docIndex: 3, start: 0, end: 1 }] },
      { text: ".  ", citations: [] },
    ]);
    expect(built.answer.blocks).toHaveLength(5);
    expect(built.answer.blocks[0]!.text).toBe("인터뷰이는 ");
    expect(built.answerText).toBe("인터뷰이는 공방 판로 문제를 말했습니다. 또 사람을 구하기 어려웠다고 했습니다.");
    expect(built.citations.map((c) => c.startMs)).toEqual([4200, 17500]);
    expect(built.answer.blocks[3]!.citations).toHaveLength(2);
    expect(built.droppedCitations).toBe(1);
  });

  it("converts model-chosen ids into merged ranges (OpenAI 호환)", () => {
    const { ctx } = ctxFor();
    expect(keysToRawCitations(ctx, ["M1-S3", "M1-S2", "M1-S5", "M7-S1"])).toEqual([
      { docIndex: 0, start: 1, end: 3 },
      { docIndex: 0, start: 4, end: 5 },
    ]);
  });

  it("compares sources by transcript id and version", () => {
    expect(sameSources([{ mediaId: "a", transcriptId: "t1", version: 2 }], [{ mediaId: "a", transcriptId: "t1", version: 2 }])).toBe(true);
    expect(sameSources([{ mediaId: "a", transcriptId: "t1", version: 2 }], [{ mediaId: "a", transcriptId: "t1", version: 3 }])).toBe(false);
    expect(sameSources([], [{ mediaId: "a", transcriptId: "t1", version: 1 }])).toBe(false);
  });
});

describe("초안 구조화 출력 → DraftContent (S12-F04)", () => {
  it("builds a schema with only the requested sections", () => {
    const full = modelDraftSchema(["summary", "keyQuotes", "questionnaire"]);
    expect(full.safeParse({ summary: { headline: "a", overview: "b", keyPoints: [], topics: [] }, keyQuotes: [], questionnaire: [] }).success).toBe(true);
    const onlyQ = modelDraftSchema(["questionnaire"]);
    expect(onlyQ.safeParse({ questionnaire: [{ question: "q", category: "verify", rationale: "r", refs: ["M1-S1"] }] }).success).toBe(true);
    expect(onlyQ.safeParse({ questionnaire: [{ question: "q", category: "wrong", rationale: "r", refs: [] }] }).success).toBe(false);
    expect(normalizeSections(["questionnaire", "summary", "x", "summary"])).toEqual(["summary", "questionnaire"]);
    expect(normalizeSections([])).toEqual(["summary", "keyQuotes", "questionnaire"]);
  });

  it("assigns ids, maps refs (dropping unknown), keeps quotes verbatim and takes the transcript speaker", () => {
    const { ctx } = ctxFor();
    const s4 = ctx.byKey.get("M1-S4")!;
    const mapped = mapModelDraft(
      ctx,
      {
        summary: { headline: " 지역 공방의  판로를 연 창업기 ", overview: "개요", keyPoints: [{ text: "핵심", refs: ["M1-S2", "M9-S1"] }, { text: "  ", refs: [] }], topics: ["공방", "공방", " 판로 "] },
        keyQuotes: [
          // 그대로 인용(부분)
          { quote: "자금보다 사람을 구하는 게 더 어려웠어요.", speaker: "", context: "c1", refs: ["M1-S4"] },
          // 근거 ID 가 틀렸지만 원문이 다른 문장에 있음 → 근거 바로잡기
          { quote: "지금은 입점 공방이 120곳이고", speaker: "대표", context: "c2", refs: ["M1-S1"] },
          // 원문에 없는 문장 → 근거 문장 원문으로 교체
          { quote: "사람이 제일 중요했습니다", speaker: "김대표", context: "c3", refs: ["M1-S4"] },
          // 원문에도 없고 근거도 없음 → 버림
          { quote: "지어낸 발언", speaker: "", context: "c4", refs: [] },
        ],
        questionnaire: [{ question: "질문", category: "deepen", rationale: "의도", refs: ["M1-S2~S3"] }],
      },
      ["summary", "keyQuotes", "questionnaire"],
    );
    const c = mapped.content;
    expect(c.summary!.headline).toBe("지역 공방의 판로를 연 창업기");
    expect(c.summary!.keyPoints).toHaveLength(1);
    expect(c.summary!.keyPoints[0]!.id).toMatch(/^kp_/);
    expect(c.summary!.keyPoints[0]!.refs.map((r) => r.startMs)).toEqual([4200]);
    expect(c.summary!.topics).toEqual(["공방", "판로"]);
    expect(c.keyQuotes).toHaveLength(3);
    expect(c.keyQuotes![0]).toMatchObject({ quote: "자금보다 사람을 구하는 게 더 어려웠어요.", speaker: "김대표", refs: [{ segmentId: s4.segmentId }] });
    expect(c.keyQuotes![1]!.refs[0]!.startMs).toBe(26000);
    expect(c.keyQuotes![1]!.speaker).toBe("김대표");
    expect(c.keyQuotes![2]!.quote).toBe(s4.text);
    expect(c.questionnaire![0]!.refs).toHaveLength(2);
    expect(mapped.stats).toMatchObject({ replacedQuotes: 1, droppedQuotes: 1 });
    expect(mapped.stats.droppedRefs).toBeGreaterThanOrEqual(1);
    // 결과는 저장 스키마도 통과한다
    expect(DraftContentSchema.safeParse({ ...emptyDraftContent(), ...c }).success).toBe(true);
  });

  it("verifies quotes ignoring spaces and punctuation", () => {
    const { ctx } = ctxFor();
    const s2 = ctx.byKey.get("M1-S2")!;
    expect(verifyQuote(ctx, "“대학 때부터 지역 공방들이 온라인 판로가 없어”", [s2]).status).toBe("verbatim");
    expect(verifyQuote(ctx, "대학때부터지역공방들이", []).status).toBe("verbatim");
  });

  it("merges only regenerated sections and resets their review", () => {
    const current: DraftContent = {
      summary: { headline: "수정한 요약", overview: "o", keyPoints: [], topics: [] },
      keyQuotes: [{ id: "kq_1", quote: "q", speaker: null, context: "", refs: [] }],
      questionnaire: [{ id: "qn_1", question: "old", category: "deepen", rationale: "", refs: [] }],
    };
    const next = mergeSections(current, { questionnaire: [{ id: "qn_2", question: "new", category: "new", rationale: "", refs: [] }] }, ["questionnaire"]);
    expect(next.summary!.headline).toBe("수정한 요약");
    expect(next.keyQuotes[0]!.id).toBe("kq_1");
    expect(next.questionnaire[0]!.question).toBe("new");
    const review = resetReview({ ...emptyReview(), summary: { reviewed: true, reviewedAt: 1 }, questionnaire: { reviewed: true, reviewedAt: 2 } }, ["questionnaire"]);
    expect(review.summary.reviewed).toBe(true);
    expect(review.questionnaire).toEqual({ reviewed: false, reviewedAt: null });
  });

  it("combines per-section sources keeping the oldest version per transcript", () => {
    const old = { sources: [{ mediaId: "m", transcriptId: "t", version: 1 }], isDemo: true, provider: "demo", model: null };
    const fresh = { sources: [{ mediaId: "m", transcriptId: "t", version: 3 }, { mediaId: "m2", transcriptId: "t2", version: 1 }], isDemo: false, provider: "anthropic", model: "claude-opus-5-5" };
    const map = { ...uniformBasis(fresh), summary: old };
    expect(combineSources(map)).toEqual([
      { mediaId: "m", transcriptId: "t", version: 1 },
      { mediaId: "m2", transcriptId: "t2", version: 1 },
    ]);
    expect(combineSources(uniformBasis(fresh))).toEqual(fresh.sources);
    const content = { ...emptyDraftContent(), summary: { headline: "h", overview: "", keyPoints: [], topics: [] } };
    expect(isDemoBasis(map, content)).toBe(true);
    expect(isDemoBasis(map, emptyDraftContent())).toBe(false);
  });

  it("keeps the recorded demo-ness of each source (any demo section with content → demo, legacy → unknown)", () => {
    const basis = (version: number, isDemo?: boolean) => ({
      sources: [{ mediaId: "m", transcriptId: "t", version, ...(isDemo === undefined ? {} : { isDemo }) }],
      isDemo: false,
      provider: "anthropic",
      model: "claude-opus-5-5",
    });
    const withSummary = { ...emptyDraftContent(), summary: { headline: "h", overview: "", keyPoints: [], topics: [] } };
    // 요약은 데모 전사 v1 로, 나머지는 실제 전사 v2 로 만들었다 → 근거는 v1(가장 오래된 버전)이고 데모
    const mixed = { ...uniformBasis(basis(2, false)), summary: basis(1, true) };
    expect(combineSources(mixed, withSummary)).toEqual([{ mediaId: "m", transcriptId: "t", version: 1, isDemo: true }]);
    // 데모 근거의 섹션이 비어 있으면 데모가 아니다
    expect(combineSources(mixed, emptyDraftContent())).toEqual([{ mediaId: "m", transcriptId: "t", version: 1, isDemo: false }]);
    // 모두 실제 전사 → isDemo false
    expect(combineSources(uniformBasis(basis(2, false)), withSummary)).toEqual([{ mediaId: "m", transcriptId: "t", version: 2, isDemo: false }]);
    // 기록이 없는 예전 근거가 섞이면 모름(현재 전사본으로 판단하도록 isDemo 를 남기지 않는다)
    const legacy = { ...uniformBasis(basis(2, false)), summary: basis(1) };
    expect(combineSources(legacy, withSummary)).toEqual([{ mediaId: "m", transcriptId: "t", version: 1 }]);
  });

  it("decides demo basis from the recorded flag and falls back to the current transcript only for legacy sources", () => {
    const current = (ids: string[]) => (id: string) => ids.includes(id);
    expect(isDemoSource({ transcriptId: "t", isDemo: true }, current([]))).toBe(true);
    expect(isDemoSource({ transcriptId: "t", isDemo: false }, current(["t"]))).toBe(false);
    expect(isDemoSource({ transcriptId: "t" }, current(["t"]))).toBe(true);
    expect(isDemoSource({ transcriptId: "t" }, current([]))).toBe(false);
    expect(basedOnDemoSources([{ transcriptId: "a", isDemo: false }, { transcriptId: "b" }], current(["b"]))).toBe(true);
    expect(basedOnDemoSources([], current(["b"]))).toBe(false);
  });

  it("normalizes saved content (trim, drop empty, dedupe ids)", () => {
    const out = normalizeDraftContent({
      summary: { headline: "  한 줄 ", overview: " 개요 ", keyPoints: [{ id: "kp_a", text: " a " }, { id: "kp_a", text: "b" }, { id: "kp_c", text: "  " }].map((k) => ({ ...k, refs: [] })), topics: ["x", " x ", ""] },
      keyQuotes: [{ id: "kq_a", quote: "  ", speaker: " ", context: "", refs: [] }],
      questionnaire: [{ id: "qn_a", question: " 질문 ", category: "clarify", rationale: " ", refs: [] }],
    });
    expect(out.summary!.headline).toBe("한 줄");
    expect(out.summary!.keyPoints.map((k) => k.text)).toEqual(["a", "b"]);
    expect(new Set(out.summary!.keyPoints.map((k) => k.id)).size).toBe(2);
    expect(out.summary!.topics).toEqual(["x"]);
    expect(out.keyQuotes).toEqual([]);
    expect(out.questionnaire[0]).toMatchObject({ question: "질문", rationale: "" });
    expect(normalizeDraftContent({ summary: { headline: " ", overview: "", keyPoints: [], topics: [] }, keyQuotes: [], questionnaire: [] }).summary).toBeNull();
    expect(sameValue({ a: 1, b: [1, { c: 2 }] }, { b: [1, { c: 2 }], a: 1 })).toBe(true);
  });
});

describe("데모 제공자 (규칙 기반, 외부 호출 없음)", () => {
  it("produces deterministic, clearly-labelled drafts with verbatim quotes", async () => {
    const { ctx, project } = ctxFor();
    const p = demoProvider();
    expect(p.isDemo).toBe(true);
    const signal = new AbortController().signal;
    const sections = ["summary", "keyQuotes", "questionnaire"] as const;
    const a = await p.generateDrafts({ project, ctx, sections: [...sections], signal });
    const b = await p.generateDrafts({ project, ctx, sections: [...sections], signal });
    expect(a.output).toEqual(b.output);
    expect(a.output.summary!.headline).toContain("데모");
    expect(a.output.summary!.overview).toContain("데모 결과예요. 실제 AI 정리가 아니라");
    const mapped = mapModelDraft(ctx, a.output, [...sections]);
    expect(mapped.stats).toMatchObject({ droppedRefs: 0, replacedQuotes: 0, droppedQuotes: 0 });
    for (const q of mapped.content.keyQuotes!) {
      expect(EXTRA.some((s) => s.text === q.quote)).toBe(true);
      expect(q.refs.length).toBe(1);
    }
    // 숫자가 든 발언("120곳") 은 핵심 발언·사실 확인 질문으로
    expect(mapped.content.keyQuotes!.some((q) => q.quote.includes("120곳"))).toBe(true);
    expect(mapped.content.questionnaire!.some((q) => q.category === "verify" && q.question.includes("‘120곳’은"))).toBe(true);
    expect(mapped.content.summary!.keyPoints.length).toBeGreaterThan(0);
    expect(mapped.content.summary!.topics.length).toBeGreaterThan(0);
  });

  it("retrieves the answer after a matching interviewer question and cites it", async () => {
    const { ctx, project } = ctxFor();
    const hits = demoRetrieve(ctx, "앞으로의 계획과 목표는 무엇인가요?", "plans");
    expect(hits.map((h) => h.key)).toContain("M1-S7");
    const res = await demoProvider().answerQuestion({ question: "앞으로의 계획과 목표는 무엇인가요?", presetKey: "plans", project, ctx, signal: new AbortController().signal });
    const built = buildQaAnswer(ctx, res.blocks);
    expect(built.answerText.startsWith("데모:")).toBe(true);
    expect(built.citations.some((c) => c.segmentIds[0] === ctx.byKey.get("M1-S7")!.segmentId)).toBe(true);
  });

  it("returns an honest no-hit answer without citations", async () => {
    const { ctx, project } = ctxFor();
    const res = await demoProvider().answerQuestion({ question: "양자역학", presetKey: null, project, ctx, signal: new AbortController().signal });
    const built = buildQaAnswer(ctx, res.blocks);
    expect(built.citations).toEqual([]);
    expect(built.answerText).toContain("찾지 못했어요");
  });

  it("picks Korean particles by final consonant", () => {
    expect(particle("120곳", "은", "는")).toBe("은");
    expect(particle("40퍼센트", "은", "는")).toBe("는");
    expect(particle("40%", "은", "는")).toBe("은(는)");
  });
});
