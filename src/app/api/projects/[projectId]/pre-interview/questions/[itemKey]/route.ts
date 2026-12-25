import { z } from "zod";
import { apiRoute, json, readJson, requireId } from "@/lib/server/http";
import { ANSWER_MAX, deleteItem, managerWriteAnswer, PROMPT_MAX, updateItemPrompt } from "@/lib/pre-interview/repo";
import { buildSheet } from "@/lib/pre-interview/sheet";

type Ctx = RouteContext<"/api/projects/[projectId]/pre-interview/questions/[itemKey]">;

const Body = z.object({ prompt: z.string().min(1).max(PROMPT_MAX).optional(), answer: z.string().max(ANSWER_MAX).optional() });

/** itemKey = q:<질문 id> · f:<꼬리 질문 id> (주소에서는 encodeURIComponent) */
async function keyOf(ctx: Ctx): Promise<{ projectId: string; key: string }> {
  const p = await ctx.params;
  return { projectId: requireId(p.projectId, "인터뷰"), key: decodeURIComponent(p.itemKey) };
}

/** 질문 문구·답 고치기(담당자가 직접 받아쓰거나 붙여넣기) */
export const PATCH = apiRoute<Ctx>(async (req, ctx) => {
  const { projectId, key } = await keyOf(ctx);
  const body = await readJson(req, Body, { maxBytes: 64 * 1024 });
  if (body.prompt !== undefined) updateItemPrompt(projectId, key, body.prompt);
  if (body.answer !== undefined) managerWriteAnswer(projectId, key, body.answer);
  return json(buildSheet(projectId));
});

export const DELETE = apiRoute<Ctx>(async (_req, ctx) => {
  const { projectId, key } = await keyOf(ctx);
  deleteItem(projectId, key);
  return json(buildSheet(projectId));
});
