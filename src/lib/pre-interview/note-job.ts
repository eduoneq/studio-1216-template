import "server-only";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { preInterviewNotes } from "@/lib/db/schema";
import { assertDemoFallbackAllowed } from "@/lib/ai/demo-guard";
import type { JobHandler } from "@/lib/jobs/types";
import { requireProject, touchProject } from "@/lib/projects/repo";
import { AppError } from "@/lib/server/errors";
import { logEvent } from "@/lib/server/events";
import { newId } from "@/lib/server/ids";
import type { PreInterviewNoteContent } from "@/lib/types";
import { generateNoteWithClaude, preAiReady, type NoteModelOutput } from "./claude";
import { buildNoteSources, FREE_TEXT_KEY, formatSourceLine, getNoteRowById, NOTE_MAX_ATTEMPTS, type NoteSources } from "./note";
import { preItemsForProject } from "./repo";
import { buildDemoNote, containsVerbatim, verifyNoteQuotes } from "./shared";

/**
 * jobs.type = "pre_interview_note" 처리기 — 사전 인터뷰 노트 AI 초안 (targetId = pre_interview_notes.id)
 *  - Claude 가 연결돼 있으면 구조화 출력으로 요약·핵심 발언·본 촬영 추가 질문을 만든다.
 *  - 키가 없거나 데모면 규칙 기반 노트(실제 답변 문장만, 꾸며 낸 인용 없음)를 '데모'로 표시해 만든다.
 *  - 어느 쪽이든 핵심 발언·근거 발언은 답변 원문과 대조해 없는 문장을 뺀다.
 *  - 새로 만들면 승인이 풀린다. 실패하면 이전 노트는 그대로 두고 실패 사유를 남긴다.
 */

/** 모델 출력 → 노트. 줄 ID 로 칸을 잇고, 근거 발언이 원문에 없으면 근거 줄의 원문 문장으로 바꾼다 */
export function mapNoteOutput(output: NoteModelOutput, src: NoteSources, makeId: () => string = () => newId("pq")): PreInterviewNoteContent {
  const byId = new Map(src.lines.map((l) => [l.id, l]));
  const firstRef = (refs: string[]) => refs.map((r) => byId.get(r.trim())).find(Boolean) ?? null;
  const textOf = (key: string | null) => (key ? (src.sources.find((s) => s.key === key)?.text ?? null) : null);
  const quotes = output.keyQuotes.map((q) => {
    const ref = firstRef(q.refs);
    return { id: makeId(), text: q.quote.trim(), use: q.context.trim().slice(0, 300), itemKey: ref?.itemKey ?? null };
  });
  const questions = output.questionnaire.flatMap((q) => {
    const question = q.question.replace(/\s+/g, " ").trim();
    if (!question) return [];
    const ref = firstRef(q.refs);
    const own = textOf(ref?.itemKey ?? null);
    let basis = q.rationale.trim();
    const verbatim = basis && (own ? containsVerbatim(own, basis) : src.sources.some((s) => containsVerbatim(s.text, basis)));
    if (!verbatim) basis = ref?.text ?? "";
    if (!basis) return [];
    return [{ id: makeId(), question, basis, itemKey: ref?.itemKey ?? null }];
  });
  return { summary: output.summary.overview.trim(), quotes, questions };
}

function labelFor(itemKey: string, src: NoteSources, items: Array<{ key: string; number: number; kind: "script" | "followup" }>): string {
  if (itemKey === FREE_TEXT_KEY) return "자유 녹취";
  const item = items.find((i) => i.key === itemKey);
  if (!item) return "답변";
  void src;
  return item.kind === "followup" ? `질문 ${item.number} 꼬리 질문` : `질문 ${item.number}`;
}

export const preInterviewNoteHandler: JobHandler = {
  type: "pre_interview_note",
  concurrency: 2,
  defaultMaxAttempts: NOTE_MAX_ATTEMPTS,

  async run(ctx) {
    const { job, signal } = ctx;
    const row = job.targetId ? getNoteRowById(job.targetId) : undefined;
    if (!row) throw new AppError("NOT_FOUND", "사전 인터뷰 노트를 찾을 수 없어요. 인터뷰가 지워졌을 수 있어요.");
    const project = requireProject(row.projectId);
    const { items } = preItemsForProject(row.projectId);
    const src = buildNoteSources(items, row.freeText);
    if (!src.sources.length) throw new AppError("NO_ANSWERS", "정리할 답변이 없어요. 답이나 자유 녹취를 적은 뒤 다시 만들어 주세요.");

    let content: PreInterviewNoteContent;
    let isDemo = false;
    let provider = "anthropic";
    let model: string | null = null;
    if (preAiReady()) {
      ctx.progress(0.15, "노트를 쓰는 중이에요");
      const result = await generateNoteWithClaude({
        projectTitle: project.title,
        headers: src.headers,
        lines: src.lines.map((l) => formatSourceLine(l, labelFor(l.itemKey, src, items))),
        signal,
      });
      model = result.model;
      ctx.progress(0.9, "인용을 원문과 맞춰 보는 중이에요");
      content = mapNoteOutput(result.output, src);
    } else {
      assertDemoFallbackAllowed("사전 인터뷰 노트는 AI 연결 후 만들 수 있어요. 설정 화면에서 AI 연결 상태를 확인해 주세요.");
      ctx.progress(0.5, "데모로 노트를 만드는 중이에요");
      content = buildDemoNote(items, row.freeText, () => newId("pq"));
      isDemo = true;
      provider = "demo";
    }
    const verified = verifyNoteQuotes(content, src.sources);
    const latest = getNoteRowById(row.id);
    if (!latest) throw new AppError("NOT_FOUND", "사전 인터뷰 노트를 찾을 수 없어요. 인터뷰가 지워졌을 수 있어요.");
    const now = Date.now();
    getDb()
      .update(preInterviewNotes)
      .set({
        status: "ready",
        content: verified.content,
        generatedContent: verified.content,
        provider,
        model,
        isDemo,
        errorCode: null,
        errorMessage: null,
        approvedAt: null,
        version: latest.version + 1,
        generatedAt: now,
        updatedAt: now,
      })
      .where(eq(preInterviewNotes.id, row.id))
      .run();
    touchProject(project.id);
    logEvent({
      projectId: project.id,
      type: "pre_interview.note",
      level: "success",
      message: `사전 인터뷰 노트를 만들었어요${isDemo ? " · 데모" : ""}${verified.dropped ? ` (원문에 없는 인용 ${verified.dropped}개 뺌)` : ""}`,
    });
    return { isDemo, model, quotes: verified.content.quotes.length, questions: verified.content.questions.length, dropped: verified.dropped };
  },

  onFail(job, error) {
    if (!job.targetId) return;
    const row = getNoteRowById(job.targetId);
    if (!row) return;
    getDb()
      .update(preInterviewNotes)
      .set({ status: row.content ? "ready" : "failed", errorCode: error.code, errorMessage: error.message, updatedAt: Date.now() })
      .where(eq(preInterviewNotes.id, row.id))
      .run();
    logEvent({ projectId: row.projectId, type: "pre_interview.note_failed", level: "error", message: `사전 인터뷰 노트를 만들지 못했어요: ${error.message}` });
  },

  onCancel(job) {
    if (!job.targetId) return;
    const row = getNoteRowById(job.targetId);
    if (!row || row.status !== "generating") return;
    getDb()
      .update(preInterviewNotes)
      .set({ status: row.content ? "ready" : "idle", updatedAt: Date.now() })
      .where(eq(preInterviewNotes.id, row.id))
      .run();
  },
};
