import { z } from "zod";
import { apiRoute, json, readJson, requireId } from "@/lib/server/http";
import { MAX_SCRIPT_CHARS } from "@/lib/media/edit/model";
import { saveEditScripts } from "@/lib/media/edit/repo";
import { getEditState } from "@/lib/media/edit/service";

type Ctx = RouteContext<"/api/media/[mediaId]/edit/scripts">;

const Body = z.object({
  baseVersion: z.number().int().min(0),
  scripts: z.object({
    blog: z.string().max(MAX_SCRIPT_CHARS).optional(),
    newsletter: z.string().max(MAX_SCRIPT_CHARS).optional(),
    thread: z.string().max(MAX_SCRIPT_CHARS).optional(),
  }),
});

/** 텍스트 원고 저장 — 다른 곳에서 먼저 저장했으면 409 VERSION_CONFLICT, 저장하면 원고 승인이 풀린다 */
export const PATCH = apiRoute<Ctx>(async (req, ctx) => {
  const id = requireId((await ctx.params).mediaId, "녹음");
  const body = await readJson(req, Body, { maxBytes: MAX_SCRIPT_CHARS * 3 * 4 + 4096 });
  saveEditScripts(id, body);
  return json(getEditState(id));
});
