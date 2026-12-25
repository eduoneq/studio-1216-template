/**
 * 화상 답변 답변 시간 표시 (순수 함수).
 * 질문마다 답변 시간(15~600초)이 있고, 시간이 끝나면 인터뷰이 화면이 여기까지 녹화한 답을 저절로 보내고 다음 질문으로 넘어간다.
 * 담당자 화면(질문 편집)과 인터뷰이 화면이 같은 말로 보여 준다.
 */

export const ANSWER_LIMIT_MIN_SEC = 15;
export const ANSWER_LIMIT_MAX_SEC = 600;

/** 90 → '1분 30초', 600 → '10분', 45 → '45초' */
export function formatAnswerLimit(sec: number): string {
  const total = Math.max(0, Math.round(Number.isFinite(sec) ? sec : 0));
  const m = Math.floor(total / 60);
  const s = total % 60;
  if (m && s) return `${m}분 ${s}초`;
  if (m) return `${m}분`;
  return `${s}초`;
}

/** 질문들의 답변 시간 합 */
export function totalAnswerLimit(questions: ReadonlyArray<{ limitSec: number }>): number {
  return questions.reduce((sum, q) => sum + (Number.isFinite(q.limitSec) ? Math.max(0, q.limitSec) : 0), 0);
}
