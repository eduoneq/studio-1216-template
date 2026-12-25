import { apiRoute, requireId } from "@/lib/server/http";
import { requireMedia } from "@/lib/media/repo";
import { localFile } from "@/lib/server/storage";
import { serveFile } from "@/lib/server/serve-file";
import { AppError } from "@/lib/server/errors";

type Ctx = RouteContext<"/api/media/[mediaId]/audio">;

/** 전사용 16kHz mono MP3 (플레이어·브라우저 전사 입력) — HTTP Range 지원 */
const handler = apiRoute<Ctx>(async (req, ctx) => {
  const id = requireId((await ctx.params).mediaId, "녹음");
  const m = requireMedia(id);
  if (!m.audioPath) throw new AppError("AUDIO_NOT_READY", "녹음 소리가 아직 준비되지 않았어요.", { status: 409 });
  return serveFile(req, await localFile(m.audioPath), { contentType: "audio/mpeg", cacheSeconds: 3600 });
});

export const GET = handler;
export const HEAD = handler;
