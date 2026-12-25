import "server-only";
import { AppError } from "@/lib/server/errors";
import { googleEnv } from "@/lib/google/env";
import { GOOGLE_MESSAGES, googleAppError, googleNetworkError, parseGoogleError, retryAfterSeconds, type GoogleService } from "@/lib/google/errors";
import { refreshAccessToken } from "@/lib/google/oauth";
import { getGoogleAccount, markGoogleReconnect } from "@/lib/google/repo";
import { GoogleSecretError, unseal } from "@/lib/google/secret";
import type { GoogleAccountRow } from "@/lib/db/schema";

/**
 * 연결된 계정으로 구글 API 를 부른다.
 *  - access token 은 저장하지 않고 서버 메모리에만 잠깐 둔다(만료 1분 전까지). Vercel 인스턴스마다 새로 받아도 된다
 *    — 새로 받는 것은 access token 뿐이고 refresh token 수(계정·클라이언트당 100개 한도)는 늘지 않는다.
 *  - 401 이면 한 번만 새 access token 으로 다시 부른다. 그래도 401·invalid_grant 면 '다시 연결 필요'로 표시한다.
 */

interface TokenCache {
  stamp: string;
  token: string;
  expiresAt: number;
}

const g = globalThis as unknown as { __studioGoogleToken?: TokenCache | null };

function stampOf(row: GoogleAccountRow): string {
  return `${row.connectedAt}:${row.refreshTokenEnc.slice(-16)}`;
}

export function clearGoogleTokenCache(): void {
  g.__studioGoogleToken = null;
}

export function requireConnectedAccount(): GoogleAccountRow {
  if (!googleEnv().configured) throw new AppError("GOOGLE_NOT_CONFIGURED", GOOGLE_MESSAGES.notConfigured, { status: 503 });
  const row = getGoogleAccount();
  if (!row) throw new AppError("GOOGLE_NOT_CONNECTED", GOOGLE_MESSAGES.notConnected, { status: 409 });
  if (row.status === "reconnect") {
    throw new AppError(row.problemCode === "GOOGLE_KEY_CHANGED" ? "GOOGLE_KEY_CHANGED" : "GOOGLE_RECONNECT", row.problemMessage ?? GOOGLE_MESSAGES.reconnect, { status: 401 });
  }
  return row;
}

/** 지금 쓸 access token. force=true 면 캐시를 버리고 새로 받는다 */
export async function getAccessToken(opts: { force?: boolean } = {}): Promise<string> {
  const row = requireConnectedAccount();
  const stamp = stampOf(row);
  const cached = g.__studioGoogleToken;
  if (!opts.force && cached && cached.stamp === stamp && cached.expiresAt - 60_000 > Date.now()) return cached.token;

  let refresh: string;
  try {
    refresh = unseal(row.refreshTokenEnc, "refresh-token");
  } catch (err) {
    if (err instanceof GoogleSecretError) {
      markGoogleReconnect("GOOGLE_KEY_CHANGED", GOOGLE_MESSAGES.keyChanged);
      throw new AppError("GOOGLE_KEY_CHANGED", GOOGLE_MESSAGES.keyChanged, { status: 401, detail: err.reason });
    }
    throw err;
  }
  try {
    const t = await refreshAccessToken(refresh);
    g.__studioGoogleToken = { stamp, token: t.accessToken, expiresAt: Date.now() + t.expiresInSec * 1000 };
    return t.accessToken;
  } catch (err) {
    if (err instanceof AppError && (err.code === "GOOGLE_RECONNECT" || err.code === "GOOGLE_NOT_CONFIGURED")) {
      if (err.code === "GOOGLE_RECONNECT") markGoogleReconnect("GOOGLE_RECONNECT", GOOGLE_MESSAGES.reconnect);
      clearGoogleTokenCache();
    }
    throw err;
  }
}

export interface GoogleFetchInit {
  method?: string;
  headers?: Record<string, string>;
  body?: BodyInit;
  timeoutMs: number;
  /** 이 시각(epoch ms)을 넘기지 않게 시간 한도를 줄인다 */
  deadline?: number;
}

/** 구글 API 호출. 실패하면 원인별 AppError 를 던진다 */
export async function googleFetch(service: GoogleService, url: string, init: GoogleFetchInit): Promise<Response> {
  const attempt = async (token: string): Promise<Response> => {
    const left = init.deadline ? init.deadline - Date.now() : Infinity;
    if (left <= 0) throw googleNetworkError(service, Object.assign(new Error("deadline"), { name: "TimeoutError" }));
    try {
      return await fetch(url, {
        method: init.method ?? "GET",
        headers: { ...(init.headers ?? {}), authorization: `Bearer ${token}` },
        body: init.body,
        signal: AbortSignal.timeout(Math.max(1000, Math.min(init.timeoutMs, left))),
        cache: "no-store",
      });
    } catch (err) {
      throw googleNetworkError(service, err);
    }
  };

  let res = await attempt(await getAccessToken());
  if (res.status === 401) {
    clearGoogleTokenCache();
    res = await attempt(await getAccessToken({ force: true }));
  }
  if (res.ok) return res;
  const parsed = parseGoogleError(res.status, await res.text());
  const err = googleAppError(service, parsed, retryAfterSeconds(res));
  if (err.code === "GOOGLE_RECONNECT") {
    markGoogleReconnect("GOOGLE_RECONNECT", GOOGLE_MESSAGES.reconnect);
    clearGoogleTokenCache();
  }
  throw Object.assign(err, { googleReasons: parsed.reasons, googleStatus: parsed.httpStatus });
}

/** googleFetch 가 던진 오류의 구글 사유 코드(공유 다시 시도 판단용) */
export function googleReasonsOf(err: unknown): { status: number | null; reasons: string[] } {
  const e = err as { googleReasons?: string[]; googleStatus?: number } | null;
  return { status: e?.googleStatus ?? null, reasons: e?.googleReasons ?? [] };
}
