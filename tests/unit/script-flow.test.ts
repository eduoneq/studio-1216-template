import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { draftsHandler } from "@/lib/ai/drafts-job";
import { startDraftGeneration } from "@/lib/ai/repo";
import { resetClaudeClientForTests } from "@/lib/ai/providers/anthropic";
import { getConfig, resetConfigForTests } from "@/lib/server/config";
import { claimNextJob, completeJob, failJob, getJob } from "@/lib/jobs/queue";
import { AppError, describeError } from "@/lib/server/errors";
import { createProject } from "@/lib/projects/repo";
import { createMediaSlot, updateMedia } from "@/lib/media/repo";
import { writeTranscriptFromStt } from "@/lib/transcripts/repo";
import { loadScriptInputs } from "@/lib/script/bridges";
import { buildMaterialText } from "@/lib/script/prompts";
import { scriptHandler, corpusOf } from "@/lib/script/job";
import { getScriptApproval, getScriptResponse, saveScriptEdits, startScriptFeedback, startScriptGeneration } from "@/lib/script/repo";
import { isQuoteInCorpus, listQuotes } from "@/lib/script/quotes";
import { appendDeliveryLog, listDeliveryLogs } from "@/lib/script/logs";
import { createScriptExport } from "@/lib/script/export";
import { deliverScript, listScriptForVisuals } from "@/lib/script/delivery";
import { NEEDS_CHECK } from "@/lib/script/shared";
import { anthropicMockRequests, resetAnthropicMock, startAnthropicMockServer } from "../mocks/anthropic";
import { MOCK_EDIT_SUFFIX, MOCK_FEEDBACK_QUESTION, MOCK_FEEDBACK_SUMMARY, MOCK_INVENTED_QUOTE } from "../mocks/anthropic-script";
import { SAMPLE_SEGMENTS } from "./helpers";

/** ④ 원고·전달 — 입력 모으기 · 만들기(데모/목 Claude) · 고친 줄 지키기 · 승인 · 내려받기 · 보내기 · 기록 */

const EMAIL = "kim.daepyo@gongbang.kr";
const PHONE = "010-2345-6789";

let mock: { url: string; close: () => Promise<void> };

beforeAll(async () => {
  mock = await startAnthropicMockServer();
});

afterAll(async () => {
  await mock.close();
  for (const k of ["LLM_PROVIDER", "ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL"]) delete process.env[k];
  resetConfigForTests();
  resetClaudeClientForTests();
});

function useDemo(): void {
  delete process.env.LLM_PROVIDER;
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_BASE_URL;
  resetConfigForTests();
  resetClaudeClientForTests();
}

function useClaude(): void {
  process.env.LLM_PROVIDER = "anthropic";
  process.env.ANTHROPIC_API_KEY = "test-anthropic-key";
  process.env.ANTHROPIC_BASE_URL = mock.url;
  resetConfigForTests();
  resetClaudeClientForTests();
  resetAnthropicMock();
}

beforeEach(async () => {
  useDemo();
  const { getSqlite } = await import("@/lib/db/client");
  getSqlite().prepare("UPDATE jobs SET status = 'canceled' WHERE status IN ('queued', 'processing')").run();
});

/** 연락처·이메일이 섞인 인터뷰 + 전사문 (+ 정리) */
async function seed(opts: { withDraft?: boolean } = {}) {
  const project = createProject({ title: "공방 플랫폼 인터뷰", interviewee: "김대표", description: `지역 공방 온라인 판로 · 문의 ${EMAIL} / ${PHONE}` });
  const slot = createMediaSlot({ projectId: project.id, originalName: "interview-1.m4a", sizeBytes: 1000, mimeType: "audio/mp4" });
  const media = updateMedia(slot.id, { status: "ready", durationMs: 33_000, audioPath: `media/${project.id}/${slot.id}/audio.mp3`, kind: "audio" });
  const segments = [...SAMPLE_SEGMENTS, { startMs: 33_000, endMs: 38_000, speaker: "김대표", text: `연락은 ${EMAIL} 이나 ${PHONE} 으로 주시면 돼요.` }];
  writeTranscriptFromStt({ projectId: project.id, mediaId: media.id, source: "stt", provider: "test", model: "test-model", language: "ko", isDemo: false, durationMs: 38_000, segments });
  if (opts.withDraft) {
    startDraftGeneration(project.id, {});
    const job = claimNextJob("ai_drafts");
    if (!job) throw new Error("no ai_drafts job");
    const result = await draftsHandler.run({ job, signal: new AbortController().signal, progress: () => {}, setExternalId: () => {} });
    completeJob(job.id, result ?? undefined);
  }
  return { project, media };
}

async function runScriptJob() {
  const job = claimNextJob("script");
  if (!job) throw new Error("no queued script job");
  try {
    const result = await scriptHandler.run({ job, signal: new AbortController().signal, progress: () => {}, setExternalId: () => {} });
    completeJob(job.id, result ?? undefined);
    return { ok: true as const, job: getJob(job.id)! };
  } catch (err) {
    const d = describeError(err);
    failJob(job.id, d);
    await scriptHandler.onFail?.(getJob(job.id)!, d);
    return { ok: false as const, error: d };
  }
}

async function expectAppError(fn: () => unknown, code: string, status?: number) {
  try {
    await fn();
  } catch (err) {
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).code).toBe(code);
    if (status) expect((err as AppError).status).toBe(status);
    return;
  }
  throw new Error(`expected AppError ${code}`);
}

describe("원고 입력 모으기 (연락처·이메일 제외)", () => {
  it("collects guest, questionnaire and transcripts and marks missing inputs as '아직 없어요'", async () => {
    const { project } = await seed({ withDraft: true });
    const inputs = loadScriptInputs(project.id);
    expect(inputs.guest.name).toBe("김대표");
    expect(Object.keys(inputs.guest).sort()).toEqual(["name", "story", "topic"]);
    expect(inputs.questionnaire.length).toBeGreaterThan(0);
    expect(inputs.transcripts).toHaveLength(1);
    expect(inputs.draft).not.toBeNull();

    const res = getScriptResponse(project.id);
    expect(res.script).toBeNull();
    const byKey = Object.fromEntries(res.inputs.map((i) => [i.key, i]));
    expect(byKey.guest!.ready).toBe(true);
    expect(byKey.questionnaire!.ready).toBe(true);
    expect(byKey.transcripts!.detail).toContain("정리 포함");
    for (const k of ["channel", "answers", "notes"] as const) {
      expect(byKey[k]!.ready).toBe(false);
      expect(byKey[k]!.detail).toBe("아직 없어요");
    }
    expect(res.capabilities).toEqual({ googleDocs: false, gmail: false, smtp: false });
    expect(res.demoMode).toBe(true);
  });

  it("never puts emails or phone numbers into the AI material", async () => {
    const { project } = await seed();
    const text = buildMaterialText(loadScriptInputs(project.id));
    expect(text).not.toContain(EMAIL);
    expect(text).not.toContain(PHONE);
    expect(text).toContain("[이메일]");
    expect(text).toContain("<transcripts>");
  });

  it("refuses to start without any material (400)", async () => {
    const project = createProject({ title: "빈 인터뷰", interviewee: "" });
    await expectAppError(() => startScriptGeneration(project.id), "NO_SCRIPT_INPUT", 400);
  });
});

describe("데모 뼈대 (AI 연결 전)", () => {
  it("builds a demo skeleton with no invented quotes and logs it", async () => {
    const { project } = await seed({ withDraft: true });
    startScriptGeneration(project.id);
    expect(getScriptResponse(project.id).script!.status).toBe("generating");
    const run = await runScriptJob();
    expect(run.ok).toBe(true);

    const { script, logs } = getScriptResponse(project.id);
    expect(script!.status).toBe("ready");
    expect(script!.isDemo).toBe(true);
    expect(script!.provider).toBe("demo");
    expect(script!.shootingScript).toContain("[오프닝]");
    expect(script!.shootingScript).toContain("[도입]");
    expect(script!.shootingScript).toContain("[클로징]");
    expect(script!.article).toContain("■ ");
    // 데모에서 꾸며 낸 인용 0: 모든 인용이 원문(답변·전사문)에 있다
    const corpus = corpusOf(loadScriptInputs(project.id));
    const quotes = [...listQuotes(script!.shootingScript), ...listQuotes(script!.article)];
    expect(quotes.length).toBeGreaterThan(0);
    for (const q of quotes) expect(isQuoteInCorpus(corpus, q)).toBe(true);
    expect(script!.checks.unverifiedQuotes).toEqual([]);
    expect(logs.map((l) => l.kind)).toEqual(["generated"]);
    expect(logs[0]!.message).toContain("데모 뼈대");
  });

  it("refuses feedback in demo mode (400 AI_NOT_CONFIGURED)", async () => {
    const { project } = await seed();
    startScriptGeneration(project.id);
    await runScriptJob();
    const v = getScriptResponse(project.id).script!.version;
    await expectAppError(() => startScriptFeedback(project.id, { feedback: "도입을 가볍게", baseVersion: v }), "AI_NOT_CONFIGURED", 400);
  });
});

describe("Claude 원고 (목 서버)", () => {
  it("sends material without contacts, uses the configured model and marks unmatched quotes '확인 필요'", async () => {
    const { project } = await seed({ withDraft: true });
    useClaude();
    startScriptGeneration(project.id);
    const run = await runScriptJob();
    expect(run.ok).toBe(true);

    const reqs = anthropicMockRequests().filter((r) => {
      const props = (r.body as { output_config?: { format?: { schema?: { properties?: Record<string, unknown> } } } }).output_config?.format?.schema?.properties ?? {};
      return "shootingScript" in props;
    });
    expect(reqs).toHaveLength(1);
    const body = reqs[0]!.body as Record<string, unknown> & { model: string; output_config: { effort?: string } };
    const raw = JSON.stringify(body);
    expect(raw).not.toContain(EMAIL);
    expect(raw).not.toContain(PHONE);
    expect(body.model).toBe(getConfig().llm.anthropic.model);
    expect(body.thinking).toBeUndefined();
    expect(body.temperature).toBeUndefined();
    expect(body.output_config.effort).toBeTruthy();

    const { script } = getScriptResponse(project.id);
    expect(script!.isDemo).toBe(false);
    expect(script!.provider).toBe("anthropic");
    expect(script!.shootingScript.split("\n")[0]).toBe("촬영 대본 — 김대표");
    // 지어낸 인용은 따옴표가 빠지고 '확인 필요'
    expect(script!.checks.unverifiedQuotes).toEqual([MOCK_INVENTED_QUOTE]);
    expect(script!.article).toContain(`${MOCK_INVENTED_QUOTE} ${NEEDS_CHECK}`);
    expect(script!.article).not.toContain(`“${MOCK_INVENTED_QUOTE}”`);
    // 제목 인용은 실제 전사 문장
    const corpus = corpusOf(loadScriptInputs(project.id));
    expect(isQuoteInCorpus(corpus, listQuotes(script!.article.split("\n")[0]!)[0]!)).toBe(true);
  });

  it("keeps the lines a person edited when feedback is applied, and unapproves", async () => {
    const { project } = await seed({ withDraft: true });
    useClaude();
    startScriptGeneration(project.id);
    await runScriptJob();
    let s = getScriptResponse(project.id).script!;

    // 사람이 한 줄 고치고 승인
    const target = s.shootingScript.split("\n").find((l) => l.startsWith("- 놓치지 말 것:"))!;
    const humanLine = `${target} · 사람이 고친 줄`;
    saveScriptEdits(project.id, { baseVersion: s.version, shootingScript: s.shootingScript.replace(target, humanLine) });
    s = getScriptResponse(project.id).script!;
    saveScriptEdits(project.id, { baseVersion: s.version, approved: true });
    expect(getScriptApproval(project.id).approved).toBe(true);

    s = getScriptResponse(project.id).script!;
    startScriptFeedback(project.id, { feedback: "도입 질문을 더 가볍게", baseVersion: s.version });
    const run = await runScriptJob();
    expect(run.ok).toBe(true);

    const res = getScriptResponse(project.id);
    const after = res.script!;
    expect(after.shootingScript.split("\n")).toContain(humanLine);
    expect(after.shootingScript).not.toContain(MOCK_EDIT_SUFFIX);
    expect(after.shootingScript).toContain(MOCK_FEEDBACK_QUESTION);
    expect(after.checks.restoredLines).toContain(humanLine);
    expect(after.checks.changeSummary).toBe(MOCK_FEEDBACK_SUMMARY);
    expect(after.approvedAt).toBeNull();
    expect(getScriptApproval(project.id).approved).toBe(false);

    // 피드백 지시에 사람이 고친 줄이 들어갔다
    const revise = anthropicMockRequests().find((r) => JSON.stringify(r.body).includes("changeSummary"))!;
    expect(JSON.stringify(revise.body)).toContain(`- 고침: ${humanLine}`);
    expect(JSON.stringify(revise.body)).not.toContain(EMAIL);

    // 승인 전에 고친 것은 기록하지 않고, 승인 뒤 피드백으로 바뀌면 '승인 풀림' 다음 '피드백 반영'
    expect(res.logs.map((l) => l.kind)).toEqual(["generated", "approved", "unapproved", "feedback"]);
  });
});

describe("승인 · 내려받기 · 보내기 · 기록", () => {
  it("unapproves when the text changes, and rejects a stale version (409)", async () => {
    const { project } = await seed();
    startScriptGeneration(project.id);
    await runScriptJob();
    let s = getScriptResponse(project.id).script!;
    expect(getScriptApproval(project.id)).toEqual({ approved: false, approvedAt: null, version: s.version });

    saveScriptEdits(project.id, { baseVersion: s.version, approved: true });
    const approval = getScriptApproval(project.id);
    expect(approval.approved).toBe(true);
    expect(approval.approvedAt).toBeGreaterThan(0);

    // 덧붙일 말·받는 사람만 바꾸면 승인은 그대로
    s = getScriptResponse(project.id).script!;
    saveScriptEdits(project.id, { baseVersion: s.version, deliveryNote: "촬영 전에 읽어 주세요", recipients: { guest: "guest@example.com" } });
    expect(getScriptApproval(project.id).approved).toBe(true);

    s = getScriptResponse(project.id).script!;
    saveScriptEdits(project.id, { baseVersion: s.version, article: `${s.article}\n고친 문단` });
    expect(getScriptApproval(project.id).approved).toBe(false);
    await expectAppError(() => saveScriptEdits(project.id, { baseVersion: s.version, article: "옛 버전으로 저장" }), "VERSION_CONFLICT", 409);

    expect(listDeliveryLogs(project.id).map((l) => l.kind)).toEqual(["generated", "approved", "unapproved"]);
  });

  it("exports DOCX only after approval and logs the file name", async () => {
    const { project } = await seed();
    startScriptGeneration(project.id);
    await runScriptJob();
    await expectAppError(() => createScriptExport(project.id, { part: "both" }), "SCRIPT_NOT_APPROVED", 400);
    const s = getScriptResponse(project.id).script!;
    saveScriptEdits(project.id, { baseVersion: s.version, approved: true });
    const exp = await createScriptExport(project.id, { part: "both" });
    expect(exp.scope).toBe("script");
    expect(exp.format).toBe("docx");
    expect(exp.fileName).toBe("공방 플랫폼 인터뷰_원고_데모.docx");
    expect(exp.sizeBytes).toBeGreaterThan(1000);
    const shooting = await createScriptExport(project.id, { part: "shooting" });
    expect(shooting.fileName).toBe("공방 플랫폼 인터뷰_원고_촬영대본_데모.docx");
    const logs = listDeliveryLogs(project.id);
    expect(logs.at(-1)!.kind).toBe("export_docx");
    expect(logs.at(-1)!.message).toBe("DOCX 내려받기: 공방 플랫폼 인터뷰_원고_촬영대본_데모.docx");
  });

  it("refuses to send while nothing is connected and adds no log", async () => {
    const { project } = await seed();
    startScriptGeneration(project.id);
    await runScriptJob();
    const s = getScriptResponse(project.id).script!;
    saveScriptEdits(project.id, { baseVersion: s.version, approved: true });
    const before = listDeliveryLogs(project.id).length;
    await expectAppError(() => deliverScript(project.id, { action: "google_doc" }), "DELIVERY_NOT_CONNECTED", 400);
    await expectAppError(() => deliverScript(project.id, { action: "mail", mode: "draft" }), "DELIVERY_NOT_CONNECTED", 400);
    expect(listDeliveryLogs(project.id)).toHaveLength(before);
  });

  it("masks email addresses in log entries and keeps time order", async () => {
    const { project } = await seed();
    appendDeliveryLog(project.id, "doc_shared", "hong@example.com, team@hagojob.kr");
    appendDeliveryLog(project.id, "mail_sent", "hong@example.com 에 보냄");
    const logs = listDeliveryLogs(project.id);
    expect(logs.map((l) => l.detail)).toEqual(["h***@example.com, t***@hagojob.kr", "h***@example.com 에 보냄"]);
    expect(logs[1]!.message).toBe("메일 보냄: h***@example.com 에 보냄");
    expect(JSON.stringify(logs)).not.toContain("hong@");
  });

  it("lists article title and quotes for visuals", async () => {
    const { project } = await seed({ withDraft: true });
    expect(listScriptForVisuals(project.id)).toBeNull();
    useClaude();
    startScriptGeneration(project.id);
    await runScriptJob();
    const v = listScriptForVisuals(project.id)!;
    expect(v.articleSubtitle).toBe("목 부제: 작은 가게가 단골을 만든 방법");
    expect(v.articleTitle?.length ?? 0).toBeGreaterThan(5);
    expect(v.quotes.length).toBeGreaterThan(0);
    expect(v.quotes.map((q) => q.text)).not.toContain(MOCK_INVENTED_QUOTE);
    expect(v.approved).toBe(false);
  });
});
