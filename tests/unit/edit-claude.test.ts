import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resetClaudeClientForTests } from "@/lib/ai/providers/anthropic";
import { claimNextJob, completeJob, failJob, getJob } from "@/lib/jobs/queue";
import { EDIT_SYSTEM_PROMPT } from "@/lib/media/edit/ai";
import { editAiHandler } from "@/lib/media/edit/ai-job";
import { uncheckedFacts } from "@/lib/media/edit/facts";
import { getEditApproval, updateEditLines } from "@/lib/media/edit/repo";
import { getEditState, startEditAi } from "@/lib/media/edit/service";
import { getConfig, resetConfigForTests } from "@/lib/server/config";
import { describeError } from "@/lib/server/errors";
import { anthropicMockRequests, resetAnthropicMock, startAnthropicMockServer } from "../mocks/anthropic";
import { seedProject } from "./helpers";

/**
 * 촬영본 편집 AI — Claude 목 서버(tests/mocks/anthropic.ts, 잘못된 요청 형태는 실제 API 처럼 400)로
 * 요청 모양(정리 초안과 같은 send() + 구조화 출력, 설정의 모델), 서버의 줄 번호 검증, '확인 필요'를 본다.
 * 목 응답에는 목록에 없는 줄 번호·범위와 전사에 없는 숫자(37%)·이름(목상호)이 일부러 섞여 있다.
 */

interface ReqBody {
  model: string;
  system: Array<{ type: string; text: string }>;
  output_config: { effort?: string; format?: { type: string; schema: { properties: Record<string, unknown> } } };
  messages: Array<{ role: string; content: Array<{ type: string; text?: string; cache_control?: unknown }> }>;
}

const SEGMENTS = [
  { startMs: 0, endMs: 2_000, speaker: "김대표", text: "음..." },
  { startMs: 2_000, endMs: 10_000, speaker: "김대표", text: "가게를 연 지 3년이 됐어요." },
  { startMs: 10_000, endMs: 18_000, speaker: "김대표", text: "처음에는 손님이 하루 10명이었어요." },
  { startMs: 18_000, endMs: 26_000, speaker: "김대표", text: "지금은 하루 120명이 찾아와요." },
  { startMs: 26_000, endMs: 28_000, speaker: "김대표", text: "다시 할게요" },
  { startMs: 28_000, endMs: 36_000, speaker: "진행자", text: "앞으로 계획이 궁금해요." },
];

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

beforeEach(async () => {
  process.env.LLM_PROVIDER = "anthropic";
  process.env.ANTHROPIC_API_KEY = "test-anthropic-key";
  process.env.ANTHROPIC_BASE_URL = mock.url;
  resetConfigForTests();
  resetClaudeClientForTests();
  resetAnthropicMock();
  const { getSqlite } = await import("@/lib/db/client");
  getSqlite().prepare("UPDATE jobs SET status = 'canceled' WHERE status IN ('queued', 'processing')").run();
});

async function runEditJob() {
  const job = claimNextJob("edit_ai")!;
  expect(job).toBeTruthy();
  try {
    const result = await editAiHandler.run({ job, signal: new AbortController().signal, progress: () => {}, setExternalId: () => {} });
    completeJob(job.id, result ?? undefined);
    return { ok: true as const, result: result as Record<string, unknown> };
  } catch (err) {
    const d = describeError(err);
    failJob(job.id, d);
    await editAiHandler.onFail?.(getJob(job.id)!, d);
    return { ok: false as const, error: d };
  }
}

function lastBody(): ReqBody {
  const reqs = anthropicMockRequests();
  expect(reqs.length).toBeGreaterThan(0);
  return reqs.at(-1)!.body as unknown as ReqBody;
}

describe("촬영본 편집 AI (Claude 목 서버)", () => {
  it("AI 상태: 실제 제공자 이름, 데모 아님", () => {
    const { media } = seedProject({ segments: SEGMENTS, durationMs: 36_000 });
    expect(getEditState(media.id).ai).toMatchObject({ isDemo: false, configured: true, reason: null });
  });

  it("불필요 구간 찾기: 정리 초안과 같은 요청 모양, 모델이 고른 번호만 표시하고 없는 번호는 버린다", async () => {
    const { media } = seedProject({ segments: SEGMENTS, durationMs: 36_000 });
    startEditAi(media.id, "cuts");
    const r = await runEditJob();
    expect(r.ok, JSON.stringify(r)).toBe(true);

    const body = lastBody();
    expect(body.model).toBe(getConfig().llm.anthropic.model);
    expect(body.system).toEqual([{ type: "text", text: EDIT_SYSTEM_PROMPT }]);
    expect(body.output_config.format!.type).toBe("json_schema");
    expect(Object.keys(body.output_config.format!.schema.properties)).toEqual(["picks"]);
    const [ctx, instruction] = body.messages[0]!.content;
    expect(ctx!.cache_control).toEqual({ type: "ephemeral" });
    expect(ctx!.text).toContain("<subtitle_lines>");
    expect(ctx!.text).toContain("[L1 | 00:00 | 김대표] 음...");
    expect(ctx!.text).toContain("[L5 | 00:26 | 김대표] 다시 할게요");
    expect(instruction!.text).toContain("프로젝트: 테스트 인터뷰");

    const s = getEditState(media.id);
    expect(s.edit.lines.map((l) => [l.cut, l.reason, l.by])).toEqual([
      [true, "filler", "ai"],
      [false, null, null],
      [false, null, null],
      [false, null, null],
      [true, "ng", "ai"],
      [false, null, null],
    ]);
    // 목 응답의 "L56"(없는 줄)은 버리고 개수를 남긴다
    expect(r.ok && r.result).toMatchObject({ applied: 2, dropped: 1 });
    expect(s.edit.cutMeta).toMatchObject({ isDemo: false, dropped: 1, model: "claude-opus-5-5" });
  });

  it("하이라이트: 삭제 줄을 빼고 보내되 번호는 전체 기준, 없는 범위는 버리고 줄 경계로 시간을 맞춘다", async () => {
    const { media } = seedProject({ segments: SEGMENTS, durationMs: 36_000 });
    const ids = getEditState(media.id).edit.lines.map((l) => l.id);
    updateEditLines(media.id, { changes: [{ id: ids[0]!, cut: true }] });
    startEditAi(media.id, "highlights");
    const r = await runEditJob();
    expect(r.ok, JSON.stringify(r)).toBe(true);

    const ctx = lastBody().messages[0]!.content[0]!.text!;
    expect(ctx).not.toContain("음...");
    expect(ctx.split("\n")[1]).toBe("[L2 | 00:02 | 김대표] 가게를 연 지 3년이 됐어요.");

    const { highlights, highlightsMeta } = getEditState(media.id).edit;
    // 목: 보낸 둘째~넷째 줄(L3~L5) + 없는 범위
    expect(highlights).toEqual([
      { id: "h1", title: expect.stringContaining("목 하이라이트"), reason: "목 이유: 핵심 경험을 한 번에 말하는 구간이에요", startLine: 3, endLine: 5, startMs: 10_000, endMs: 28_000 },
    ]);
    expect(highlightsMeta).toMatchObject({ isDemo: false, dropped: 1 });
  });

  it("원고: 세 원고를 저장하고, 전사에 없는 숫자·이름은 '확인 필요'로 센다", async () => {
    const { project, media } = seedProject({ segments: SEGMENTS, durationMs: 36_000 });
    startEditAi(media.id, "scripts");
    const r = await runEditJob();
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(Object.keys(lastBody().output_config.format!.schema.properties)).toEqual(["blog", "newsletter", "thread", "facts"]);

    const edit = getEditState(media.id).edit;
    expect(edit.scriptsVersion).toBe(1);
    expect(edit.scripts!.blog).toContain("목상호는 매출이 37% 늘었다고 해요.");
    expect(edit.scriptsMeta).toMatchObject({ isDemo: false, facts: ["목상호"] });
    const source = edit.lines.map((l) => l.text).join("\n");
    expect(uncheckedFacts(edit.scripts!.blog, source, edit.scriptsMeta!.facts)).toEqual(["목상호", "37%"]);
    expect(uncheckedFacts(edit.scripts!.thread, source, edit.scriptsMeta!.facts)).toEqual([]);
    expect(getEditApproval(project.id)[0]!.uncheckedFacts).toBe(2);
  });

  it("응답이 길이 한도에서 잘리면 이 기능에 맞는 문구로 실패한다", async () => {
    const { media } = seedProject({ segments: SEGMENTS, durationMs: 36_000 });
    resetAnthropicMock({ mode: "max_tokens" });
    startEditAi(media.id, "cuts");
    const r = await runEditJob();
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe("AI_TRUNCATED");
      expect(r.error.message).toContain("자막 줄이 많으면 녹음을 나눠 불러와");
    }
    expect(getEditState(media.id).edit.lines.every((l) => !l.cut)).toBe(true);
  });
});
