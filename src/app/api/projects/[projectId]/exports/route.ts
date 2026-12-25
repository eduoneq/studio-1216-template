import { z } from "zod";
import { apiRoute, json, readJson, requireId } from "@/lib/server/http";
import { requireProject } from "@/lib/projects/repo";
import { createExport, listExports } from "@/lib/exports/service";
import { getExportAvailability } from "@/lib/exports/repo";
import type { ExportScope } from "@/lib/types";
import { EXPORT_SCOPES, type ExportListResponse } from "@/lib/exports/catalog";

type Ctx = RouteContext<"/api/projects/[projectId]/exports">;

const CreateBody = z.object({
  scope: z.enum(EXPORT_SCOPES as [ExportScope, ...ExportScope[]]),
  format: z.enum(["txt", "srt", "vtt", "md", "docx", "json"]),
  mediaId: z.string().max(40).nullable().optional(),
  options: z
    .object({
      timestamps: z.boolean().optional(),
      speakers: z.boolean().optional(),
      includeTranscript: z.boolean().optional(),
    })
    .optional(),
});

/** 보관 문서 목록(최신순) + 지금 내보낼 수 있는 데이터 (S12-F06) */
export const GET = apiRoute<Ctx>(async (_req, ctx) => {
  const projectId = requireId((await ctx.params).projectId, "인터뷰");
  requireProject(projectId);
  const body: ExportListResponse = { exports: listExports(projectId), available: getExportAvailability(projectId) };
  return json(body);
});

/** 문서 만들기 → 파일 저장 + 보관함 기록. 응답의 downloadUrl 로 내려받는다 */
export const POST = apiRoute<Ctx>(async (req, ctx) => {
  const projectId = requireId((await ctx.params).projectId, "인터뷰");
  const body = await readJson(req, CreateBody);
  const created = await createExport({ projectId, scope: body.scope, format: body.format, mediaId: body.mediaId ?? null, options: body.options ?? null });
  return json({ export: created }, { status: 201 });
});
