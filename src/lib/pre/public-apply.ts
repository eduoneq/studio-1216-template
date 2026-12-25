import "server-only";
import crypto from "node:crypto";
import { lt } from "drizzle-orm";
import { getDb, getSqlite } from "@/lib/db/client";
import { applyRateLimits } from "@/lib/db/schema";
import { loginClientKey, trustedProxyHops } from "@/lib/server/auth";

/**
 * 공개 신청 받기(/api/public/apply) — 다른 곳에 있는 출연 안내 페이지가 이 앱으로 신청서를 보낼 때 쓰는 규칙.
 *  - 허용 출처: APPLY_ALLOWED_ORIGINS(쉼표 구분). 비우면 studio1216.kr 두 주소
 *  - 횟수 제한: DB 의 고정 시간 창(1시간). 서버리스 인스턴스가 여러 개여도 같은 수를 센다
 */

export const DEFAULT_APPLY_ORIGINS = ["https://studio1216.kr", "https://www.studio1216.kr"] as const;
export const APPLY_WINDOW_MS = 60 * 60 * 1000;
/** 같은 접속 주소에서 1시간에 보낼 수 있는 횟수 */
export const APPLY_LIMIT_PER_CLIENT = 10;
/** 접속 주소와 상관없이 1시간 전체 상한(주소를 바꿔 가며 보내도 묶인다) */
export const APPLY_LIMIT_GLOBAL = 300;
/** 공개 신청 본문 한도 */
export const APPLY_MAX_BYTES = 16 * 1024;

function normalizeOrigin(value: string): string | null {
  const v = value.trim().replace(/\/+$/, "");
  if (!v) return null;
  try {
    const u = new URL(v);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    return u.origin.toLowerCase();
  } catch {
    return null;
  }
}

export function allowedApplyOrigins(raw: string | undefined = process.env.APPLY_ALLOWED_ORIGINS): string[] {
  const list = (raw ?? "")
    .split(",")
    .map(normalizeOrigin)
    .filter((v): v is string => Boolean(v));
  return list.length ? [...new Set(list)] : [...DEFAULT_APPLY_ORIGINS];
}

/**
 * 출처 판정. Origin 머리가 없으면(서버 간 호출·curl) 브라우저 요청이 아니므로 CORS 대상이 아니다 → "none".
 * 이 앱 자신의 주소는 언제나 허용한다.
 */
export function checkOrigin(origin: string | null, selfOrigin: string | null, allowed = allowedApplyOrigins()): "allowed" | "denied" | "none" {
  if (!origin) return "none";
  const o = normalizeOrigin(origin);
  if (!o) return "denied";
  if (selfOrigin && normalizeOrigin(selfOrigin) === o) return "allowed";
  return allowed.includes(o) ? "allowed" : "denied";
}

export function corsHeaders(origin: string): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
}

/**
 * 횟수 제한용 접속 주소 키.
 *  - TRUSTED_PROXY_HOPS 가 있으면 로그인 제한과 같은 규칙
 *  - Vercel 에서는 플랫폼이 X-Forwarded-For 를 실제 주소 하나로 덮어쓰므로 그 값을 쓴다
 *  - 그 밖(앱이 직접 공개)은 주소를 믿을 수 없어 "direct" — 전체 상한만 적용
 */
export function applyClientKey(headers: Headers): string {
  const hops = trustedProxyHops();
  if (hops > 0) return loginClientKey(headers, hops);
  if (process.env.VERCEL) return loginClientKey(headers, 1);
  return "direct";
}

/** DB 에는 접속 주소 원문을 남기지 않는다 — 비밀값을 섞은 해시 앞 24자 */
function hashKey(key: string): string {
  const salt = process.env.STUDIO_SESSION_SECRET || process.env.STUDIO_PASSWORD || "studio1216-apply";
  return crypto.createHash("sha256").update(`${salt}:${key}`).digest("hex").slice(0, 24);
}

/**
 * 한 번에 올리고 센 값을 돌려받는다(동시에 와도 같은 줄을 두 번 만들지 않음).
 * drizzle(sqlite-core)의 onConflictDoUpdate 는 대상 열을 "표"."열" 로 써서 Postgres 가 거절한다 — 양쪽에서 통하는 SQL 로 쓴다.
 */
function bump(bucket: string, expiresAt: number): number {
  const row = getSqlite()
    .prepare(
      'INSERT INTO apply_rate_limits (bucket, "count", expires_at) VALUES (?, 1, ?) ON CONFLICT (bucket) DO UPDATE SET "count" = apply_rate_limits."count" + 1 RETURNING "count" AS n',
    )
    .get(bucket, expiresAt) as { n: number | string } | undefined;
  return Number(row?.n ?? 1);
}

/**
 * 공개 신청 한 번을 센다. 한도를 넘었으면 allowed=false 와 다음 창까지 남은 초.
 * 들어올 때 센다(검증 실패·숨은 칸에 걸린 요청도 센다) — 동시에 많이 보내도 넘지 못한다.
 */
export function hitApplyLimit(clientKey: string, now = Date.now()): { allowed: boolean; retryAfterSec: number; scope?: "client" | "global" } {
  const windowStart = Math.floor(now / APPLY_WINDOW_MS) * APPLY_WINDOW_MS;
  const expiresAt = windowStart + APPLY_WINDOW_MS;
  const retryAfterSec = Math.max(1, Math.ceil((expiresAt - now) / 1000));
  getDb().delete(applyRateLimits).where(lt(applyRateLimits.expiresAt, now)).run();
  // 보낸 곳 한도를 먼저 본다 — 이미 막힌 한 곳의 요청은 전체 칸을 올리지 않는다
  // (한 곳이 계속 보내 전체 한도를 다 써 버려 다른 신청자가 막히지 않게).
  if (clientKey.startsWith("ip:")) {
    const mine = bump(`c:${hashKey(clientKey)}:${windowStart}`, expiresAt);
    if (mine > APPLY_LIMIT_PER_CLIENT) return { allowed: false, retryAfterSec, scope: "client" };
  }
  const global = bump(`g:${windowStart}`, expiresAt);
  if (global > APPLY_LIMIT_GLOBAL) return { allowed: false, retryAfterSec, scope: "global" };
  return { allowed: true, retryAfterSec: 0 };
}
