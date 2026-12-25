import { apiRoute, json, requireId } from "@/lib/server/http";
import { receiveUpload } from "@/lib/media/upload";
import { toMediaDTO } from "@/lib/media/repo";
import type { SttProviderId } from "@/lib/types";

type Ctx = RouteContext<"/api/media/[mediaId]/upload">;

/**
 * 원본 바이트 업로드 (PUT, 요청 본문 = 파일 그대로).
 * ?autoTranscribe=1&provider=openai|demo&language=ko — 처리 완료 후 자동 전사
 */
export const PUT = apiRoute<Ctx>(async (req, ctx) => {
  const id = requireId((await ctx.params).mediaId, "녹음");
  const url = new URL(req.url);
  const len = req.headers.get("content-length");
  const provider = url.searchParams.get("provider");
  const row = await receiveUpload(id, req.body, {
    contentLength: len ? Number(len) : null,
    autoTranscribe: url.searchParams.get("autoTranscribe") === "1",
    provider: provider === "openai" || provider === "demo" || provider === "browser" ? (provider as SttProviderId) : undefined,
    language: url.searchParams.get("language")?.slice(0, 10) || undefined,
  });
  return json({ media: toMediaDTO(row) });
});
