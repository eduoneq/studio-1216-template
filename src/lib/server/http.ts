import "server-only";
import { connection } from "next/server";
import { z, ZodError } from "zod";
import { readSessionFromCookieHeader, verifySessionValue } from "@/lib/server/auth";
import { AppError, describeError } from "@/lib/server/errors";
import { isValidId } from "@/lib/server/ids";
import { kickJobs } from "@/lib/jobs/kick";

/**
 * 모든 API 라우트의 공통 래퍼.
 *  - `connection()` 으로 요청 시점 실행을 보장 (Cache Components 에서 SQLite 조회가 빌드 시 프리렌더되지 않도록)
 *  - 접근 비밀번호가 설정된 경우 세션 확인 (proxy 는 요청 본문을 10MB 까지만 버퍼링하므로 API 는 여기서 인증)
 *  - AppError / ZodError → { error: { code, message, detail } } JSON
 */

export interface ApiErrorBody {
  error: { code: string; message: string; detail?: string | null; issues?: unknown };
}

export function json<T>(data: T, init?: ResponseInit): Response {
  return Response.json(data, init);
}

export function errorResponse(status: number, code: string, message: string, detail?: string | null, extra?: Record<string, unknown>): Response {
  const body: ApiErrorBody = { error: { code, message, ...(detail ? { detail } : {}), ...(extra ?? {}) } };
  return Response.json(body, { status });
}

type Handler<Ctx> = (req: Request, ctx: Ctx) => Promise<Response> | Response;

export function apiRoute<Ctx = unknown>(handler: Handler<Ctx>, opts: { public?: boolean } = {}) {
  return async (req: Request, ctx: Ctx): Promise<Response> => {
    await connection();
    kickJobs();
    if (!opts.public) {
      const session = readSessionFromCookieHeader(req.headers.get("cookie"));
      if (!verifySessionValue(session)) {
        return errorResponse(401, "UNAUTHORIZED", "로그인이 필요해요.");
      }
    }
    try {
      return await handler(req, ctx);
    } catch (err) {
      if (err instanceof ZodError) {
        return errorResponse(400, "VALIDATION", "입력한 값이 올바르지 않아요.", null, { issues: err.issues });
      }
      if (err instanceof AppError) {
        return errorResponse(err.status, err.code, err.message, err.detail);
      }
      const d = describeError(err);
      console.error("[api]", req.method, new URL(req.url).pathname, err);
      return errorResponse(500, d.code, d.message, process.env.NODE_ENV === "production" ? null : d.detail);
    }
  };
}

/** JSON 본문 기본 한도 (SEC-4). 라우트 핸들러에는 Next.js 의 본문 크기 제한이 없다 — 여기서 막는다. */
export const DEFAULT_JSON_MAX_BYTES = 1024 * 1024;

function formatLimit(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${Math.round((bytes / 1024 / 1024) * 10) / 10}MB` : `${Math.max(1, Math.round(bytes / 1024))}KB`;
}

function payloadTooLarge(maxBytes: number): AppError {
  return new AppError("PAYLOAD_TOO_LARGE", `보낸 내용이 너무 커요(최대 ${formatLimit(maxBytes)}).`, { status: 413 });
}

/**
 * 요청 본문을 최대 maxBytes 까지만 읽는다 (SEC-4).
 *  - Content-Length 가 한도를 넘으면 본문을 읽지 않고 413
 *  - 길이를 알리지 않는(chunked) 본문은 읽으면서 세다가 한도를 넘는 순간 스트림을 취소하고 413
 */
export async function readBodyText(req: Request, maxBytes: number): Promise<string> {
  const declared = req.headers.get("content-length");
  if (declared !== null && declared.trim() !== "") {
    const n = Number(declared);
    if (!Number.isFinite(n) || n < 0) throw new AppError("BAD_REQUEST", "보낸 요청을 읽지 못했어요.", { status: 400, detail: "Content-Length 가 올바르지 않음" });
    if (n > maxBytes) {
      await req.body?.cancel().catch(() => undefined);
      throw payloadTooLarge(maxBytes);
    }
  }
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    let chunk: ReadableStreamReadResult<Uint8Array>;
    try {
      chunk = await reader.read();
    } catch {
      throw new AppError("BAD_BODY", "보낸 내용을 끝까지 받지 못했어요. 다시 시도해 주세요.", { status: 400 });
    }
    if (chunk.done) break;
    total += chunk.value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw payloadTooLarge(maxBytes);
    }
    chunks.push(chunk.value);
  }
  const buf = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    buf.set(c, off);
    off += c.byteLength;
  }
  return new TextDecoder().decode(buf);
}

/**
 * JSON 본문을 읽고 Zod 스키마로 검증한다.
 * `maxBytes` — 본문 한도(기본 1MB). 공개 라우트(로그인)는 더 작게, 전사 저장처럼 큰 본문은 라우트에서 명시적으로 늘린다.
 */
export async function readJson<S extends z.ZodType>(req: Request, schema: S, opts: { maxBytes?: number } = {}): Promise<z.infer<S>> {
  const text = await readBodyText(req, opts.maxBytes ?? DEFAULT_JSON_MAX_BYTES);
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new AppError("BAD_JSON", "보낸 내용을 읽지 못했어요.", { status: 400, detail: "JSON 본문 해석 실패" });
  }
  return schema.parse(raw);
}

/** 동적 라우트 파라미터의 id 검증 */
export function requireId(value: string | undefined, what = "항목"): string {
  if (!isValidId(value)) throw new AppError("BAD_ID", `${what} 식별자가 올바르지 않아요.`, { status: 400 });
  return value;
}
