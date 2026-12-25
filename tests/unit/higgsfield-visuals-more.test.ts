import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, getSqlite } from "@/lib/db/client";
import { aiDrafts } from "@/lib/db/schema";
import { claimNextJob, completeJob, failJob, updateJobProgress, setJobExternalId } from "@/lib/jobs/queue";
import type { JobContext } from "@/lib/jobs/types";
import { nearestAspectRatio } from "@/lib/higgsfield/aspect";
import { MODEL_REGISTRY } from "@/lib/higgsfield/models";
import { getVisual } from "@/lib/higgsfield/repo";
import { createVisual, estimateVisual, MAX_ACTIVE_PER_PROJECT, resolveVisualInput, suggestVisual, VisualInputSchema } from "@/lib/higgsfield/service";
import { scriptQuoteId, visualSourceAdapters } from "@/lib/higgsfield/sources";
import type { VisualParams } from "@/lib/higgsfield/api-types";
import { visualHandler } from "@/lib/higgsfield/visual-job";
import { resetConfigForTests } from "@/lib/server/config";
import { AppError, describeError } from "@/lib/server/errors";
import { newId } from "@/lib/server/ids";
import type { DraftContent } from "@/lib/types";
import { handleHiggsfield, type MockLogEntry } from "../mocks/higgsfield";
import { mockState, readBody } from "../mocks/shared";
import { seedProject } from "./helpers";

/**
 * 비주얼 넓히기 — 숏폼 표지·세로 카드·기사 대표 이미지·모션 9:16.
 * tests/mocks/higgsfield.ts 를 실제 HTTP 서버로 띄워(E2E 와 같은 목) 요청 본문과 결과 크기를 확인한다.
 */

let server: http.Server;
let port = 0;
const HANGUL = /[ᄀ-ᇿ㄰-㆏가-힯]/;

beforeAll(async () => {
  server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
    const [, service, ...rest] = url.pathname.split("/");
    if (service !== "higgsfield") {
      res.writeHead(404);
      res.end();
      return;
    }
    await handleHiggsfield({ method: req.method ?? "GET", path: "/" + rest.join("/"), url, headers: req.headers, body: await readBody(req), port }, res);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  port = (server.address() as AddressInfo).port;
  process.env.HIGGSFIELD_API_KEY_ID = "test-key-id";
  process.env.HIGGSFIELD_API_KEY_SECRET = "test-key-secret";
  process.env.HIGGSFIELD_BASE_URL = `http://127.0.0.1:${port}/higgsfield`;
  process.env.HIGGSFIELD_POLL_INITIAL_MS = "15";
  process.env.HIGGSFIELD_POLL_MAX_MS = "30";
  resetConfigForTests();
});

afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  for (const k of ["HIGGSFIELD_API_KEY_ID", "HIGGSFIELD_API_KEY_SECRET", "HIGGSFIELD_BASE_URL", "HIGGSFIELD_POLL_INITIAL_MS", "HIGGSFIELD_POLL_MAX_MS"]) delete process.env[k];
  resetConfigForTests();
});

beforeEach(() => {
  for (const k of Object.keys(mockState)) delete mockState[k];
  getSqlite().prepare(`UPDATE jobs SET status = 'canceled' WHERE status IN ('queued', 'processing')`).run();
});

afterEach(() => {
  vi.restoreAllMocks();
});

function mockLog(): MockLogEntry[] {
  return ((mockState["higgsfield:store"] as unknown as { log?: MockLogEntry[] } | undefined)?.log ?? []).slice();
}
const submissions = (endpoint: string) => mockLog().filter((e) => e.method === "POST" && e.path === `/${endpoint}`);

async function processNext() {
  const job = claimNextJob("visual", Date.now() + 10 * 60_000);
  if (!job) throw new Error("no queued visual job");
  const ctx: JobContext = {
    job,
    signal: new AbortController().signal,
    progress: (v, stage) => updateJobProgress(job.id, v, stage, true),
    setExternalId: (id) => setJobExternalId(job.id, id),
  };
  try {
    const result = await visualHandler.run(ctx);
    completeJob(job.id, result ?? undefined);
    return "completed" as const;
  } catch (err) {
    const d = describeError(err);
    failJob(job.id, d);
    await visualHandler.onFail?.(job, d);
    return d.code;
  }
}

function seedDraft(projectId: string, opts: { isDemo?: boolean } = {}) {
  const content: DraftContent = {
    summary: { headline: "지역 공방의 판로를 연 플랫폼 창업기", overview: "개요", keyPoints: [], topics: ["해외 진출"] },
    keyQuotes: [{ id: "kq_1", quote: "자금보다 사람을 구하는 게 더 어려웠어요.", speaker: "김대표", context: "초기 어려움", refs: [] }],
    questionnaire: [],
  };
  const now = Date.now();
  getDb()
    .insert(aiDrafts)
    .values({
      id: newId("df"),
      projectId,
      status: "ready",
      content,
      generatedContent: content,
      review: { summary: { reviewed: false, reviewedAt: null }, keyQuotes: { reviewed: false, reviewedAt: null }, questionnaire: { reviewed: false, reviewedAt: null } },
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

function codeOf(fn: () => unknown): string | null {
  try {
    fn();
    return null;
  } catch (err) {
    return err instanceof AppError ? err.code : String(err);
  }
}

const params = (id: string) => (getVisual(id)!.params ?? {}) as VisualParams;

describe("요청 본문 검증 (zod)", () => {
  it("새 종류 4가지를 받고, 모르는 종류·잘못된 맞추는 방식은 거부한다", () => {
    for (const kind of ["shortform_cover", "quote_card_story", "article_hero", "shortform_vertical"]) {
      expect(VisualInputSchema.safeParse({ kind, prompt: "x" }).success).toBe(true);
    }
    expect(VisualInputSchema.safeParse({ kind: "reframe", prompt: "x" }).success).toBe(false);
    expect(VisualInputSchema.safeParse({ kind: "shortform_vertical", frame: "blur" }).success).toBe(false);
    expect(VisualInputSchema.safeParse({ kind: "shortform_cover", sourceKind: "landing" }).success).toBe(false);
    expect(VisualInputSchema.safeParse({ kind: "shortform_cover", title: "가".repeat(201) }).success).toBe(false);
  });
});

describe("화면비", () => {
  it("숏폼 표지·세로 카드는 9:16, 기사는 16:9 와 1:1 만", () => {
    const { project } = seedProject();
    seedDraft(project.id);
    const cover = resolveVisualInput(project.id, { kind: "shortform_cover", prompt: "Calm studio still life, no text.", title: "사람을 구하는 일" });
    expect([cover.params.aspectRatio, cover.params.modelAspectRatio]).toEqual(["9:16", "9:16"]);
    const story = resolveVisualInput(project.id, { kind: "quote_card_story", prompt: "Calm studio still life, no text.", quoteId: "kq_1" });
    expect([story.params.aspectRatio, story.params.modelAspectRatio]).toEqual(["9:16", "9:16"]);
    for (const ar of ["16:9", "1:1"]) {
      const a = resolveVisualInput(project.id, { kind: "article_hero", prompt: "Calm studio still life, no text.", title: "판로를 연 사람들", aspectRatio: ar });
      expect(a.params.modelAspectRatio).toBe(ar);
    }
    expect(codeOf(() => resolveVisualInput(project.id, { kind: "article_hero", prompt: "x", title: "t", aspectRatio: "4:5" }))).toBe("VISUAL_BAD_ASPECT");
  });

  it("9:16 을 지원하지 않는 모델이면 가장 가까운 비율로 보내고 요청 비율은 9:16 으로 남긴다", () => {
    const { project } = seedProject();
    const other = MODEL_REGISTRY.find((m) => m.kind === "image" && m.id !== MODEL_REGISTRY[0]!.id)!;
    const original = other.aspectRatios;
    other.aspectRatios = ["1:1", "4:3", "3:4", "16:9"];
    try {
      const r = resolveVisualInput(project.id, { kind: "shortform_cover", model: other.id, prompt: "Calm studio still life, no text.", title: "제목" });
      expect(r.params.aspectRatio).toBe("9:16");
      expect(r.params.modelAspectRatio).toBe("3:4");
      expect(r.params.modelAspectRatio).toBe(nearestAspectRatio("9:16", other.aspectRatios));
    } finally {
      other.aspectRatios = original;
    }
  });
});

describe("숏폼 표지 · 기사 대표 이미지 (목 서버)", () => {
  it("숏폼 표지: 직접 적은 제목 + 채널 → 9:16 본문 → 세로 결과(576×1024)", async () => {
    const { project } = seedProject();
    const v = createVisual(project.id, { kind: "shortform_cover", prompt: "Calm studio still life with a violet bookmark, no text.", sourceKind: "manual", title: "책 한 권이 바꾼 가게", channel: "북톡" });
    expect(v.kind).toBe("shortform_cover");
    expect(v.sourceKind).toBe("manual");
    expect(v.channel).toBe("booktalk");
    expect(await processNext()).toBe("completed");
    const done = getVisual(v.id)!;
    expect([done.width, done.height]).toEqual([576, 1024]);
    const p = params(v.id);
    expect(p.origin).toMatchObject({ kind: "manual", title: "책 한 권이 바꾼 가게", isDemo: false });
    expect(p.channel).toEqual({ slug: "booktalk", name: "북톡" });
    const sub = submissions("recraft/v4.1/text-to-image");
    expect(sub).toHaveLength(1);
    expect(sub[0]!.body).toMatchObject({ aspect_ratio: "9:16" });
  });

  it("숏폼 표지·기사는 출처나 제목이 필요하다 (예상 비용은 제목 없이도 계산)", async () => {
    const { project } = seedProject();
    expect(codeOf(() => createVisual(project.id, { kind: "shortform_cover", prompt: "Calm still life, no text." }))).toBe("VISUAL_TITLE_REQUIRED");
    expect(codeOf(() => createVisual(project.id, { kind: "article_hero", prompt: "Calm still life, no text.", aspectRatio: "16:9" }))).toBe("VISUAL_TITLE_REQUIRED");
    expect(codeOf(() => createVisual(project.id, { kind: "shortform_cover", prompt: "x", sourceKind: "shortform", sourceId: "sc_missing" }))).toBe("VISUAL_SOURCE_NOT_FOUND");
    const est = await estimateVisual(project.id, { kind: "article_hero", prompt: "Calm still life, no text.", aspectRatio: "1:1" });
    expect(est.usd).toBe("0.040");
  });

  it("기사 대표 이미지 2크기: 16:9 → 가로 결과, 1:1 → 정사각형 결과(768×768)", async () => {
    const { project } = seedProject();
    const wide = createVisual(project.id, { kind: "article_hero", prompt: "Calm studio still life, no text.", title: "판로를 연 사람들", subtitle: "공방 120곳", aspectRatio: "16:9" });
    expect(await processNext()).toBe("completed");
    const square = createVisual(project.id, { kind: "article_hero", prompt: "Calm studio still life, no text.", title: "판로를 연 사람들", subtitle: "공방 120곳", aspectRatio: "1:1" });
    expect(await processNext()).toBe("completed");
    expect([getVisual(wide.id)!.width, getVisual(wide.id)!.height]).toEqual([720, 403]);
    expect([getVisual(square.id)!.width, getVisual(square.id)!.height]).toEqual([768, 768]);
    expect(submissions("recraft/v4.1/text-to-image").map((e) => (e.body as { aspect_ratio: string }).aspect_ratio)).toEqual(["16:9", "1:1"]);
    expect(params(square.id).origin).toMatchObject({ kind: "manual", title: "판로를 연 사람들", subtitle: "공방 120곳" });
  });

  it("출처(숏폼 후보)가 데모 데이터면 origin.isDemo 를 남긴다", () => {
    const { project } = seedProject();
    vi.spyOn(visualSourceAdapters, "loadShortformCandidates").mockReturnValue([{ id: "sc_1", title: "사람을 구하는 일", startMs: 17_500, endMs: 26_000, reason: "결정적 장면", isDemo: true }]);
    const v = createVisual(project.id, { kind: "shortform_cover", prompt: "Calm still life, no text.", sourceKind: "shortform", sourceId: "sc_1" });
    expect(v.sourceKind).toBe("shortform");
    expect(v.sourceId).toBe("sc_1");
    expect(params(v.id).origin).toMatchObject({ kind: "shortform", id: "sc_1", title: "사람을 구하는 일", reason: "결정적 장면", timeRange: { startMs: 17_500, endMs: 26_000 }, isDemo: true });
  });
});

describe("세로 카드 (quote_card_story)", () => {
  it("정리 핵심 발언: 9:16 본문, 데모 정리면 발언에 isDemo", async () => {
    const { project } = seedProject();
    seedDraft(project.id, { isDemo: true });
    const v = createVisual(project.id, { kind: "quote_card_story", prompt: "Calm studio still life, no text.", quoteId: "kq_1", sourceKind: "quote", sourceId: "kq_1" });
    expect(v.sourceKind).toBe("quote");
    expect(await processNext()).toBe("completed");
    expect([getVisual(v.id)!.width, getVisual(v.id)!.height]).toEqual([576, 1024]);
    expect(params(v.id).quote).toMatchObject({ text: "자금보다 사람을 구하는 게 더 어려웠어요.", isDemo: true });
    expect(submissions("recraft/v4.1/text-to-image")[0]!.body).toMatchObject({ aspect_ratio: "9:16" });
  });

  it("사전 인터뷰 노트 핵심 발언(어댑터)으로도 만든다", () => {
    const { project } = seedProject();
    vi.spyOn(visualSourceAdapters, "loadPreInterviewNote").mockReturnValue({ quotes: [{ id: "pq_1", text: "처음엔 혼자 포장했어요.", speaker: "김대표", use: "오프닝 훅" }], approvedAt: 1, isDemo: false });
    const v = createVisual(project.id, { kind: "quote_card_story", prompt: "Calm still life, no text.", sourceKind: "pre_quote", sourceId: "pq_1" });
    expect(v.sourceKind).toBe("pre_quote");
    expect(v.quoteId).toBe("pq_1");
    expect(params(v.id).quote).toMatchObject({ text: "처음엔 혼자 포장했어요.", context: "오프닝 훅" });
    expect(codeOf(() => createVisual(project.id, { kind: "quote_card_story", prompt: "x", sourceKind: "pre_quote", sourceId: "pq_x" }))).toBe("VISUAL_QUOTE_NOT_FOUND");
  });

  it("원고 기사 초안 인용(어댑터)으로도 만든다 — 4:5·9:16, 데모 원고면 isDemo", () => {
    const { project } = seedProject();
    vi.spyOn(visualSourceAdapters, "loadScript").mockReturnValue({
      articleTitle: "판로를 연 사람들",
      articleSubtitle: null,
      quotes: [{ text: "처음엔 혼자 포장했어요", speaker: "김대표" }],
      approved: false,
      approvedAt: null,
      isDemo: true,
    });
    const id = scriptQuoteId("처음엔 혼자 포장했어요");
    for (const kind of ["quote_card", "quote_card_story"] as const) {
      const v = createVisual(project.id, { kind, prompt: "Calm still life, no text.", sourceKind: "script_quote", sourceId: id });
      expect(v.sourceKind).toBe("script_quote");
      expect(v.quoteId).toBe(id);
      expect(params(v.id).quote).toMatchObject({ text: "처음엔 혼자 포장했어요", speaker: "김대표", isDemo: true });
    }
    expect(codeOf(() => createVisual(project.id, { kind: "quote_card", prompt: "x", sourceKind: "script_quote", sourceId: "sq_x" }))).toBe("VISUAL_QUOTE_NOT_FOUND");
    expect(suggestVisual(project.id, "quote_card_story", { sourceKind: "script_quote", sourceId: id }).suggestion.prompt).not.toMatch(HANGUL);
  });
});

describe("추천 프롬프트에 한국어 원문을 넣지 않는다", () => {
  it("숏폼 표지·기사·세로 카드·모션 — 한글 0자, 채널 소품은 영어로", () => {
    const { project } = seedProject();
    seedDraft(project.id);
    const cases = [
      suggestVisual(project.id, "shortform_cover", { title: "책 한 권이 바꾼 가게", reason: "사장님의 결정적 장면", channel: "북톡" }),
      suggestVisual(project.id, "article_hero", { title: "판로를 연 사람들", subtitle: "공방 120곳과 함께", channel: "하고잡", aspectRatio: "1:1" }),
      suggestVisual(project.id, "quote_card_story", { sourceKind: "quote", sourceId: "kq_1", channel: "우리집인테리어" }),
      suggestVisual(project.id, "shortform_cover", { title: "제목만" }),
    ];
    for (const c of cases) {
      expect(c.suggestion.prompt.length).toBeGreaterThan(40);
      expect(c.suggestion.prompt).not.toMatch(HANGUL);
    }
    expect(cases[0]!.suggestion.prompt).toMatch(/bookmark/i);
    expect(cases[1]!.suggestion.prompt).toMatch(/apron|crate|counter bell/i);
    expect(cases[2]!.suggestion.prompt).toMatch(/vase|stool|linen/i);
  });
});

describe("모션 9:16", () => {
  it("세로 표지를 원본으로 → Seedance 본문(소리 없음·화면비 필드 없음) → 세로 영상(540×960)", async () => {
    const { project } = seedProject();
    const cover = createVisual(project.id, { kind: "shortform_cover", prompt: "Calm studio still life, no text.", title: "제목" });
    expect(await processNext()).toBe("completed");
    const motion = createVisual(project.id, { kind: "motion", prompt: "Slow push-in, gentle light shift.", sourceVisualId: cover.id, durationSec: 5 });
    expect(params(motion.id).source).toMatchObject({ kind: "shortform_cover", aspectRatio: "9:16", width: 576, height: 1024 });
    expect(await processNext()).toBe("completed");
    const done = getVisual(motion.id)!;
    expect([done.width, done.height]).toEqual([540, 960]);
    const sub = submissions("bytedance/seedance-2.0/image-to-video");
    expect(sub).toHaveLength(1);
    expect(sub[0]!.body).toMatchObject({ generate_audio: false, duration: 5 });
    expect(sub[0]!.body).not.toHaveProperty("aspect_ratio");
    expect(suggestVisual(project.id, "motion", { sourceVisualId: cover.id }).suggestion.prompt).toMatch(/vertical|9:16/i);
  });

  it("세로 숏폼(영상)은 모션 원본이 될 수 없다", () => {
    const { project } = seedProject();
    const fake = createVisual(project.id, { kind: "cover", prompt: "Calm studio still life, no text." });
    getSqlite().prepare(`UPDATE visuals SET kind = 'shortform_vertical', status = 'completed', output_path = 'x.mp4' WHERE id = ?`).run(fake.id);
    expect(codeOf(() => createVisual(project.id, { kind: "motion", prompt: "x", sourceVisualId: fake.id }))).toBe("VISUAL_SOURCE_INVALID");
  });
});

describe("비용·안전", () => {
  it("새 종류도 프로젝트당 진행 중 한도(MAX_ACTIVE_PER_PROJECT)를 지킨다", () => {
    const { project } = seedProject();
    for (let i = 0; i < MAX_ACTIVE_PER_PROJECT; i++) createVisual(project.id, { kind: "article_hero", prompt: "Calm still life, no text.", title: `제목 ${i}`, aspectRatio: "16:9" });
    expect(codeOf(() => createVisual(project.id, { kind: "shortform_cover", prompt: "Calm still life, no text.", title: "하나 더" }))).toBe("VISUAL_TOO_MANY");
  });

  it("세로 숏폼 기본 변환은 예상 비용 대신 VISUAL_NO_COST", async () => {
    const { project } = seedProject();
    await expect(estimateVisual(project.id, { kind: "shortform_vertical", prompt: "", mediaId: "md_x", startMs: 0, endMs: 2000 })).rejects.toMatchObject({ code: "VISUAL_NO_COST" });
  });
});
