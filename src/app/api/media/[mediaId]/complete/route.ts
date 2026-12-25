import { apiRoute, json, requireId } from "@/lib/server/http";
import { acceptRemoteUpload } from "@/lib/media/upload";
import { toMediaDTO } from "@/lib/media/repo";
import type { SttProviderId } from "@/lib/types";

type Ctx = RouteContext<"/api/media/[mediaId]/complete">;

export const maxDuration = 300;

/**
 * Blob 직접 업로드가 끝난 뒤 분석 작업을 시작한다.
 * ?autoTranscribe=1&provider=openai|demo&language=ko
 */
export const POST = apiRoute<Ctx>(async (req, ctx) => {
  const id = requireId((await ctx.params).mediaId, "녹음");
  const url = new URL(req.url);
  let bytes = 0;
  try {
    const body = (await req.json()) as { size?: unknown };
    if (typeof body?.size === "number" && Number.isFinite(body.size)) bytes = body.size;
  } catch {
    /* 본문 없음 */
  }
  const provider = url.searchParams.get("provider");
  const row = await acceptRemoteUpload(id, {
    bytes,
    autoTranscribe: url.searchParams.get("autoTranscribe") === "1",
    provider: provider === "openai" || provider === "demo" || provider === "browser" ? (provider as SttProviderId) : undefined,
    language: url.searchParams.get("language")?.slice(0, 10) || undefined,
  });
  return json({ media: toMediaDTO(row) });
});
