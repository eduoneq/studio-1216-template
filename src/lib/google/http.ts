import "server-only";
import { readSessionFromCookieHeader, verifySessionValue } from "@/lib/server/auth";
import { GOOGLE_CONNECT_PATH } from "@/lib/google/catalog";
import { OAUTH_COOKIE, OAUTH_COOKIE_PATH } from "@/lib/google/service";

/** 연결 시작·콜백 라우트(브라우저가 직접 여는 주소)용 도우미 — JSON 대신 화면 주소로 돌려보낸다 */

export function isSecureRequest(req: Request): boolean {
  return new URL(req.url).protocol === "https:" || req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() === "https";
}

/**
 * 브라우저가 연 주소의 origin. Next 는 req.url 의 호스트를 바꿔 둘 수 있어(127.0.0.1 → localhost) Host 헤더를 먼저 본다.
 * 연결 쿠키는 호스트마다 따로라, 구글이 돌려보내는 주소의 호스트가 연결을 시작한 호스트와 같아야 한다.
 * (운영은 GOOGLE_REDIRECT_URI 로 고정하는 것을 권한다 — 구글은 등록한 리디렉션 URI 만 받는다)
 */
export function requestOrigin(req: Request): string {
  const host = req.headers.get("x-forwarded-host")?.split(",")[0]?.trim() || req.headers.get("host");
  if (!host || !/^[A-Za-z0-9.-]+(:\d+)?$|^\[[0-9a-fA-F:]+\](:\d+)?$/.test(host)) return new URL(req.url).origin;
  return `${isSecureRequest(req) ? "https" : "http"}://${host}`;
}

export function isLoggedIn(req: Request): boolean {
  return verifySessionValue(readSessionFromCookieHeader(req.headers.get("cookie")));
}

/** 앱 안 화면으로 보낸다 — 상대 주소라 연 호스트 그대로 돌아간다 */
export function redirectTo(_req: Request, pathAndQuery: string, cookies: string[] = []): Response {
  if (!pathAndQuery.startsWith("/") || pathAndQuery.startsWith("//")) throw new Error("redirectTo: app path only");
  const res = new Response(null, { status: 303, headers: { location: pathAndQuery, "cache-control": "no-store" } });
  for (const c of cookies) res.headers.append("set-cookie", c);
  return res;
}

export function loginRedirect(req: Request): Response {
  return redirectTo(req, `/login?next=${encodeURIComponent(GOOGLE_CONNECT_PATH)}`, [clearOauthCookie(req)]);
}

export function oauthCookie(req: Request, value: string): string {
  return `${OAUTH_COOKIE}=${value}; Path=${OAUTH_COOKIE_PATH}; HttpOnly; SameSite=Lax; Max-Age=600${isSecureRequest(req) ? "; Secure" : ""}`;
}

export function clearOauthCookie(req: Request): string {
  return `${OAUTH_COOKIE}=; Path=${OAUTH_COOKIE_PATH}; HttpOnly; SameSite=Lax; Max-Age=0${isSecureRequest(req) ? "; Secure" : ""}`;
}

export function readOauthCookie(req: Request): string | null {
  const header = req.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === OAUTH_COOKIE) return rest.join("=") || null;
  }
  return null;
}
