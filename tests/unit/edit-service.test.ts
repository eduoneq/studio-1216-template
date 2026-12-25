import { beforeEach, describe, expect, it, vi } from "vitest";

// 라우트의 apiRoute() 는 요청 범위에서만 동작하는 connection() 을 부른다 — 단위 테스트에서는 바로 통과시킨다
vi.mock("next/server", () => ({ connection: async () => undefined }));
import { POST as importRoute } from "@/app/api/media/[mediaId]/edit/import/route";
import { POST as approveRoute } from "@/app/api/media/[mediaId]/edit/approve/route";
import { PATCH as scriptsRoute } from "@/app/api/media/[mediaId]/edit/scripts/route";
import { getSqlite } from "@/lib/db/client";
import { claimNextJob, completeJob, failJob, getJob } from "@/lib/jobs/queue";
import { editAiHandler } from "@/lib/media/edit/ai-job";
import { getEditApproval, getEditRow, importEditLines, saveEditScripts, setEditApproval, updateEditLines } from "@/lib/media/edit/repo";
import { buildEditDeliverables, getEditState, listEditForVisuals, startEditAi } from "@/lib/media/edit/service";
import type { EditResponse } from "@/lib/media/edit/model";
import { resetConfigForTests } from "@/lib/server/config";
import { AppError, describeError } from "@/lib/server/errors";
import { seedProject } from "./helpers";

/**
 * 촬영본 편집 — 데모 제공자(키 없음)로 목록·AI 작업·승인·원고 충돌·다음 단계 읽기 함수를 검증한다.
 * 데모 결과는 규칙으로 만들고 항상 '데모'로 표시해야 한다(꾸며 내지 않기).
 */

const SEGMENTS = [
  { startMs: 0, endMs: 3_000, speaker: "진행자", text: "마이크 잘 들리세요?" },
  { startMs: 3_000, endMs: 4_000, speaker: "김대표", text: "음..." },
  { startMs: 4_000, endMs: 12_000, speaker: "김대표", text: "가게를 연 지 3년이 됐고 처음에는 손님이 하루 10명이었어요." },
  { startMs: 12_000, endMs: 14_000, speaker: "김대표", text: "죄송합니다, 다시 할게요" },
  { startMs: 14_000, endMs: 24_000, speaker: "김대표", text: "가장 중요한 비결은 단골 손님 이야기를 듣는 거였어요." },
  { startMs: 24_000, endMs: 34_000, speaker: "김대표", text: "지금은 하루 120명이 찾아오고 재방문이 절반이 넘어요." },
  { startMs: 34_000, endMs: 44_000, speaker: "진행자", text: "앞으로 계획도 궁금해요." },
];

const params = (mediaId: string) => ({ params: Promise.resolve({ mediaId }) });
type MediaRoute = (req: Request, ctx: { params: Promise<{ mediaId: string }> }) => Promise<Response>;
async function call<T>(route: MediaRoute, mediaId: string, body: unknown, method = "POST") {
  const res = await route(new Request(`http://127.0.0.1/api/media/${mediaId}/edit/x`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), params(mediaId));
  return { status: res.status, json: (await res.json()) as T & { error?: { code: string; message: string } } };
}

function expectAppError(fn: () => unknown, code: string, status?: number) {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).code).toBe(code);
    if (status) expect((err as AppError).status).toBe(status);
    return;
  }
  throw new Error(`expected AppError ${code}`);
}

async function runEditJob() {
  const job = claimNextJob("edit_ai");
  if (!job) throw new Error("no queued edit_ai job");
  try {
    const result = await editAiHandler.run({ job, signal: new AbortController().signal, progress: () => {}, setExternalId: () => {} });
    completeJob(job.id, result ?? undefined);
    return { ok: true as const, result: result as Record<string, unknown>, job: getJob(job.id)! };
  } catch (err) {
    const d = describeError(err);
    failJob(job.id, d);
    await editAiHandler.onFail?.(getJob(job.id)!, d);
    return { ok: false as const, error: d, job: getJob(job.id)! };
  }
}

beforeEach(() => {
  delete process.env.LLM_PROVIDER;
  resetConfigForTests();
  getSqlite().prepare("UPDATE jobs SET status = 'canceled' WHERE status IN ('queued', 'processing')").run();
});

describe("촬영본 편집 (데모 제공자)", () => {
  it("저장 전에는 전사문에서 바로 만든 목록, AI 상태는 '데모 규칙'과 사유", () => {
    const { media, transcript } = seedProject({ segments: SEGMENTS, durationMs: 44_000 });
    const s = getEditState(media.id);
    expect(s.edit.id).toBeNull();
    expect(s.edit.source).toBe("transcript");
    expect(s.edit.lines).toHaveLength(7);
    expect(s.edit.lines[0]).toMatchObject({ id: transcript!.segments[0]!.id, cut: false, reason: null, by: null, speaker: "진행자" });
    expect(s.ai).toMatchObject({ label: "데모 규칙", isDemo: true });
    expect(s.ai.reason).toContain("실제 AI 판단이 아니에요");
    expect(s.jobs).toEqual({ cuts: null, highlights: null, scripts: null });
    expect(getEditRow(media.id)).toBeUndefined();
  });

  it("불필요 구간 찾기(데모): 규칙 사유로 표시, 실행 중 중복·불러오기 409, 직접 표시는 AI 가 덮지 않는다", async () => {
    const { media } = seedProject({ segments: SEGMENTS, durationMs: 44_000 });
    // 먼저 사람이 넷째 줄을 '유지'로 정해 둔다
    const lineIds = getEditState(media.id).edit.lines.map((l) => l.id);
    updateEditLines(media.id, { changes: [{ id: lineIds[3]!, cut: false }] });

    const started = startEditAi(media.id, "cuts");
    expect(started.job).toMatchObject({ type: "edit_ai", status: "queued" });
    expect(started.state.jobs.cuts?.id).toBe(started.job.id);
    expectAppError(() => startEditAi(media.id, "cuts"), "EDIT_AI_RUNNING", 409);
    expectAppError(() => importEditLines(media.id, { from: "transcript" }), "EDIT_AI_RUNNING", 409);

    const r = await runEditJob();
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const s = getEditState(media.id);
    expect(s.edit.lines.map((l) => [l.cut, l.reason, l.by])).toEqual([
      [true, "warmup", "demo"],
      [true, "filler", "demo"],
      [false, null, null],
      [false, null, "user"],
      [false, null, null],
      [false, null, null],
      [false, null, null],
    ]);
    expect(s.edit.cutMeta).toMatchObject({ provider: "데모 규칙", isDemo: true, dropped: 0 });
    expect(r.ok && r.result).toMatchObject({ kind: "cuts", applied: 2, dropped: 0 });
    expect(s.jobs.cuts?.status).toBe("completed");
  });

  it("컷 승인: 시각을 남기고, 줄을 바꾸면 풀린다. 화면이 본 version 과 다르면 409, 삭제 줄 없으면 400", async () => {
    const { media } = seedProject({ segments: SEGMENTS, durationMs: 44_000 });
    const ids = getEditState(media.id).edit.lines.map((l) => l.id);
    let edit = updateEditLines(media.id, { changes: [{ id: ids[1]!, cut: true }] });
    expect(edit.lines[1]).toMatchObject({ cut: true, by: "user", reason: null });

    const before = Date.now();
    const ok = await call<EditResponse>(approveRoute, media.id, { key: "cut", approved: true, version: edit.version });
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    expect(ok.json.edit.approvals.cut).toBeGreaterThanOrEqual(before);
    // 같은 version 으로 다시(이미 승인 뒤 version 이 올랐다) → 409
    const stale = await call(approveRoute, media.id, { key: "cut", approved: true, version: edit.version });
    expect(stale.status).toBe(409);
    expect(stale.json.error?.code).toBe("EDIT_CHANGED");

    edit = updateEditLines(media.id, { changes: [{ id: ids[2]!, cut: true }] });
    expect(edit.approvals.cut).toBeNull();
    // 같은 표시로 다시 보내면 바뀐 것이 없어 version 도 그대로
    expect(updateEditLines(media.id, { changes: [{ id: ids[2]!, cut: true }] }).version).toBe(edit.version);
    // 모두 해제 → 삭제 줄 없음 → 승인 400
    edit = updateEditLines(media.id, { clearAll: true });
    expect(edit.lines.every((l) => !l.cut && l.by === null)).toBe(true);
    expectAppError(() => setEditApproval(media.id, { key: "cut", approved: true, version: edit.version }), "NO_LINE_CUTS", 400);
    expectAppError(() => updateEditLines(media.id, { changes: [{ id: "없는 줄", cut: true }] }), "EDIT_LINE_NOT_FOUND", 409);
  });

  it("불러오기: SRT 로 목록을 바꾸고 컷 승인·숏폼 후보를 지운다, 시간 없는 글·녹음 밖 시간은 400", async () => {
    const { media } = seedProject({ segments: SEGMENTS, durationMs: 44_000 });
    startEditAi(media.id, "highlights");
    expect((await runEditJob()).ok).toBe(true);
    expect(getEditState(media.id).edit.highlights.length).toBeGreaterThan(0);

    const srt = "1\n00:00:01,000 --> 00:00:05,000\n김대표: 불러온 첫 줄\n\n2\n00:00:06,000 --> 00:00:09,000\n불러온 둘째 줄\n\n3\n00:01:30,000 --> 00:01:32,000\n녹음 뒤의 줄\n";
    const res = await call<{ state: EditResponse; message: string }>(importRoute, media.id, { from: "text", text: srt, fileName: "premiere.srt" });
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    expect(res.json.message).toBe("SRT 자막에서 자막 2줄을 불러왔어요 · 녹음 길이를 넘는 1줄은 뺐어요");
    const edit = res.json.state.edit;
    expect(edit).toMatchObject({ source: "import", sourceName: "premiere.srt", linesRev: 2, highlights: [], highlightsMeta: null, cutMeta: null });
    expect(edit.lines.map((l) => [l.id, l.speaker, l.text])).toEqual([
      ["i1", "김대표", "불러온 첫 줄"],
      ["i2", null, "불러온 둘째 줄"],
    ]);

    const noTimes = await call(importRoute, media.id, { from: "text", text: "시간이 없는 문장\n또 다른 문장" });
    expect(noTimes.status).toBe(400);
    expect(noTimes.json.error?.code).toBe("IMPORT_NO_TIMES");
    const outside = await call(importRoute, media.id, { from: "text", text: "[05:00] 녹음보다 뒤" });
    expect(outside.json.error?.code).toBe("IMPORT_OUT_OF_RANGE");

    // 전사문으로 되돌리기
    const back = importEditLines(media.id, { from: "transcript" });
    expect(back.message).toBe("전사문에서 자막 7줄을 불러왔어요");
    expect(back.edit).toMatchObject({ source: "transcript", sourceName: null, linesRev: 3 });
  });

  it("AI 작업이 기다리는 사이 목록을 새로 불러오면 결과를 버리고 사유와 함께 실패한다", async () => {
    const { media } = seedProject({ segments: SEGMENTS, durationMs: 44_000 });
    startEditAi(media.id, "scripts");
    importEditLines(media.id, { from: "text", text: "[00:01] 새 목록" });
    const r = await runEditJob();
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("EDIT_LINES_CHANGED");
    expect(getEditState(media.id).edit.scripts).toBeNull();
  });

  it("하이라이트(데모): 줄 경계로 맞춘 20~60초 구간과 '데모 규칙' 사유", async () => {
    const { media } = seedProject({ segments: SEGMENTS, durationMs: 44_000 });
    startEditAi(media.id, "highlights");
    const r = await runEditJob();
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const { highlights, highlightsMeta } = getEditState(media.id).edit;
    expect(highlights.length).toBeGreaterThan(0);
    for (const h of highlights) {
      expect(h.endMs - h.startMs).toBeGreaterThanOrEqual(20_000);
      expect(h.endMs - h.startMs).toBeLessThanOrEqual(60_000);
      expect(SEGMENTS.some((s) => s.startMs === h.startMs)).toBe(true);
      expect(SEGMENTS.some((s) => s.endMs === h.endMs)).toBe(true);
      expect(h.reason).toContain("데모 규칙");
    }
    expect(highlightsMeta).toMatchObject({ isDemo: true, dropped: 0 });
  });

  it("원고(데모): 세 원고, 저장하면 원고 버전이 오르고 승인이 풀린다, 다른 곳에서 먼저 저장했으면 409", async () => {
    const { project, media } = seedProject({ segments: SEGMENTS, durationMs: 44_000 });
    expectAppError(() => setEditApproval(media.id, { key: "scripts", approved: true, version: 0 }), "EDIT_NOT_SAVED", 400);
    startEditAi(media.id, "scripts");
    expectAppError(() => saveEditScripts(media.id, { baseVersion: 0, scripts: { blog: "x" } }), "EDIT_AI_RUNNING", 409);
    expect((await runEditJob()).ok).toBe(true);

    let edit = getEditState(media.id).edit;
    expect(edit.scriptsVersion).toBe(1);
    for (const k of ["blog", "newsletter", "thread"] as const) expect(edit.scripts![k]).toContain("[데모]");
    expect(edit.scriptsMeta).toMatchObject({ isDemo: true, facts: [] });

    edit = setEditApproval(media.id, { key: "scripts", approved: true, version: edit.version });
    expect(edit.approvals.scripts).not.toBeNull();

    const saved = await call<EditResponse>(scriptsRoute, media.id, { baseVersion: 1, scripts: { blog: "# 고친 제목\n\n고친 첫 문단이에요.\n\n둘째 문단." } }, "PATCH");
    expect(saved.status, JSON.stringify(saved.json)).toBe(200);
    expect(saved.json.edit.scriptsVersion).toBe(2);
    expect(saved.json.edit.approvals.scripts).toBeNull();
    expect(saved.json.edit.scripts!.newsletter).toContain("[데모]");
    // 예전 원고 버전으로 저장 → 409
    const conflict = await call(scriptsRoute, media.id, { baseVersion: 1, scripts: { blog: "덮어쓰기" } }, "PATCH");
    expect(conflict.status).toBe(409);
    expect(conflict.json.error?.code).toBe("VERSION_CONFLICT");
    expect(getEditState(media.id).edit.scripts!.blog).toContain("고친 제목");

    // 비주얼 단계가 읽는 블로그 제목·부제
    const visuals = listEditForVisuals(project.id);
    expect(visuals).toHaveLength(1);
    expect(visuals[0]!.article).toEqual({ title: "고친 제목", subtitle: "고친 첫 문단이에요.", approved: false, isDemo: true });
  });

  it("다음 단계가 읽는 함수: getEditApproval · listEditForVisuals · buildEditDeliverables", async () => {
    const { project, media } = seedProject({ segments: SEGMENTS, durationMs: 44_000 });
    expect(getEditApproval(project.id)).toEqual([]);
    expect(listEditForVisuals(project.id)).toEqual([]);

    startEditAi(media.id, "cuts");
    await runEditJob();
    startEditAi(media.id, "highlights");
    await runEditJob();
    startEditAi(media.id, "scripts");
    await runEditJob();
    let edit = getEditState(media.id).edit;
    edit = setEditApproval(media.id, { key: "cut", approved: true, version: edit.version });
    edit = setEditApproval(media.id, { key: "highlights", approved: true, version: edit.version });

    const [summary] = getEditApproval(project.id);
    expect(summary).toMatchObject({ mediaId: media.id, mediaName: "interview-1.m4a", editId: edit.id, cutLines: 3, hasScripts: true, scriptsApprovedAt: null, uncheckedFacts: 0 });
    expect(summary!.cutApprovedAt).toBe(edit.approvals.cut);
    expect(summary!.highlightsApprovedAt).toBe(edit.approvals.highlights);
    expect(summary!.highlights).toBe(edit.highlights.length);

    const [v] = listEditForVisuals(project.id);
    expect(v!.highlights.length).toBe(edit.highlights.length);
    expect(v!.highlights[0]).toMatchObject({ approved: true, isDemo: true });
    expect(v!.highlights[0]!.quote.length).toBeGreaterThan(0);
    // 삭제 표시 줄의 말은 인용에 넣지 않는다
    expect(v!.highlights.map((h) => h.quote).join(" ")).not.toContain("다시 할게요");

    const d = await buildEditDeliverables(media.id);
    expect(d.files.map((f) => f.kind)).toEqual(["highlights", "script_blog", "script_newsletter", "script_thread"]);
    expect(d.missing.map((m) => m.kind)).toEqual(["csv", "srt_source", "srt"]);
    const hl = d.files.find((f) => f.kind === "highlights")!;
    expect(hl.fileName).toBe("테스트 인터뷰_숏폼후보_interview-1.md");
    expect(hl.body).toContain("- 데모: 규칙으로 고른 후보예요(AI 연결 전)");
    expect(hl.body).toMatch(/- 확인: \d{4}/);
    const blog = d.files.find((f) => f.kind === "script_blog")!;
    expect(blog.fileName).toBe("테스트 인터뷰_블로그원고_interview-1.md");
    expect(blog.body).toContain("> 확인: 아직 확인하지 않았어요");
    expect(d.approvals.scripts).toBeNull();
  });

  it("숏폼 후보 자르기는 숏폼 후보 승인 뒤에만, 없는 후보는 404", async () => {
    const { createHighlightClip } = await import("@/lib/media/edit/service");
    const { media } = seedProject({ segments: SEGMENTS, durationMs: 44_000 });
    startEditAi(media.id, "highlights");
    await runEditJob();
    const edit = getEditState(media.id).edit;
    const h = edit.highlights[0]!;
    expectAppError(() => createHighlightClip(media.id, { highlightId: h.id, output: "audio" }), "HIGHLIGHTS_NOT_APPROVED", 400);
    setEditApproval(media.id, { key: "highlights", approved: true, version: edit.version });
    expectAppError(() => createHighlightClip(media.id, { highlightId: "h99", output: "audio" }), "NOT_FOUND", 404);
    const { job } = createHighlightClip(media.id, { highlightId: h.id, output: "audio" });
    expect(job).toMatchObject({ type: "media_cut", status: "queued", stage: "숏폼 파일을 만들 차례를 기다리는 중이에요" });
    expect(getJob(job.id)!.payload).toMatchObject({ variant: "clip", clip: { highlightId: h.id, index: 1 }, keeps: [{ startMs: h.startMs, endMs: h.endMs }], outputs: ["audio"] });
    expectAppError(() => createHighlightClip(media.id, { highlightId: h.id, output: "audio" }), "CUT_IN_PROGRESS", 409);
    // 음성 녹음이라 영상은 막힌다
    getSqlite().prepare("UPDATE jobs SET status = 'canceled' WHERE id = ?").run(job.id);
    expectAppError(() => createHighlightClip(media.id, { highlightId: h.id, output: "video" }), "NOT_VIDEO", 400);
  });

  it("전사문이 없으면 AI 를 시작하지 않는다", () => {
    const { media } = seedProject();
    expectAppError(() => startEditAi(media.id, "cuts"), "NO_EDIT_LINES", 400);
    expectAppError(() => importEditLines(media.id, { from: "transcript" }), "NO_TRANSCRIPT", 400);
  });
});
