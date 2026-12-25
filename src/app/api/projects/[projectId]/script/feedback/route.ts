import { z } from "zod";
import { apiRoute, json, readJson, requireId } from "@/lib/server/http";
import { getScriptResponse, startScriptFeedback } from "@/lib/script/repo";
import { FEEDBACK_MAX_CHARS } from "@/lib/script/shared";
import type { ScriptResponse } from "@/lib/types";

type Ctx = RouteContext<"/api/projects/[projectId]/script/feedback">;

const Body = z.object({ baseVersion: z.number().int().min(1), feedback: z.string().min(1).max(FEEDBACK_MAX_CHARS) });

/** 피드백 반영해서 고치기 — AI 연결 필요(데모 400 AI_NOT_CONFIGURED), 버전 불일치 409 */
export const POST = apiRoute<Ctx>(async (req, ctx) => {
  const projectId = requireId((await ctx.params).projectId, "인터뷰");
  const body = await readJson(req, Body);
  startScriptFeedback(projectId, body);
  return json<ScriptResponse>(getScriptResponse(projectId), { status: 202 });
});
