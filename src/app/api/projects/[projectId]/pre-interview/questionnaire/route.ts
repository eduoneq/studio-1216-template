import { z } from "zod";
import { apiRoute, json, readJson, requireId } from "@/lib/server/http";
import { AppError } from "@/lib/server/errors";
import { requireProject } from "@/lib/projects/repo";
import { listQuestions } from "@/lib/interview/repo";
import { addQuestions, getPreSession } from "@/lib/pre-interview/repo";
import { appendQuestionToQuestionnaire, loadAdoptedQuestions, QUESTIONNAIRE_EMPTY_MESSAGE } from "@/lib/pre-interview/questionnaire-bridge";
import { questionKey } from "@/lib/pre-interview/shared";
import { buildSheet } from "@/lib/pre-interview/sheet";

type Ctx = RouteContext<"/api/projects/[projectId]/pre-interview/questionnaire">;

const Append = z.object({ prompt: z.string().min(1).max(500), basis: z.string().max(2_000).default("") });

/**
 * 준비 탭 질문지(채택한 질문만) → 사전 인터뷰 질문으로 가져오기. 이미 있는 질문은 건너뛴다.
 * 질문지 승인 전이어도 가져오고, approved 로 알려 화면이 안내를 보인다.
 */
export const PUT = apiRoute<Ctx>(async (_req, ctx) => {
  const projectId = requireId((await ctx.params).projectId, "인터뷰");
  requireProject(projectId);
  const res = loadAdoptedQuestions(projectId);
  if (!res.linked) throw new AppError("QUESTIONNAIRE_UNLINKED", res.message, { status: 409 });
  const { questions, approved } = res.value;
  if (!questions.length) throw new AppError("NO_ADOPTED", `${QUESTIONNAIRE_EMPTY_MESSAGE}. 준비 탭에서 질문을 채택해 주세요.`, { status: 400 });
  const session = getPreSession(projectId);
  const have = new Set(session ? listQuestions(session.id).map((q) => questionKey(q.prompt)) : []);
  const fresh: string[] = [];
  for (const q of questions) {
    const key = questionKey(q.prompt);
    if (have.has(key)) continue;
    have.add(key);
    fresh.push(q.prompt);
  }
  if (fresh.length) addQuestions(projectId, fresh);
  return json({ sheet: buildSheet(projectId), added: fresh.length, skipped: questions.length - fresh.length, approved });
});

/** 노트의 '본 촬영 추가 질문' → 준비 탭 질문지 끝에 넣기(질문 직접 추가와 같은 모양, 질문지 승인이 풀린다) */
export const POST = apiRoute<Ctx>(async (req, ctx) => {
  const projectId = requireId((await ctx.params).projectId, "인터뷰");
  requireProject(projectId);
  const body = await readJson(req, Append);
  const res = appendQuestionToQuestionnaire(projectId, body.prompt, body.basis);
  if (!res.linked) throw new AppError("QUESTIONNAIRE_UNLINKED", res.message, { status: 409 });
  return json({ result: res.value, sheet: buildSheet(projectId) }, { status: res.value.added ? 201 : 200 });
});
