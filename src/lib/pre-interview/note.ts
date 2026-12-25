import "server-only";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, getSqlite } from "@/lib/db/client";
import { preInterviewNotes, type PreInterviewNoteRow } from "@/lib/db/schema";
import { assertDemoFallbackAllowed } from "@/lib/ai/demo-guard";
import { enqueueJob, hasActiveJob } from "@/lib/jobs/queue";
import { requireProject, touchProject } from "@/lib/projects/repo";
import { AppError } from "@/lib/server/errors";
import { newId } from "@/lib/server/ids";
import type { PreInterviewNoteContent, PreItemDTO, PreNoteDTO } from "@/lib/types";
import { preAiReady } from "./claude";
import { preItemsForProject } from "./repo";
import { hasAnswer, maskContacts, splitSentences } from "./shared";

/**
 * 사전 인터뷰 노트 — 자유 녹취, AI 초안(요약·핵심 발언·본 촬영 추가 질문), 담당자 승인.
 * 만들기는 작업 큐(jobs.type = "pre_interview_note", 정리와 같은 방식)로 비동기 처리한다(note-job.ts).
 * 노트를 고치면 승인이 풀린다 — 승인한 노트만 내보낼 수 있다(note-export.ts).
 */

export const NOTE_MAX_ATTEMPTS = 2;
export const FREE_TEXT_MAX = 200_000;

export function getNoteRow(projectId: string): PreInterviewNoteRow | undefined {
  return getDb().select().from(preInterviewNotes).where(eq(preInterviewNotes.projectId, projectId)).get();
}

export function getNoteRowById(id: string): PreInterviewNoteRow | undefined {
  return getDb().select().from(preInterviewNotes).where(eq(preInterviewNotes.id, id)).get();
}

function ensureNoteRow(projectId: string): PreInterviewNoteRow {
  const cur = getNoteRow(projectId);
  if (cur) return cur;
  const now = Date.now();
  const row: PreInterviewNoteRow = {
    id: newId("pin"),
    projectId,
    status: "idle",
    content: null,
    generatedContent: null,
    freeText: "",
    provider: null,
    model: null,
    isDemo: false,
    errorCode: null,
    errorMessage: null,
    approvedAt: null,
    version: 1,
    generatedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  getDb().insert(preInterviewNotes).values(row).run();
  return row;
}

export function toNoteDTO(row: PreInterviewNoteRow | undefined): PreNoteDTO {
  if (!row) {
    return { status: "idle", content: null, isDemo: false, provider: null, model: null, error: null, approvedAt: null, generatedAt: null, freeText: "", version: 0, updatedAt: null };
  }
  return {
    status: row.status,
    content: row.content,
    isDemo: row.isDemo,
    provider: row.provider,
    model: row.model,
    error: row.errorCode ? { code: row.errorCode, message: row.errorMessage ?? "노트를 만들지 못했어요.", detail: null } : null,
    approvedAt: row.approvedAt,
    generatedAt: row.generatedAt,
    freeText: row.freeText,
    version: row.version,
    updatedAt: row.updatedAt,
  };
}

export function getNoteDTO(projectId: string): PreNoteDTO {
  return toNoteDTO(getNoteRow(projectId));
}

export function saveFreeText(projectId: string, text: string): PreNoteDTO {
  requireProject(projectId);
  const row = ensureNoteRow(projectId);
  getDb()
    .update(preInterviewNotes)
    .set({ freeText: text.slice(0, FREE_TEXT_MAX), updatedAt: Date.now() })
    .where(eq(preInterviewNotes.id, row.id))
    .run();
  touchProject(projectId);
  return getNoteDTO(projectId);
}

// ───────────────────────── AI 에 보내는 줄 ─────────────────────────

export interface NoteSourceLine {
  /** M1-S2 */
  id: string;
  itemKey: string;
  text: string;
}

export interface NoteSources {
  headers: string[];
  lines: NoteSourceLine[];
  /** 원문 대조용 — 칸별 전체 답(가린 글) */
  sources: Array<{ key: string; text: string }>;
}

/** 자유 녹취의 칸 키 */
export const FREE_TEXT_KEY = "free";

/**
 * 답변을 '[M1-S2 | 질문 1 | 출연자] 문장' 줄로 — 연락처·이메일은 보내지 않는다(이메일·전화번호는 가리고, 출연자 이름·원고 이메일은 넣지 않는다).
 */
export function buildNoteSources(items: PreItemDTO[], freeText: string): NoteSources {
  const headers: string[] = [];
  const lines: NoteSourceLine[] = [];
  const sources: Array<{ key: string; text: string }> = [];
  items.forEach((item, i) => {
    const label = item.kind === "followup" ? `질문 ${item.number} 꼬리 질문` : `질문 ${item.number}`;
    headers.push(`M${i + 1}. ${label}: ${maskContacts(item.prompt)}`);
    if (!hasAnswer(item)) return;
    const masked = maskContacts(item.answer);
    sources.push({ key: item.key, text: masked });
    splitSentences(masked).forEach((sentence, s) => {
      const id = `M${i + 1}-S${s + 1}`;
      lines.push({ id, itemKey: item.key, text: sentence });
    });
  });
  const free = maskContacts(freeText.trim());
  if (free) {
    const n = items.length + 1;
    headers.push(`M${n}. 자유 녹취 (질문 없이 받아쓴 이야기)`);
    sources.push({ key: FREE_TEXT_KEY, text: free });
    splitSentences(free).forEach((sentence, s) => lines.push({ id: `M${n}-S${s + 1}`, itemKey: FREE_TEXT_KEY, text: sentence }));
  }
  return { headers, lines, sources };
}

export function formatSourceLine(line: NoteSourceLine, label: string): string {
  return `[${line.id} | ${label} | 출연자] ${line.text}`;
}

// ───────────────────────── 만들기·고치기·승인 ─────────────────────────

export function startNoteGeneration(projectId: string): PreNoteDTO {
  requireProject(projectId);
  const row = ensureNoteRow(projectId);
  const { items } = preItemsForProject(projectId);
  if (!items.some(hasAnswer) && !row.freeText.trim()) {
    throw new AppError("NO_ANSWERS", "정리할 답변이 없어요. 출연자 답이 도착하거나 답·자유 녹취를 적은 뒤 만들 수 있어요.", { status: 400 });
  }
  if (!preAiReady()) assertDemoFallbackAllowed("사전 인터뷰 노트는 AI 연결 후 만들 수 있어요. 설정 화면에서 AI 연결 상태를 확인해 주세요.");
  getSqlite().transaction(() => {
    if (hasActiveJob({ type: "pre_interview_note", targetId: row.id })) {
      throw new AppError("NOTE_GENERATING", "노트를 만드는 중이에요. 끝난 뒤 다시 시도해 주세요.", { status: 409 });
    }
    getDb()
      .update(preInterviewNotes)
      .set({ status: "generating", errorCode: null, errorMessage: null, updatedAt: Date.now() })
      .where(eq(preInterviewNotes.id, row.id))
      .run();
    enqueueJob({
      type: "pre_interview_note",
      projectId,
      targetId: row.id,
      provider: preAiReady() ? "anthropic" : "demo",
      payload: {},
      maxAttempts: NOTE_MAX_ATTEMPTS,
    });
  })();
  touchProject(projectId);
  return getNoteDTO(projectId);
}

export const NoteContentSchema = z.object({
  summary: z.string().max(5_000),
  quotes: z
    .array(z.object({ id: z.string().min(1).max(40), text: z.string().max(2_000), use: z.string().max(300), itemKey: z.string().max(80).nullable() }))
    .max(30),
  questions: z
    .array(z.object({ id: z.string().min(1).max(40), question: z.string().max(500), basis: z.string().max(2_000), itemKey: z.string().max(80).nullable() }))
    .max(30),
});

/**
 * 담당자 수정 저장 — 핵심 발언 문장과 근거 발언은 원문이라 고치지 않는다(지우기만). 쓰임새·요약·질문 문구는 고칠 수 있다.
 * 저장하면 승인이 풀린다.
 */
export function saveNoteEdits(projectId: string, content: PreInterviewNoteContent): PreNoteDTO {
  const row = getNoteRow(projectId);
  if (!row || !row.content) throw new AppError("NO_NOTE", "아직 노트가 없어요. 먼저 만들어 주세요.", { status: 400 });
  if (row.status === "generating") throw new AppError("NOTE_GENERATING", "노트를 만드는 중이에요. 끝난 뒤 고쳐 주세요.", { status: 409 });
  const original = new Map(row.content.quotes.map((q) => [q.id, q]));
  const originalQ = new Map(row.content.questions.map((q) => [q.id, q]));
  const next: PreInterviewNoteContent = {
    summary: content.summary.trim(),
    // 원문 인용은 바뀌지 않게 저장된 글로 되돌린다(새로 생긴 id 는 받지 않는다)
    quotes: content.quotes.flatMap((q) => {
      const o = original.get(q.id);
      return o ? [{ ...o, use: q.use.trim().slice(0, 300) }] : [];
    }),
    questions: content.questions.flatMap((q) => {
      const o = originalQ.get(q.id);
      return o ? [{ ...o, question: q.question.replace(/\s+/g, " ").trim().slice(0, 500) || o.question }] : [];
    }),
  };
  getDb()
    .update(preInterviewNotes)
    .set({ content: next, status: "ready", approvedAt: null, version: row.version + 1, updatedAt: Date.now() })
    .where(eq(preInterviewNotes.id, row.id))
    .run();
  touchProject(projectId);
  return getNoteDTO(projectId);
}

export function approveNote(projectId: string, approved: boolean): PreNoteDTO {
  const row = getNoteRow(projectId);
  if (!row || !row.content) throw new AppError("NO_NOTE", "아직 노트가 없어요. 먼저 만들어 주세요.", { status: 400 });
  if (approved && row.status !== "ready") throw new AppError("NOTE_NOT_READY", "노트가 준비된 뒤 승인할 수 있어요.", { status: 409 });
  getDb()
    .update(preInterviewNotes)
    .set({ approvedAt: approved ? Date.now() : null, updatedAt: Date.now() })
    .where(eq(preInterviewNotes.id, row.id))
    .run();
  touchProject(projectId);
  return getNoteDTO(projectId);
}

/** 사전 인터뷰 노트 승인 상태 — 내보내기·묶음 저장이 읽는다 */
export function getPreInterviewApproval(projectId: string): { approved: boolean; approvedAt: number | null; isDemo: boolean } {
  const row = getNoteRow(projectId);
  const approvedAt = row?.content && row.status === "ready" ? row.approvedAt : null;
  return { approved: Boolean(approvedAt), approvedAt: approvedAt ?? null, isDemo: Boolean(row?.isDemo) };
}
