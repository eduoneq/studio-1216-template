import { z } from "zod";
import { apiRoute, readJson, requireId } from "@/lib/server/http";
import { contentDisposition } from "@/lib/server/serve-file";
import { prepareExportsZip } from "@/lib/share/zip";

type Ctx = RouteContext<"/api/projects/[projectId]/exports/zip">;

const ZipBody = z.object({ exportIds: z.array(z.string().max(40)).min(1).max(50) });

export const maxDuration = 300;

/** 묶어 받기 — 고른 내보낸 파일을 ZIP 하나로 (스트리밍) */
export const POST = apiRoute<Ctx>(async (req, ctx) => {
  const projectId = requireId((await ctx.params).projectId, "인터뷰");
  const body = await readJson(req, ZipBody, { maxBytes: 16 * 1024 });
  const zip = await prepareExportsZip(projectId, body.exportIds);
  return new Response(zip.stream, {
    status: 200,
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": contentDisposition(zip.fileName, false),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Zip-Files": String(zip.count),
    },
  });
});
