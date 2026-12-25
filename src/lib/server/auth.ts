import "server-only";
import crypto from "node:crypto";
import net from "node:net";
import { getConfig } from "@/lib/server/config";

/**
 * 선택적 접근 비밀번호 (STUDIO_PASSWORD).
 * 설정되지 않으면 인증 없이 동작한다(로컬 개발). 배포 시에는 반드시 설정할 것.
 *
 * 세션 쿠키: `<expiresAtMs>.<base64url(HMAC-SHA256(expiresAtMs))>`
 * 비밀키: STUDIO_SESSION_SECRET 또는 비밀번호에서 파생 → 비밀번호를 바꾸면 기존 세션이 모두 무효화된다.
 */

export const SESSION_COOKIE = "studio1216_session";
export const SESSION_MAX_AGE_SEC = 60 * 60 * 24 * 30;

function secretKey(): Buffer | null {
  const { auth } = getConfig();
  if (!auth.enabled || !auth.password) return null;
  const base = auth.sessionSecret ?? `studio1216:${auth.password}`;
  return crypto.createHash("sha256").update(base).digest();
}

function sign(payload: string, key: Buffer): string {
  return crypto.createHmac("sha256", key).update(payload).digest("base64url");
}

export function isAuthEnabled(): boolean {
  return getConfig().auth.enabled;
}

export function createSessionValue(now = Date.now()): string {
  const key = secretKey();
  if (!key) return "";
  const exp = String(now + SESSION_MAX_AGE_SEC * 1000);
  return `${exp}.${sign(exp, key)}`;
}

export function verifySessionValue(value: string | undefined | null, now = Date.now()): boolean {
  const key = secretKey();
  if (!key) return true; // 인증 비활성화
  if (!value) return false;
  const dot = value.indexOf(".");
  if (dot <= 0) return false;
  const exp = value.slice(0, dot);
  const mac = value.slice(dot + 1);
  const expMs = Number(exp);
  if (!Number.isFinite(expMs) || expMs < now) return false;
  const expected = sign(exp, key);
  const a = Buffer.from(mac);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function checkPassword(input: string): boolean {
  const { auth } = getConfig();
  if (!auth.enabled || !auth.password) return true;
  const a = crypto.createHash("sha256").update(input).digest();
  const b = crypto.createHash("sha256").update(auth.password).digest();
  return crypto.timingSafeEqual(a, b);
}

/** 쿠키 헤더 문자열에서 세션 값 추출 */
export function readSessionFromCookieHeader(cookieHeader: string | null): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === SESSION_COOKIE) return decodeURIComponent(rest.join("="));
  }
  return null;
}

// ── 로그인 시도 제한 (SEC-3) ──
//
// 프로세스 메모리 기준. 두 겹으로 막는다.
//  1) 접속 주소별: 15분에 10번
//  2) 전체: 15분에 50번 — 주소를 바꿔 가며 시도해도(봇넷·X-Forwarded-For 위조) 전체 시도 수가 묶인다
// 접속 주소는 TRUSTED_PROXY_HOPS(앞단 프록시 수, 기본 0)만큼만 X-Forwarded-For 를 믿는다.
//  - 0: 앱이 직접 노출 → 클라이언트가 보낸 X-Forwarded-For/X-Real-IP 는 위조할 수 있으므로 쓰지 않고, 모든 요청을 한 묶음으로 센다
//       (Next.js 라우트는 소켓 주소를 알려 주지 않는다. Next 는 헤더가 없을 때만 소켓 주소로 채운다)
//  - N: 프록시 N대가 각자 받은 연결 주소를 뒤에 붙인다 → 오른쪽에서 N번째가 실제 클라이언트
// 시도는 들어올 때 센다(동시에 많이 보내도 한도를 넘지 못하게). 성공하면 그 주소의 기록을 지우고 전체 수에서도 뺀다.

export const LOGIN_WINDOW_MS = 15 * 60 * 1000;
export const LOGIN_MAX_PER_CLIENT = 10;
export const LOGIN_MAX_GLOBAL = 50;
/** 주소별 기록 최대 개수 — 넘으면 만료된 것부터, 그래도 많으면 오래된 것부터 지운다 */
export const LOGIN_MAX_TRACKED_CLIENTS = 5000;

const attempts = new Map<string, { count: number; resetAt: number }>();
let globalWindow = { count: 0, resetAt: 0 };

/**
 * 앞단 신뢰 프록시 수 (TRUSTED_PROXY_HOPS, 0~10). config.ts 를 거치지 않고 여기서 읽는다.
 * 비우면 0, 단 Vercel 에서는 1 — 플랫폼이 X-Forwarded-For 를 접속한 주소 하나로 덮어쓴다(위조 방지, Vercel 문서 'Request headers').
 * 0 이면 모든 로그인 시도를 한 묶음으로 세서, 한 사람이 10번 틀리면 다른 담당자도 15분 동안 로그인하지 못한다.
 */
export function trustedProxyHops(): number {
  const raw = process.env.TRUSTED_PROXY_HOPS?.trim();
  if (!raw) return process.env.VERCEL ? 1 : 0;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? Math.min(n, 10) : 0;
}

function normalizeIp(value: string): string | null {
  let v = value.trim().toLowerCase();
  if (v.startsWith("[")) v = v.slice(1, v.indexOf("]") > 0 ? v.indexOf("]") : undefined);
  else if (/^\d{1,3}(\.\d{1,3}){3}:\d+$/.test(v)) v = v.slice(0, v.lastIndexOf(":"));
  if (v.startsWith("::ffff:") && net.isIPv4(v.slice(7))) v = v.slice(7);
  return net.isIP(v) ? v : null;
}

/**
 * 로그인 시도 제한에 쓰는 클라이언트 키.
 * hops = 0 이면 헤더를 믿지 않으므로 항상 "direct" (전체가 한 묶음).
 * hops = N 이면 X-Forwarded-For 의 오른쪽에서 N번째 주소. 목록이 N개보다 짧으면(프록시를 거치지 않은 요청) "untrusted".
 */
export function loginClientKey(headers: Headers, hops = trustedProxyHops()): string {
  if (hops <= 0) return "direct";
  const list = (headers.get("x-forwarded-for") ?? "")
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  if (list.length < hops) return "untrusted";
  const ip = normalizeIp(list[list.length - hops]!);
  return ip ? `ip:${ip}` : "untrusted";
}

function pruneAttempts(now: number): void {
  if (attempts.size < LOGIN_MAX_TRACKED_CLIENTS) return;
  for (const [k, v] of attempts) if (v.resetAt <= now) attempts.delete(k);
  // 그래도 많으면 오래된(먼저 들어온) 것부터
  for (const k of attempts.keys()) {
    if (attempts.size < LOGIN_MAX_TRACKED_CLIENTS) break;
    attempts.delete(k);
  }
}

/**
 * 로그인 시도를 하나 센다. 한도를 넘었으면 세지 않고 { allowed: false } 를 돌려준다.
 * scope — 어느 한도에 걸렸는지 ("client" 주소별 / "global" 전체)
 */
export function registerLoginAttempt(key: string, now = Date.now()): { allowed: boolean; retryAfterSec: number; scope?: "client" | "global" } {
  if (globalWindow.resetAt <= now) globalWindow = { count: 0, resetAt: now + LOGIN_WINDOW_MS };
  let entry = attempts.get(key);
  if (entry && entry.resetAt <= now) {
    attempts.delete(key);
    entry = undefined;
  }
  if (entry && entry.count >= LOGIN_MAX_PER_CLIENT) {
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)), scope: "client" };
  }
  if (globalWindow.count >= LOGIN_MAX_GLOBAL) {
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((globalWindow.resetAt - now) / 1000)), scope: "global" };
  }
  if (!entry) {
    pruneAttempts(now);
    entry = { count: 0, resetAt: now + LOGIN_WINDOW_MS };
    attempts.set(key, entry);
  }
  entry.count += 1;
  globalWindow.count += 1;
  return { allowed: true, retryAfterSec: 0 };
}

/** 로그인 성공: 그 주소의 기록을 지우고, 전체 실패 수에서 이번 시도를 뺀다 */
export function clearLoginAttempts(key: string): void {
  attempts.delete(key);
  globalWindow.count = Math.max(0, globalWindow.count - 1);
}

/** 테스트 전용 */
export function resetLoginAttemptsForTests(): void {
  attempts.clear();
  globalWindow = { count: 0, resetAt: 0 };
}

export function trackedLoginClientsForTests(): number {
  return attempts.size;
}
