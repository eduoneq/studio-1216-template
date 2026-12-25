import { apiRoute, requireId } from "@/lib/server/http";
import { requireMedia } from "@/lib/media/repo";
import { mediaMimeForExt } from "@/lib/media/formats";
import { localFile } from "@/lib/server/storage";
import { serveFile } from "@/lib/server/serve-file";
import { AppError } from "@/lib/server/errors";

type Ctx = RouteContext<"/api/media/[mediaId]/file">;

/**
 * 원본 파일 (영상 재생·다운로드) — HTTP Range 지원. ?download=1 이면 첨부 다운로드.
 * 보안 (SEC-2): Content-Type 은 검증된 확장자의 고정 표에서만 정한다(클라이언트가 보낸 MIME 을 되돌려주지 않는다).
 * 분석이 끝난(ready) 파일만 inline 으로 주고, 그 밖에는 항상 첨부로 내려 준다. serveFile 이 CSP sandbox 를 붙인다.
 */
const handler = apiRoute<Ctx>(async (req, ctx) => {
  const id = requireId((await ctx.params).mediaId, "녹음");
  const m = requireMedia(id);
  if (!m.storagePath) throw new AppError("FILE_MISSING", "원본 파일이 없어요.", { status: 404 });
  const download = new URL(req.url).searchParams.get("download") === "1";
  return serveFile(req, await localFile(m.storagePath), {
    contentType: mediaMimeForExt(m.ext),
    downloadName: withExt(m.originalName, m.ext),
    inline: !download && m.status === "ready",
  });
});

/** 내려받는 파일 이름은 저장된(검증된) 확장자로 끝나게 한다 — 이름 변경으로 .html 등을 붙여도 그대로 쓰지 않는다 */
function withExt(name: string, ext: string): string {
  if (!ext) return name;
  return name.toLowerCase().endsWith(`.${ext.toLowerCase()}`) ? name : `${name}.${ext}`;
}

export const GET = handler;
export const HEAD = handler;
