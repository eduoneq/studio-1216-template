import { z } from "zod";
import { apiRoute, json, readJson, requireId } from "@/lib/server/http";
import { saveSettings } from "@/lib/pre-interview/repo";
import { buildSheet } from "@/lib/pre-interview/sheet";

type Ctx = RouteContext<"/api/projects/[projectId]/pre-interview">;

const Settings = z.object({ followupEnabled: z.boolean().optional(), followupMax: z.number().int().min(1).max(5).optional() });

/** 사전 인터뷰 묶음 — 질문·답·링크·진행 단계·노트 */
export const GET = apiRoute<Ctx>(async (_req, ctx) => {
  const projectId = requireId((await ctx.params).projectId, "인터뷰");
  return json(buildSheet(projectId));
});

/** 설정 — AI 꼬리 질문 자동 넣기·최대 개수 */
export const PUT = apiRoute<Ctx>(async (req, ctx) => {
  const projectId = requireId((await ctx.params).projectId, "인터뷰");
  const body = await readJson(req, Settings);
  saveSettings(projectId, body);
  return json(buildSheet(projectId));
});
