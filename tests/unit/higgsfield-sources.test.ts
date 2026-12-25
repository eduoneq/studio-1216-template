import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createChannel, getChannelBySlug, updateChannel } from "@/lib/channels/repo";
import { getDb, getSqlite } from "@/lib/db/client";
import { aiDrafts, guests, preInterviewNotes, scripts } from "@/lib/db/schema";
import { defaultVisualChannel, findVisualChannel, listVisualChannels } from "@/lib/higgsfield/channels";
import { createVisual, getVisualSourcesResponse, suggestVisual } from "@/lib/higgsfield/service";
import { findVisualSource, listVisualSources, normalizeSource, SCRIPT_ARTICLE_ID, scriptQuoteId, visualSourceAdapters } from "@/lib/higgsfield/sources";
import { approvalLabel, sourceGroupLabel, SOURCE_LABEL } from "@/lib/higgsfield/source-labels";
import { claimNextJob, completeJob } from "@/lib/jobs/queue";
import { editAiHandler } from "@/lib/media/edit/ai-job";
import { setEditApproval } from "@/lib/media/edit/repo";
import { getEditState, startEditAi } from "@/lib/media/edit/service";
import { saveScriptEdits } from "@/lib/script/repo";
import { resetConfigForTests } from "@/lib/server/config";
import { newId } from "@/lib/server/ids";
import type { DraftContent, PreInterviewNoteContent } from "@/lib/types";
import { seedProject } from "./helpers";

/**
 * 비주얼 출처 — 검수 승인 핵심 발언 · 사전 인터뷰 노트 · 원고 · 촬영본 편집 숏폼 후보를 실제 표에 넣어 어댑터로 읽고, 승인한 것이 먼저 오는지 본다.
 * 채널은 channels 표가 정본(이름 바꾸기·새 채널·출연자 채널).
 */

// createVisual 은 생성을 작업 큐에 넣기만 한다 — 키는 '연결됨'으로 보이게만 두고, Higgsfield 를 부르지 않는다
const HF_ENV = { HIGGSFIELD_API_KEY_ID: "test-key-id", HIGGSFIELD_API_KEY_SECRET: "test-key-secret", HIGGSFIELD_BASE_URL: "http://127.0.0.1:9/higgsfield" };
beforeAll(() => {
  Object.assign(process.env, HF_ENV);
  resetConfigForTests();
});
afterAll(() => {
  for (const k of Object.keys(HF_ENV)) delete process.env[k];
  resetConfigForTests();
});

afterEach(() => {
  vi.restoreAllMocks();
});

function seedDraft(projectId: string, opts: { isDemo?: boolean; approvedAt?: number | null } = {}) {
  const content: DraftContent = {
    summary: { headline: "h", overview: "o", keyPoints: [], topics: [] },
    keyQuotes: [
      { id: "kq_1", quote: "자금보다 사람을 구하는 게 더 어려웠어요.", speaker: "김대표", context: "초기 어려움", refs: [] },
      { id: "kq_2", quote: "  ", speaker: null, context: "", refs: [] },
    ],
    questionnaire: [],
  };
  const now = Date.now();
  const approved = opts.approvedAt ?? null;
  getDb()
    .insert(aiDrafts)
    .values({
      id: newId("df"),
      projectId,
      status: "ready",
      content,
      generatedContent: content,
      review: { summary: { reviewed: false, reviewedAt: null }, keyQuotes: { reviewed: approved !== null, reviewedAt: approved }, questionnaire: { reviewed: false, reviewedAt: null } },
      sources: [],
      provider: "seed",
      model: null,
      isDemo: opts.isDemo ?? false,
      version: 1,
      generatedAt: now,
      createdAt: now,
      updatedAt: now,
    })
    .run();
}

/** 사전 인터뷰 노트 (승인 시각이 있으면 승인한 노트) */
function seedNote(projectId: string, opts: { approvedAt: number | null; isDemo?: boolean }) {
  const content: PreInterviewNoteContent = {
    summary: "요약",
    quotes: [
      { id: "nq_1", text: "처음엔 혼자 포장했어요.", use: "오프닝 훅으로 쓰기 좋은 장면", itemKey: null },
      { id: "nq_2", text: "가족이 버티게 해 줬어요.", use: "마무리", itemKey: null },
    ],
    questions: [],
  };
  const now = Date.now();
  getDb()
    .insert(preInterviewNotes)
    .values({ id: newId("pn"), projectId, status: "ready", content, generatedContent: content, isDemo: opts.isDemo ?? false, approvedAt: opts.approvedAt, version: 1, generatedAt: now, createdAt: now, updatedAt: now })
    .run();
}

const ARTICLE = [
  "“사람을 구하는 일이 제일 어려웠어요”",
  "동네 공방 120곳과 판로를 연 김대표 이야기",
  "",
  "[도입]",
  "김대표는 \"처음엔 혼자 포장했어요\"라고 말했다. 그리고 웃었다.",
].join("\n");

function seedScript(projectId: string, opts: { isDemo?: boolean } = {}) {
  const now = Date.now();
  getDb()
    .insert(scripts)
    .values({ id: newId("sc"), projectId, status: "ready", shootingScript: "촬영 대본\n\n[도입]\n인사", article: ARTICLE, isDemo: opts.isDemo ?? false, version: 1, approvedAt: null, generatedAt: now, createdAt: now, updatedAt: now })
    .run();
}

describe("listVisualSources — 정리 핵심 발언", () => {
  it("정리·노트·원고가 없으면 빈 목록", () => {
    const { project } = seedProject();
    expect(listVisualSources(project.id)).toEqual([]);
  });

  it("승인 전: 정리 핵심 발언을 그대로 (빈 발언 제외, 승인 전, 데모 정리면 isDemo, 출처 이름)", () => {
    const { project } = seedProject();
    seedDraft(project.id, { isDemo: true });
    const list = listVisualSources(project.id);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      kind: "quote",
      id: "kq_1",
      text: "자금보다 사람을 구하는 게 더 어려웠어요.",
      speaker: "김대표",
      reason: "초기 어려움",
      approved: false,
      approvedAt: null,
      sourceLabel: "정리 핵심 발언",
      isDemo: true,
    });
  });

  it("검수에서 승인했으면 승인 목록(listApprovedQuotesForVisuals)과 승인 시각", () => {
    const { project } = seedProject();
    const at = Date.UTC(2026, 11, 23, 9, 0, 0);
    seedDraft(project.id, { approvedAt: at });
    const spy = vi.spyOn(visualSourceAdapters, "loadApprovedQuotes");
    const list = listVisualSources(project.id);
    expect(spy).toHaveBeenCalledWith(project.id);
    expect(list.find((s) => s.id === "kq_1")).toMatchObject({ kind: "quote", approved: true, approvedAt: at, isDemo: false });
  });
});

describe("listVisualSources — 사전 인터뷰 노트 · 원고 (실제 표)", () => {
  it("노트는 승인한 노트만 (listPreInterviewQuotesForVisuals), 승인 시각·쓰임새·데모를 싣는다", () => {
    const { project } = seedProject();
    seedNote(project.id, { approvedAt: null });
    expect(listVisualSources(project.id).filter((s) => s.kind === "pre_quote")).toEqual([]);

    const other = seedProject().project;
    const at = Date.UTC(2026, 11, 23, 10, 0, 0);
    seedNote(other.id, { approvedAt: at, isDemo: true });
    const pre = listVisualSources(other.id).filter((s) => s.kind === "pre_quote");
    expect(pre.map((s) => s.id)).toEqual(["nq_1", "nq_2"]);
    expect(pre[0]).toMatchObject({ text: "처음엔 혼자 포장했어요.", reason: "오프닝 훅으로 쓰기 좋은 장면", approved: true, approvedAt: at, sourceLabel: "사전 인터뷰 노트", isDemo: true });
  });

  it("원고: 기사 제목·부제(article)와 원문 대조를 통과한 직접 인용(script_quote). 승인 전에도 보이고, 승인하면 승인 시각", () => {
    const { project } = seedProject();
    seedScript(project.id, { isDemo: true });
    const before = listVisualSources(project.id);
    const article = before.find((s) => s.kind === "article");
    expect(article).toMatchObject({
      id: SCRIPT_ARTICLE_ID,
      title: "사람을 구하는 일이 제일 어려웠어요",
      subtitle: "동네 공방 120곳과 판로를 연 김대표 이야기",
      approved: false,
      approvedAt: null,
      sourceLabel: "원고 기사 초안",
      isDemo: true,
    });
    const quotes = before.filter((s) => s.kind === "script_quote");
    expect(quotes.map((s) => s.text)).toEqual(["사람을 구하는 일이 제일 어려웠어요", "처음엔 혼자 포장했어요"]);
    expect(quotes[1]).toMatchObject({ id: scriptQuoteId("처음엔 혼자 포장했어요"), approved: false, sourceLabel: "원고 기사 초안 인용", isDemo: true });
    // 같은 문구면 같은 id (원고를 고쳐도 카드 배경·생성 기록이 이어진다)
    expect(scriptQuoteId("처음엔  혼자 포장했어요 ")).toBe(scriptQuoteId("처음엔 혼자 포장했어요"));

    saveScriptEdits(project.id, { baseVersion: 1, approved: true });
    const after = listVisualSources(project.id);
    const approvedArticle = after.find((s) => s.kind === "article")!;
    expect(approvedArticle.approved).toBe(true);
    expect(approvedArticle.approvedAt).toEqual(expect.any(Number));
    expect(after.filter((s) => s.kind === "script_quote").every((s) => s.approved)).toBe(true);
    expect(findVisualSource(project.id, "article", SCRIPT_ARTICLE_ID)?.title).toBe("사람을 구하는 일이 제일 어려웠어요");
  });

  it("세 출처를 모두 고를 수 있고, 승인한 것이 먼저 (같은 승인 상태 안에서는 정리 → 노트 → 원고 인용 → 숏폼 → 기사)", () => {
    const { project } = seedProject();
    seedDraft(project.id); // 정리 핵심 발언 — 검토 전
    seedNote(project.id, { approvedAt: Date.UTC(2026, 11, 23, 10, 0, 0) }); // 노트 — 승인
    seedScript(project.id); // 원고 — 승인 전
    const kinds = () => listVisualSources(project.id).map((s) => `${s.kind}:${s.approved ? "승인" : "전"}`);
    expect(kinds()).toEqual(["pre_quote:승인", "pre_quote:승인", "quote:전", "script_quote:전", "script_quote:전", "article:전"]);

    saveScriptEdits(project.id, { baseVersion: 1, approved: true });
    expect(kinds()).toEqual(["pre_quote:승인", "pre_quote:승인", "script_quote:승인", "script_quote:승인", "article:승인", "quote:전"]);

    // 화면 응답에도 그대로 (출처 이름 포함)
    const res = getVisualSourcesResponse(project.id);
    expect(res.sources.map((s) => s.sourceLabel)).toEqual(["사전 인터뷰 노트", "사전 인터뷰 노트", "원고 기사 초안 인용", "원고 기사 초안 인용", "원고 기사 초안", "정리 핵심 발언"]);
  });

  it("원고 인용·노트 발언으로 카드를 만들고, 원고 제목으로 기사 대표 이미지를 만든다", () => {
    resetConfigForTests();
    const { project } = seedProject();
    seedNote(project.id, { approvedAt: Date.now() });
    seedScript(project.id);
    const sq = scriptQuoteId("처음엔 혼자 포장했어요");
    const card = createVisual(project.id, { kind: "quote_card", prompt: "Calm studio still life, no text.", sourceKind: "script_quote", sourceId: sq });
    expect(card.sourceKind).toBe("script_quote");
    expect(card.params).toMatchObject({ quote: { text: "처음엔 혼자 포장했어요", isDemo: false } });
    const pre = createVisual(project.id, { kind: "quote_card_story", prompt: "Calm studio still life, no text.", sourceKind: "pre_quote", sourceId: "nq_2" });
    expect(pre.params).toMatchObject({ quote: { text: "가족이 버티게 해 줬어요.", context: "마무리" } });
    const hero = createVisual(project.id, { kind: "article_hero", prompt: "Calm studio still life, no text.", aspectRatio: "16:9", sourceKind: "article", sourceId: SCRIPT_ARTICLE_ID });
    expect(hero.params).toMatchObject({ origin: { kind: "article", id: SCRIPT_ARTICLE_ID, title: "사람을 구하는 일이 제일 어려웠어요", subtitle: "동네 공방 120곳과 판로를 연 김대표 이야기" } });
  });
});

const EDIT_SEGMENTS = [
  { startMs: 0, endMs: 3_000, speaker: "진행자", text: "마이크 잘 들리세요?" },
  { startMs: 3_000, endMs: 4_000, speaker: "김대표", text: "음..." },
  { startMs: 4_000, endMs: 12_000, speaker: "김대표", text: "가게를 연 지 3년이 됐고 처음에는 손님이 하루 10명이었어요." },
  { startMs: 12_000, endMs: 14_000, speaker: "김대표", text: "죄송합니다, 다시 할게요" },
  { startMs: 14_000, endMs: 24_000, speaker: "김대표", text: "가장 중요한 비결은 단골 손님 이야기를 듣는 거였어요." },
  { startMs: 24_000, endMs: 34_000, speaker: "김대표", text: "지금은 하루 120명이 찾아오고 재방문이 절반이 넘어요." },
  { startMs: 34_000, endMs: 44_000, speaker: "진행자", text: "앞으로 계획도 궁금해요." },
];

/** 촬영본 편집 AI 작업 하나를 실제 처리기로 돌린다 (키 없음 → 데모 규칙) */
async function runEditJob() {
  const job = claimNextJob("edit_ai");
  if (!job) throw new Error("no queued edit_ai job");
  const result = await editAiHandler.run({ job, signal: new AbortController().signal, progress: () => {}, setExternalId: () => {} });
  completeJob(job.id, result ?? undefined);
}

describe("listVisualSources — 촬영본 편집 숏폼 후보 (실제 표, listEditForVisuals)", () => {
  it("후보 id 는 '<녹음 id>:<후보 id>', 데모 규칙 후보는 데모, 승인하면 승인 시각과 함께 앞으로 오고 숏폼 표지 출처로 쓴다", async () => {
    const llm = process.env.LLM_PROVIDER;
    delete process.env.LLM_PROVIDER;
    resetConfigForTests();
    getSqlite().prepare("UPDATE jobs SET status = 'canceled' WHERE status IN ('queued', 'processing')").run();
    try {
      const { project, media } = seedProject({ segments: EDIT_SEGMENTS, durationMs: 44_000 });
      resetConfigForTests();
      seedDraft(project.id); // 정리 핵심 발언 — 검토 전
      startEditAi(media.id, "highlights");
      await runEditJob();

      const before = listVisualSources(project.id);
      const shortform = before.filter((s) => s.kind === "shortform");
      expect(shortform.length).toBeGreaterThan(0);
      expect(shortform[0]).toMatchObject({ id: `${media.id}:h1`, approved: false, approvedAt: null, sourceLabel: "촬영본 편집 숏폼 후보", isDemo: true, timeRange: { mediaId: media.id } });
      expect(before.map((s) => s.kind)[0]).toBe("quote"); // 둘 다 승인 전이면 정리 → 숏폼 후보

      const edit = getEditState(media.id).edit;
      setEditApproval(media.id, { key: "highlights", approved: true, version: edit.version });
      const after = listVisualSources(project.id);
      expect(after[0]).toMatchObject({ kind: "shortform", approved: true, approvedAt: expect.any(Number) });
      expect(after.at(-1)!.kind).toBe("quote");

      const first = after[0]!;
      const v = createVisual(project.id, { kind: "shortform_cover", prompt: "Calm still life, no text.", sourceKind: "shortform", sourceId: first.id });
      expect(v.sourceId).toBe(`${media.id}:h1`);
      expect(v.params).toMatchObject({ origin: { kind: "shortform", id: first.id, title: first.title, timeRange: { startMs: first.timeRange!.startMs, endMs: first.timeRange!.endMs, mediaId: media.id }, isDemo: true } });
    } finally {
      if (llm === undefined) delete process.env.LLM_PROVIDER;
      else process.env.LLM_PROVIDER = llm;
      resetConfigForTests();
    }
  });
});

describe("listVisualSources — 어댑터", () => {
  it("어댑터 값은 다듬는다 (공백·빈 문구·길이·구간), 승인 표시가 없는 후보는 승인 전", () => {
    const { project } = seedProject();
    seedDraft(project.id);
    vi.spyOn(visualSourceAdapters, "loadPreInterviewNote").mockReturnValue({
      quotes: [
        { id: "pq_1", text: "  처음엔   혼자 포장했어요. ", speaker: "김대표", use: "오프닝 훅" },
        { id: "pq_2", text: "", use: "빈 문구는 빠진다", speaker: null },
      ],
      approvedAt: null,
      isDemo: false,
    });
    vi.spyOn(visualSourceAdapters, "loadShortformCandidates").mockReturnValue([
      { id: "sc_1", title: "사람을 구하는 일", startMs: 17_500, endMs: 26_000, mediaId: "md_1", reason: "결정적 장면", isDemo: true },
      { id: "sc_2", title: "구간이 거꾸로", startMs: 9_000, endMs: 3_000 },
    ]);
    vi.spyOn(visualSourceAdapters, "loadScript").mockReturnValue({ articleTitle: "판로를 연 사람들", articleSubtitle: "x".repeat(900), quotes: [], approved: false, approvedAt: null, isDemo: false });
    const list = listVisualSources(project.id);
    expect(list.map((s) => `${s.kind}:${s.id}`)).toEqual(["pre_quote:pq_1", "quote:kq_1", "shortform:sc_1", "shortform:sc_2", `article:${SCRIPT_ARTICLE_ID}`]);
    expect(list[0]).toMatchObject({ text: "처음엔 혼자 포장했어요.", reason: "오프닝 훅", approved: true, isDemo: false });
    expect(list[2]).toMatchObject({ title: "사람을 구하는 일", timeRange: { startMs: 17_500, endMs: 26_000, mediaId: "md_1" }, approved: false, sourceLabel: "촬영본 편집 숏폼 후보", isDemo: true });
    expect(list[3]!.timeRange).toBeNull();
    expect(list[4]!.subtitle).toHaveLength(600);
    expect(findVisualSource(project.id, "shortform", "sc_1")?.title).toBe("사람을 구하는 일");
    expect(findVisualSource(project.id, "article", "nope")).toBeNull();
  });

  it("어댑터 하나가 실패해도 나머지 출처는 보인다", () => {
    const { project } = seedProject();
    seedDraft(project.id);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(visualSourceAdapters, "loadShortformCandidates").mockImplementation(() => {
      throw new Error("not ready");
    });
    vi.spyOn(visualSourceAdapters, "loadApprovedQuotes").mockImplementation(() => {
      throw new Error("review broken");
    });
    vi.spyOn(visualSourceAdapters, "loadScript").mockImplementation(() => {
      throw new Error("script broken");
    });
    vi.spyOn(visualSourceAdapters, "loadPreInterviewNote").mockImplementation(() => {
      throw new Error("note broken");
    });
    const list = listVisualSources(project.id);
    expect(list.map((s) => s.kind)).toEqual(["quote"]);
  });
});

describe("normalizeSource", () => {
  it("id·문구가 없으면 null", () => {
    expect(normalizeSource("quote", { quote: "x" })).toBeNull();
    expect(normalizeSource("shortform", { id: "a", title: " " })).toBeNull();
    expect(normalizeSource("article", { id: "a" })).toBeNull();
    expect(normalizeSource("script_quote", { id: "a", quote: " " })).toBeNull();
  });
  it("isDemo·approved 는 true 일 때만 true (승인 시각이 있으면 승인)", () => {
    expect(normalizeSource("pre_quote", { id: "a", quote: "x", isDemo: "yes" })!.isDemo).toBe(false);
    expect(normalizeSource("pre_quote", { id: "a", quote: "x", isDemo: true })!.isDemo).toBe(true);
    expect(normalizeSource("script_quote", { id: "a", quote: "x", approved: "yes" })!.approved).toBe(false);
    expect(normalizeSource("script_quote", { id: "a", quote: "x", approvedAt: 5 })!.approved).toBe(true);
  });
});

describe("출처 이름", () => {
  it("묶음 이름 = 출처 이름 + 승인 상태 (정리는 '검토 완료', 노트·원고·촬영본 편집 숏폼 후보는 '승인 완료')", () => {
    expect(sourceGroupLabel("quote", true)).toBe("정리 핵심 발언 · 검토 완료");
    expect(sourceGroupLabel("quote", false)).toBe("정리 핵심 발언 · 검토 전");
    expect(sourceGroupLabel("pre_quote", true)).toBe("사전 인터뷰 노트 · 승인 완료");
    expect(sourceGroupLabel("script_quote", false)).toBe("원고 기사 초안 인용 · 승인 전");
    expect(sourceGroupLabel("shortform", false)).toBe("촬영본 편집 숏폼 후보 · 승인 전");
    expect(approvalLabel("shortform", true)).toBe("승인 완료");
    expect(Object.keys(SOURCE_LABEL).sort()).toEqual(["article", "pre_quote", "quote", "script_quote", "shortform"]);
  });
});

describe("채널 — channels 표가 정본", () => {
  it("채널 목록은 표의 순서·이름, 레시피가 있는 채널만 분위기 설명", () => {
    const list = listVisualChannels();
    expect(list.map((c) => c.slug).slice(0, 3)).toEqual(["hagojob", "booktalk", "woorijip"]);
    expect(list[0]).toMatchObject({ id: "ch_seedhagojob", name: "하고잡", moodLabel: "일·창업 소품" });
  });

  it("표에서 이름을 바꾸면 표지 글자·생성 기록의 채널 이름도 바뀐다 (소품은 slug 로 그대로)", () => {
    resetConfigForTests();
    const { project } = seedProject();
    const booktalk = getChannelBySlug("booktalk")!;
    updateChannel(booktalk.id, { name: "북톡 라디오" });
    try {
      expect(findVisualChannel("booktalk")).toMatchObject({ slug: "booktalk", name: "북톡 라디오" });
      // 예전 이름·별칭으로 적어도 표의 채널로 맞춘다
      expect(findVisualChannel("북 톡")?.slug).toBe("booktalk");
      const v = createVisual(project.id, { kind: "shortform_cover", prompt: "Calm still life, no text.", sourceKind: "manual", title: "책 한 권", channel: "booktalk" });
      expect(v.channel).toBe("booktalk");
      expect(v.params).toMatchObject({ channel: { slug: "booktalk", name: "북톡 라디오" } });
      const s = suggestVisual(project.id, "shortform_cover", { title: "책 한 권", channel: "booktalk" });
      expect(s.channel).toEqual({ slug: "booktalk", name: "북톡 라디오", moodLabel: "책·책갈피" });
      expect(s.suggestion.prompt).toMatch(/bookmark/i);
      expect(getVisualSourcesResponse(project.id).channels.find((c) => c.slug === "booktalk")?.name).toBe("북톡 라디오");
    } finally {
      updateChannel(booktalk.id, { name: "북톡" });
    }
  });

  it("설정에서 새로 더한 채널(레시피 없음)은 이름만 — 소품 꼬리·분위기 설명 없음, 표에 없는 이름은 적힌 그대로", () => {
    resetConfigForTests();
    const { project } = seedProject();
    createChannel({ name: "동네책방", slug: "dongne-books" });
    expect(listVisualChannels().find((c) => c.slug === "dongne-books")).toMatchObject({ name: "동네책방", moodLabel: null });
    const s = suggestVisual(project.id, "article_hero", { title: "판로를 연 사람들", channel: "dongne-books" });
    expect(s.channel).toEqual({ slug: "dongne-books", name: "동네책방", moodLabel: null });
    expect(s.suggestion.prompt).not.toMatch(/bookmark|apron|vase/i);
    const v = createVisual(project.id, { kind: "shortform_cover", prompt: "Calm still life, no text.", sourceKind: "manual", title: "제목", channel: "동네책방" });
    expect(v.params).toMatchObject({ channel: { slug: "dongne-books", name: "동네책방" } });
    const free = createVisual(project.id, { kind: "shortform_cover", prompt: "Calm still life, no text.", sourceKind: "manual", title: "제목", channel: "표에 없는 채널" });
    expect(free.channel).toBe("표에 없는 채널");
    expect(free.params).toMatchObject({ channel: { slug: null, name: "표에 없는 채널" } });
  });

  it("처음 고르는 채널 = 이 인터뷰 출연자의 채널 (출연자가 없으면 null)", () => {
    const { project } = seedProject();
    expect(defaultVisualChannel(project.id)).toBeNull();
    expect(getVisualSourcesResponse(project.id).defaultChannel).toBeNull();
    const now = Date.now();
    getDb()
      .insert(guests)
      .values({ id: newId("gu"), projectId: project.id, name: "김대표", channelId: "ch_seedwoorijip", createdAt: now, updatedAt: now })
      .run();
    expect(defaultVisualChannel(project.id)).toBe("woorijip");
    expect(getVisualSourcesResponse(project.id).defaultChannel).toBe("woorijip");
  });
});
