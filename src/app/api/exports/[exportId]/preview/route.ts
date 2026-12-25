import { apiRoute, json, requireId } from "@/lib/server/http";
import { readExportPreview } from "@/lib/exports/service";

type Ctx = RouteContext<"/api/exports/[exportId]/preview">;

/** 앱 안에서 다시 열기 — 텍스트 형식만 { format, content } (DOCX 는 409) */
export const GET = apiRoute<Ctx>(async (_req, ctx) => {
  const id = requireId((await ctx.params).exportId, "내보낸 파일");
  return json(await readExportPreview(id));
});
