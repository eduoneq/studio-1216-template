import { apiRoute, json, requireId } from "@/lib/server/http";
import { retryProcessing } from "@/lib/media/upload";
import { toMediaDTO } from "@/lib/media/repo";

type Ctx = RouteContext<"/api/media/[mediaId]/retry">;

/** 분석·오디오 추출 단계에서 실패한 파일을 다시 처리 */
export const POST = apiRoute<Ctx>(async (_req, ctx) => {
  const id = requireId((await ctx.params).mediaId, "녹음");
  return json({ media: toMediaDTO(retryProcessing(id)) });
});
