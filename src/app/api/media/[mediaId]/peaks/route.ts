import fsp from "node:fs/promises";
import { apiRoute, json, requireId } from "@/lib/server/http";
import { requireMedia } from "@/lib/media/repo";
import { localFile } from "@/lib/server/storage";

type Ctx = RouteContext<"/api/media/[mediaId]/peaks">;

/** 파형 피크 { peaks: number[], durationMs } — 없으면 { peaks: null } */
export const GET = apiRoute<Ctx>(async (_req, ctx) => {
  const id = requireId((await ctx.params).mediaId, "녹음");
  const m = requireMedia(id);
  if (!m.peaksPath) return json({ peaks: null, durationMs: m.durationMs });
  try {
    const data = JSON.parse(await fsp.readFile(await localFile(m.peaksPath), "utf8")) as { peaks: number[]; durationMs: number };
    return json(data, { headers: { "Cache-Control": "private, max-age=3600" } });
  } catch {
    return json({ peaks: null, durationMs: m.durationMs });
  }
});
