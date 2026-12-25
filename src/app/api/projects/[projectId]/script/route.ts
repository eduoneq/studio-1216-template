import { apiRoute, json, readJson, requireId } from "@/lib/server/http";
import { SaveScriptSchema, getScriptResponse, saveScriptEdits, startScriptGeneration } from "@/lib/script/repo";
import type { ScriptResponse } from "@/lib/types";

type Ctx = RouteContext<"/api/projects/[projectId]/script">;

/** 원고·전달 묶음 전체: 원고(없으면 null) · 원고에 쓰는 자료 · 보내는 길 · 전달 기록 */
export const GET = apiRoute<Ctx>(async (_req, ctx) => {
  const projectId = requireId((await ctx.params).projectId, "인터뷰");
  return json<ScriptResponse>(getScriptResponse(projectId));
});

/** 원고 만들기·다시 만들기 시작 — 자료 없음 400 NO_SCRIPT_INPUT, 만드는 중 409 SCRIPT_GENERATING */
export const POST = apiRoute<Ctx>(async (_req, ctx) => {
  const projectId = requireId((await ctx.params).projectId, "인터뷰");
  startScriptGeneration(projectId);
  return json<ScriptResponse>(getScriptResponse(projectId), { status: 202 });
});

/** 담당자 저장(자동 저장)·승인 {baseVersion, shootingScript?, article?, feedback?, deliveryNote?, recipients?, approved?} — 버전 불일치 409 */
export const PATCH = apiRoute<Ctx>(async (req, ctx) => {
  const projectId = requireId((await ctx.params).projectId, "인터뷰");
  const body = await readJson(req, SaveScriptSchema);
  saveScriptEdits(projectId, body);
  return json<ScriptResponse>(getScriptResponse(projectId));
});
