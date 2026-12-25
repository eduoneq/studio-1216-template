import { z } from "zod";
import { apiRoute, json, readJson, requireId } from "@/lib/server/http";
import { updateEditLines } from "@/lib/media/edit/repo";
import { getEditState } from "@/lib/media/edit/service";

type Ctx = RouteContext<"/api/media/[mediaId]/edit/lines">;

const Body = z.object({
  changes: z.array(z.object({ id: z.string().min(1).max(100), cut: z.boolean() })).max(5000).optional(),
  clearAll: z.boolean().optional(),
});

/** 줄 유지/삭제 바꾸기 · 삭제 표시 모두 해제 — 바뀌면 컷 승인이 풀린다 */
export const PATCH = apiRoute<Ctx>(async (req, ctx) => {
  const id = requireId((await ctx.params).mediaId, "녹음");
  const body = await readJson(req, Body, { maxBytes: 512 * 1024 });
  updateEditLines(id, body);
  return json(getEditState(id));
});
