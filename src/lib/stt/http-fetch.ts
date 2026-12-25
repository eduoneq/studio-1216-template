import "server-only";
import http from "node:http";
import https from "node:https";
import zlib from "node:zlib";

/**
 * STT 요청 전용 fetch (node:http/https).
 *
 * Node 내장 fetch(undici)는 응답 헤더·본문 대기 시간이 기본 300초로 고정되어 있어,
 * CPU 로 도는 자체 호스팅 Whisper 처럼 한 구간 처리에 5분 이상 걸리면 STT_TIMEOUT_SEC 와 무관하게 끊긴다.
 * 이 구현은 시간 제한을 OpenAI SDK 의 timeout(AbortSignal)에만 맡긴다.
 */
export async function sttFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const req = new Request(input, init);
  const url = new URL(req.url);
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new TypeError(`지원하지 않는 프로토콜: ${url.protocol}`);
  const body = req.body ? Buffer.from(await req.arrayBuffer()) : null;
  const headers: Record<string, string> = {};
  req.headers.forEach((v, k) => {
    headers[k] = v;
  });
  if (body) headers["content-length"] = String(body.length);
  headers["accept-encoding"] ??= "gzip, deflate, br";
  const signal = init?.signal ?? undefined;

  return new Promise<Response>((resolve, reject) => {
    if (signal?.aborted) {
      reject(Object.assign(new Error("This operation was aborted"), { name: "AbortError" }));
      return;
    }
    const mod = url.protocol === "https:" ? https : http;
    const r = mod.request(url, { method: req.method, headers, signal }, (res) => {
      const chunks: Buffer[] = [];
      let stream: NodeJS.ReadableStream = res;
      const enc = String(res.headers["content-encoding"] ?? "").toLowerCase();
      if (enc === "gzip" || enc === "x-gzip") stream = res.pipe(zlib.createGunzip());
      else if (enc === "deflate") stream = res.pipe(zlib.createInflate());
      else if (enc === "br") stream = res.pipe(zlib.createBrotliDecompress());
      stream.on("data", (c: Buffer) => chunks.push(c));
      stream.on("error", reject);
      stream.on("end", () => {
        const h = new Headers();
        for (const [k, v] of Object.entries(res.headers)) {
          if (v === undefined || k === "content-encoding" || k === "content-length") continue;
          if (Array.isArray(v)) for (const item of v) h.append(k, item);
          else h.set(k, String(v));
        }
        const status = res.statusCode ?? 502;
        const noBody = status === 204 || status === 304;
        resolve(new Response(noBody ? null : Buffer.concat(chunks), { status, statusText: res.statusMessage ?? "", headers: h }));
      });
    });
    r.on("error", reject);
    r.end(body ?? undefined);
  });
}
