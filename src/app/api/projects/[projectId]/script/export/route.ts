import { z } from "zod";
import { apiRoute, json, readJson, requireId } from "@/lib/server/http";
import { createScriptExport } from "@/lib/script/export";

type Ctx = RouteContext<"/api/projects/[projectId]/script/export">;

const Body = z.object({ part: z.enum(["both", "shooting", "article"]).default("both"), format: z.enum(["docx", "md", "txt"]).default("docx") });

/** 승인한 원고 내려받기 → 내보낸 파일 기록 (응답의 downloadUrl 로 내려받는다). 승인 전 400 SCRIPT_NOT_APPROVED */
export const POST = apiRoute<Ctx>(async (req, ctx) => {
  const projectId = requireId((await ctx.params).projectId, "인터뷰");
  const body = await readJson(req, Body);
  const created = await createScriptExport(projectId, body);
  return json({ export: created }, { status: 201 });
});
