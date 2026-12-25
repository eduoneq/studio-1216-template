import { apiRoute, errorResponse } from "@/lib/server/http";
import { AppError } from "@/lib/server/errors";
import { localFile } from "@/lib/server/storage";
import { serveFile } from "@/lib/server/serve-file";
import { SHARE_RESPONSE_HEADERS } from "@/lib/share/catalog";
import { recordShareDownload, resolveShareToken, shareMediaKind } from "@/lib/share/service";

type Ctx = RouteContext<"/api/s/[token]">;

function gone(): Response {
  const res = errorResponse(404, "SHARE_GONE", "링크가 만료됐거나 끊겼어요.");
  for (const [k, v] of Object.entries(SHARE_RESPONSE_HEADERS)) res.headers.set(k, v);
  return res;
}

/**
 * 공유 링크 내려받기 (로그인 없음). 기존 serveFile 로 Range 를 지원한다.
 *  - ?inline=1: 음성·영상 재생용(그 밖의 형식은 항상 첨부). 재생·이어 받기는 내려받기 수에 넣지 않는다
 *  - 없는·만료된·끊긴 토큰, 지워진 파일은 모두 같은 404
 */
const download = apiRoute<Ctx>(
  async (req, ctx) => {
    const token = (await ctx.params).token;
    const found = resolveShareToken(token);
    if (!found) return gone();
    const { link, exp } = found;
    const url = new URL(req.url);
    const inline = url.searchParams.get("inline") === "1" && shareMediaKind(exp.mimeType) !== null;
    let res: Response;
    try {
      res = await serveFile(req, await localFile(exp.storagePath), { contentType: exp.mimeType, downloadName: exp.fileName, inline });
    } catch (err) {
      if (err instanceof AppError && err.code === "FILE_MISSING") return gone();
      throw err;
    }
    for (const [k, v] of Object.entries(SHARE_RESPONSE_HEADERS)) res.headers.set(k, v);
    const range = req.headers.get("range");
    const fromStart = !range || /^bytes=0-/.test(range.trim());
    if (req.method === "GET" && !inline && fromStart && res.status < 300) recordShareDownload(link.id);
    return res;
  },
  { public: true },
);

export const GET = download;
export const HEAD = download;
