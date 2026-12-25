import "server-only";
import fs from "node:fs";
import fsp from "node:fs/promises";
import { Readable } from "node:stream";
import { AppError } from "@/lib/server/errors";

/**
 * 저장된 파일 응답에 붙이는 CSP (SEC-2 심층 방어).
 * 업로드·생성된 파일은 사용자가 만든 내용이므로, 주소를 직접 열어도 문서로 실행되지 않게 한다.
 *  - sandbox (allow-scripts 없음): 스크립트·폼·팝업·최상위 이동을 모두 막는다.
 *    allow-same-origin 은 브라우저 내장 미디어·이미지 보기(<video>/<img> 문서)가 같은 주소의 파일을 읽도록 둔다
 *    — 스크립트가 없으므로 출처를 이용할 코드가 없다. (sandbox 만 쓰면 Chromium 이 영상·음성을 재생하지 못했다)
 *  - default-src 'none': 다른 자원(외부 이미지·스타일·연결)을 불러오지 못하게 한다. 미디어·이미지는 같은 출처만.
 * 앱 화면의 <video>/<img>/fetch 로 쓰는 하위 자원에는 CSP 가 적용되지 않으므로 기존 재생·파형·다운로드에는 영향이 없다.
 */
export const SERVED_FILE_CSP = "sandbox allow-same-origin; default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'self'";

/**
 * 로컬 파일을 HTTP Range 지원으로 스트리밍 (오디오/영상 탐색, 대용량 다운로드).
 * contentType 은 서버가 정한 값만 넘길 것 — 클라이언트가 보낸 MIME 을 그대로 쓰면 저장형 XSS 가 된다.
 */
export async function serveFile(
  req: Request,
  absPath: string,
  opts: { contentType: string; downloadName?: string; inline?: boolean; cacheSeconds?: number },
): Promise<Response> {
  let stat: fs.Stats;
  try {
    stat = await fsp.stat(absPath);
  } catch {
    throw new AppError("FILE_MISSING", "저장된 파일을 찾을 수 없어요.", { status: 404 });
  }
  const size = stat.size;
  const headers = new Headers({
    "Content-Type": opts.contentType,
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": SERVED_FILE_CSP,
    "Accept-Ranges": "bytes",
    "Cache-Control": opts.cacheSeconds ? `private, max-age=${opts.cacheSeconds}` : "private, no-cache",
    "Last-Modified": stat.mtime.toUTCString(),
  });
  if (opts.downloadName) {
    headers.set("Content-Disposition", contentDisposition(opts.downloadName, opts.inline ?? false));
  }

  const range = req.headers.get("range");
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (!m || (m[1] === "" && m[2] === "")) {
      return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
    }
    let start: number;
    let end: number;
    if (m[1] === "") {
      // suffix range: 마지막 N 바이트
      const n = Number(m[2]);
      start = Math.max(0, size - n);
      end = size - 1;
    } else {
      start = Number(m[1]);
      end = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1);
    }
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) {
      return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
    }
    headers.set("Content-Range", `bytes ${start}-${end}/${size}`);
    headers.set("Content-Length", String(end - start + 1));
    if (req.method === "HEAD") return new Response(null, { status: 206, headers });
    const stream = Readable.toWeb(fs.createReadStream(absPath, { start, end })) as ReadableStream<Uint8Array>;
    return new Response(stream, { status: 206, headers });
  }

  headers.set("Content-Length", String(size));
  if (req.method === "HEAD") return new Response(null, { status: 200, headers });
  const stream = Readable.toWeb(fs.createReadStream(absPath)) as ReadableStream<Uint8Array>;
  return new Response(stream, { status: 200, headers });
}

/** RFC 6266 / 5987 — 한글 파일명 지원 */
export function contentDisposition(fileName: string, inline: boolean): string {
  const type = inline ? "inline" : "attachment";
  const ascii = fileName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `${type}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}
