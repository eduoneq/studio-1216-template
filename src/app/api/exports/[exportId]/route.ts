import { apiRoute, json, requireId } from "@/lib/server/http";
import { requireExportRow } from "@/lib/exports/repo";
import { deleteExport } from "@/lib/exports/service";
import { localFile } from "@/lib/server/storage";
import { serveFile } from "@/lib/server/serve-file";

type Ctx = RouteContext<"/api/exports/[exportId]">;

/** 보관 문서 내려받기 — 첨부 파일(한글 파일명), HTTP Range 지원 */
const download = apiRoute<Ctx>(async (req, ctx) => {
  const id = requireId((await ctx.params).exportId, "내보낸 파일");
  const row = requireExportRow(id);
  return serveFile(req, await localFile(row.storagePath), { contentType: row.mimeType, downloadName: row.fileName, inline: false });
});

export const GET = download;
export const HEAD = download;

/** 보관 문서 삭제 (파일 + 기록) */
export const DELETE = apiRoute<Ctx>(async (_req, ctx) => {
  const id = requireId((await ctx.params).exportId, "내보낸 파일");
  await deleteExport(id);
  return json({ ok: true });
});
