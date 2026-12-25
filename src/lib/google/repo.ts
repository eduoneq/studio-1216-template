import "server-only";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { googleAccounts, type GoogleAccountRow } from "@/lib/db/schema";

/** 구글 계정 연결은 한 줄만 둔다(스튜디오 하나 = 보내는 계정 하나) */
const ROW_ID = "default";

export function getGoogleAccount(): GoogleAccountRow | null {
  return getDb().select().from(googleAccounts).where(eq(googleAccounts.id, ROW_ID)).get() ?? null;
}

export function saveGoogleAccount(input: { email: string; sub: string; scopes: string[]; refreshTokenEnc: string }, now = Date.now()): GoogleAccountRow {
  const db = getDb();
  const values = {
    email: input.email,
    sub: input.sub,
    scopes: input.scopes,
    refreshTokenEnc: input.refreshTokenEnc,
    status: "connected" as const,
    problemCode: null,
    problemMessage: null,
    connectedAt: now,
    lastUsedAt: null,
    updatedAt: now,
  };
  const existing = getGoogleAccount();
  if (existing) db.update(googleAccounts).set(values).where(eq(googleAccounts.id, ROW_ID)).run();
  else db.insert(googleAccounts).values({ id: ROW_ID, ...values }).run();
  return getGoogleAccount()!;
}

/** 다시 연결해야 하는 상태로 표시(토큰 만료·취소·키 변경) */
export function markGoogleReconnect(code: string, message: string, now = Date.now()): void {
  getDb().update(googleAccounts).set({ status: "reconnect", problemCode: code, problemMessage: message, updatedAt: now }).where(eq(googleAccounts.id, ROW_ID)).run();
}

export function touchGoogleAccount(now = Date.now()): void {
  getDb().update(googleAccounts).set({ lastUsedAt: now }).where(eq(googleAccounts.id, ROW_ID)).run();
}

export function updateGoogleScopes(scopes: string[], now = Date.now()): void {
  getDb().update(googleAccounts).set({ scopes, updatedAt: now }).where(eq(googleAccounts.id, ROW_ID)).run();
}

export function deleteGoogleAccount(): void {
  getDb().delete(googleAccounts).where(eq(googleAccounts.id, ROW_ID)).run();
}
