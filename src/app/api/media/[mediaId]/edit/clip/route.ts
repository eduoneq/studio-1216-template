import { z } from "zod";
import { apiRoute, json, readJson, requireId } from "@/lib/server/http";
import { createHighlightClip } from "@/lib/media/edit/service";

type Ctx = RouteContext<"/api/media/[mediaId]/edit/clip">;

const Body = z.object({ highlightId: z.string().min(1).max(40), output: z.enum(["audio", "video"]) });

/** 숏폼 후보 한 구간을 음성(M4A)·영상(MP4)으로 — 작업(media_cut, 종류 clip). 숏폼 후보 승인 뒤에만. 201 { job } */
export const POST = apiRoute<Ctx>(async (req, ctx) => {
  const id = requireId((await ctx.params).mediaId, "녹음");
  const body = await readJson(req, Body, { maxBytes: 1024 });
  return json(createHighlightClip(id, body), { status: 201 });
});
