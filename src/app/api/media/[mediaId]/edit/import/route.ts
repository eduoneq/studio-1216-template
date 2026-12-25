import { z } from "zod";
import { apiRoute, json, readJson, requireId } from "@/lib/server/http";
import { MAX_IMPORT_CHARS } from "@/lib/media/edit/model";
import { importEditLines } from "@/lib/media/edit/repo";
import { getEditState } from "@/lib/media/edit/service";

type Ctx = RouteContext<"/api/media/[mediaId]/edit/import">;

const Body = z.object({
  from: z.enum(["transcript", "text"]),
  text: z.string().max(MAX_IMPORT_CHARS).optional(),
  fileName: z.string().max(200).nullish(),
});

/**
 * 자막·텍스트 불러오기 (SRT·VTT·Whisper·클로바노트·시간 붙은 텍스트) 또는 전사문에서 다시 불러오기.
 * 지금 목록을 바꾸고, 컷 승인은 풀린다. { state, message }
 */
export const POST = apiRoute<Ctx>(async (req, ctx) => {
  const id = requireId((await ctx.params).mediaId, "녹음");
  const body = await readJson(req, Body, { maxBytes: MAX_IMPORT_CHARS * 4 + 4096 });
  const { message } = importEditLines(id, body);
  return json({ state: getEditState(id), message });
});
