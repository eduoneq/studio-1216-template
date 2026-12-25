import { z } from "zod";
import { apiRoute, json, readJson, requireId } from "@/lib/server/http";
import { requireProject } from "@/lib/projects/repo";
import { isValidId } from "@/lib/server/ids";
import { askQuestion, listQaDTOs } from "@/lib/ai/repo";

type Ctx = RouteContext<"/api/projects/[projectId]/qa">;

const AskBody = z
  .object({
    question: z.string().max(2000).optional(),
    presetKey: z.string().max(40).optional(),
    mediaIds: z
      .array(z.string().refine(isValidId, "녹음 식별자가 올바르지 않아요."))
      .max(200)
      .optional(),
    force: z.boolean().optional(),
    retryOf: z.string().refine(isValidId, "질문 기록 식별자가 올바르지 않아요.").optional(),
  })
  .refine((b) => Boolean(b.presetKey) !== Boolean(b.question?.trim()), { message: "직접 쓴 질문과 추천 질문 중 하나만 보낼 수 있어요." });

/** 근거 질의 기록 (최신순) — S12-F05 */
export const GET = apiRoute<Ctx>(async (_req, ctx) => {
  const projectId = requireId((await ctx.params).projectId, "인터뷰");
  requireProject(projectId);
  return json({ entries: listQaDTOs(projectId) });
});

/** 질의 등록 {question? | presetKey?, mediaIds?, force?, retryOf?} — 같은 전사본 기준 이전 답변이 있으면 재사용(reused) */
export const POST = apiRoute<Ctx>(async (req, ctx) => {
  const projectId = requireId((await ctx.params).projectId, "인터뷰");
  const body = await readJson(req, AskBody);
  const { entry, reused } = askQuestion(projectId, body);
  return json({ entry, reused }, { status: reused ? 200 : 202 });
});
