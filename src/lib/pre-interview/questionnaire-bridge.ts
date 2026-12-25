import "server-only";
import { getResearchRow, saveResearchEdits } from "@/lib/research/repo";
import { MAX_QUESTIONS, adoptedQuestions, basisText, emptyContent, newManualQuestion } from "@/lib/research/shared";
import { AppError } from "@/lib/server/errors";
import { logEvent } from "@/lib/server/events";
import type { PreSheetDTO } from "@/lib/types";
import { questionKey } from "./shared";

/**
 * 준비 탭 질문지(사전 리서치의 질문)와 사전 인터뷰를 잇는다.
 *  - loadAdoptedQuestions: 채택한 질문만 단계 순서로 → 사전 인터뷰 질문으로 가져오기(질문지 승인 전이어도 가져올 수 있다)
 *  - appendQuestionToQuestionnaire: 노트의 '본 촬영 추가 질문'을 질문지 끝에 넣기 — 준비 탭의 '질문 직접 추가'(origin manual)와 같은 모양.
 *    질문지 내용이 바뀌므로 준비 탭 규칙대로 질문지 승인이 풀린다(saveResearchEdits 가 정한다).
 */

export const QUESTIONNAIRE_UNLINKED_MESSAGE = "준비 탭 질문지와 연결되면 쓸 수 있어요";
export const QUESTIONNAIRE_EMPTY_MESSAGE = "준비 탭 질문지에 채택한 질문이 없어요";
export const QUESTIONNAIRE_UNAPPROVED_MESSAGE = "준비 탭 질문지가 아직 승인 전이에요";

/** 질문지에 넣을 때 근거 앞에 붙이는 말 — 준비 탭에서 어디서 온 질문인지 보이게 */
export const PRE_BASIS_PREFIX = "사전 인터뷰: ";
const BASIS_MAX = 500;

export type BridgeResult<T> = { linked: true; value: T } | { linked: false; message: string };

export interface AdoptedQuestion {
  prompt: string;
  /** 질문지의 근거 한 줄(있으면) */
  basis: string | null;
}

export function questionnaireLinked(): boolean {
  return true;
}

/** 담당자 묶음의 질문지 상태 — 버튼·안내와 '질문지에 있어요' 표시에 쓴다 */
export function questionnaireState(projectId: string): PreSheetDTO["questionnaire"] {
  const row = getResearchRow(projectId);
  const questions = (row?.content ?? emptyContent()).questions;
  const adopted = adoptedQuestions(questions).length;
  const approved = row?.questionsApprovedAt != null;
  return {
    linked: true,
    message: !adopted ? QUESTIONNAIRE_EMPTY_MESSAGE : approved ? null : QUESTIONNAIRE_UNAPPROVED_MESSAGE,
    adopted,
    approved,
    keys: [...new Set(questions.filter((q) => q.question.trim()).map((q) => questionKey(q.question)))],
  };
}

export function loadAdoptedQuestions(projectId: string): BridgeResult<{ questions: AdoptedQuestion[]; approved: boolean }> {
  const row = getResearchRow(projectId);
  const questions = adoptedQuestions((row?.content ?? emptyContent()).questions).map((q) => ({ prompt: q.question, basis: basisText(q) || null }));
  return { linked: true, value: { questions, approved: row?.questionsApprovedAt != null } };
}

export interface AppendResult {
  id: string;
  /** false 면 같은 질문이 이미 질문지에 있어 넣지 않았다 */
  added: boolean;
  /** 넣어서 질문지 승인이 풀렸는지 */
  approvalReleased: boolean;
}

export function appendQuestionToQuestionnaire(projectId: string, prompt: string, basis: string): BridgeResult<AppendResult> {
  const text = prompt.replace(/\s+/g, " ").trim();
  if (!text) throw new AppError("VALIDATION", "넣을 질문이 비어 있어요.", { status: 400 });
  const row = getResearchRow(projectId);
  const content = row?.content ?? emptyContent();
  const same = content.questions.find((q) => questionKey(q.question) === questionKey(text));
  if (same) return { linked: true, value: { id: same.id, added: false, approvalReleased: false } };
  if (content.questions.length >= MAX_QUESTIONS) {
    throw new AppError("QUESTIONNAIRE_FULL", `준비 탭 질문지는 ${MAX_QUESTIONS}개까지예요. 준비 탭에서 질문을 정리한 뒤 넣어 주세요.`, { status: 409 });
  }
  const cleanBasis = basis.replace(/\s+/g, " ").trim();
  const question = {
    ...newManualQuestion(),
    question: text,
    basis: cleanBasis ? `${PRE_BASIS_PREFIX}${cleanBasis}`.slice(0, BASIS_MAX) : PRE_BASIS_PREFIX.trim(),
  };
  const wasApproved = row?.questionsApprovedAt != null;
  // 승인 체크를 따로 보내지 않는다 → 질문지가 바뀌었으니 saveResearchEdits 가 질문지 승인을 푼다(준비 탭 규칙)
  const saved = saveResearchEdits(projectId, { baseVersion: row?.version ?? 0, content: { ...content, questions: [...content.questions, question] } });
  const inserted = saved.content.questions.find((q) => questionKey(q.question) === questionKey(text));
  const approvalReleased = wasApproved && saved.approval.questions == null;
  logEvent({
    projectId,
    type: "pre_interview.questionnaire",
    level: "info",
    message: `사전 인터뷰 추가 질문을 준비 탭 질문지에 넣었어요${approvalReleased ? " · 질문지 승인 해제" : ""}`,
  });
  return { linked: true, value: { id: inserted?.id ?? question.id, added: true, approvalReleased } };
}
