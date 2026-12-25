import "server-only";
import { AppError } from "@/lib/server/errors";
import { logEvent } from "@/lib/server/events";
import { capabilitiesFromScopes, missingPermissions, NO_CAPABILITIES, requestedScopes, type GoogleStatusDTO } from "@/lib/google/catalog";
import { googleEnv, googleRedirectUri } from "@/lib/google/env";
import { GOOGLE_MESSAGES } from "@/lib/google/errors";
import { buildAuthUrl, createPkce, exchangeCode, fetchUserinfo, randomState, readIdToken, revokeToken } from "@/lib/google/oauth";
import { deleteGoogleAccount, getGoogleAccount, saveGoogleAccount } from "@/lib/google/repo";
import { canSaveGoogleToken, GOOGLE_KEY_MISSING_REASON, GoogleSecretError, requireGoogleKey, seal, unseal } from "@/lib/google/secret";
import { clearGoogleTokenCache } from "@/lib/google/client";

/**
 * 설정 > 구글 계정 연결: 상태 · 연결 시작 · 콜백 · 연결 끊기.
 * 연결 중 상태(state·PKCE code_verifier·돌아올 주소)는 암호화한 짧은 쿠키(10분, HttpOnly, SameSite=Lax)에 둔다.
 */

export const OAUTH_COOKIE = "studio1216_google_oauth";
export const OAUTH_COOKIE_PATH = "/api/settings/google";
const OAUTH_TTL_MS = 10 * 60_000;

export function getGoogleStatus(requestOrigin: string): GoogleStatusDTO {
  const env = googleEnv();
  const redirectUri = googleRedirectUri(requestOrigin);
  const canSave = canSaveGoogleToken();
  const base: GoogleStatusDTO = {
    state: "unconfigured",
    configured: env.configured,
    missingEnv: env.missing,
    redirectUri,
    canSave,
    saveBlockedReason: canSave ? null : GOOGLE_KEY_MISSING_REASON,
    email: null,
    connectedAt: null,
    lastUsedAt: null,
    scopes: [],
    capabilities: NO_CAPABILITIES,
    missingPermissions: [],
    problem: null,
    gmailMode: env.gmailMode,
  };
  if (!env.configured) return base;
  const row = getGoogleAccount();
  if (!row) return { ...base, state: "needs_connect" };
  const scopes = row.scopes ?? [];
  const reconnect = row.status === "reconnect";
  return {
    ...base,
    state: reconnect ? "reconnect" : "connected",
    email: row.email,
    connectedAt: row.connectedAt,
    lastUsedAt: row.lastUsedAt,
    scopes,
    capabilities: reconnect ? NO_CAPABILITIES : capabilitiesFromScopes(scopes),
    missingPermissions: missingPermissions(scopes, env.gmailMode),
    problem: reconnect ? { code: row.problemCode ?? "GOOGLE_RECONNECT", message: row.problemMessage ?? GOOGLE_MESSAGES.reconnect } : null,
  };
}

interface OAuthPending {
  state: string;
  verifier: string;
  redirectUri: string;
  at: number;
}

/** 연결 시작: 구글 동의 화면 주소 + 쿠키 값 */
export function beginGoogleConnect(requestOrigin: string): { url: string; cookieValue: string } {
  const env = googleEnv();
  if (!env.configured) throw new AppError("GOOGLE_NOT_CONFIGURED", GOOGLE_MESSAGES.notConfigured, { status: 503 });
  const key = requireGoogleKey();
  const pkce = createPkce();
  const state = randomState();
  const redirectUri = googleRedirectUri(requestOrigin);
  const pending: OAuthPending = { state, verifier: pkce.verifier, redirectUri, at: Date.now() };
  const url = buildAuthUrl({ redirectUri, scopes: requestedScopes(env.gmailMode), state, challenge: pkce.challenge, loginHint: getGoogleAccount()?.email ?? null });
  return { url, cookieValue: seal(JSON.stringify(pending), "oauth-state", key) };
}

export type CallbackOutcome = { ok: true; email: string; missing: string[] } | { ok: false; reason: "access_denied" | "state" | "no_refresh" | "no_email" | "exchange" | "config" | "key" | "unknown"; detail?: string };

/** 콜백: state 확인 → code 교환(PKCE) → 계정 주소 확인 → refresh token 암호화 저장 */
export async function completeGoogleConnect(params: URLSearchParams, cookieValue: string | null): Promise<CallbackOutcome> {
  const env = googleEnv();
  if (!env.configured) return { ok: false, reason: "config" };
  let pending: OAuthPending | null = null;
  if (cookieValue) {
    try {
      pending = JSON.parse(unseal(cookieValue, "oauth-state")) as OAuthPending;
    } catch (err) {
      if (!(err instanceof GoogleSecretError) && !(err instanceof SyntaxError)) throw err;
      pending = null;
    }
  }
  const state = params.get("state");
  if (!pending || !state || pending.state !== state || Date.now() - pending.at > OAUTH_TTL_MS) return { ok: false, reason: "state" };
  const error = params.get("error");
  if (error) return { ok: false, reason: error === "access_denied" ? "access_denied" : "exchange", detail: error.slice(0, 60) };
  const code = params.get("code");
  if (!code) return { ok: false, reason: "exchange", detail: "no code" };

  let token;
  try {
    token = await exchangeCode({ code, verifier: pending.verifier, redirectUri: pending.redirectUri });
  } catch (err) {
    return { ok: false, reason: err instanceof AppError && err.code === "GOOGLE_NOT_CONFIGURED" ? "config" : "exchange", detail: err instanceof AppError ? (err.detail ?? err.code) : String(err) };
  }
  if (!token.refreshToken) return { ok: false, reason: "no_refresh" };
  const identity = (token.idToken ? readIdToken(token.idToken) : null) ?? (await fetchUserinfo(token.accessToken));
  if (!identity?.email) {
    await revokeToken(token.refreshToken);
    return { ok: false, reason: "no_email" };
  }
  let key;
  try {
    key = requireGoogleKey();
  } catch {
    await revokeToken(token.refreshToken);
    return { ok: false, reason: "key" };
  }
  // 이전에 연결한 다른 계정이 있으면 그 연결은 폐기한다(한 스튜디오 = 보내는 계정 하나)
  const previous = getGoogleAccount();
  if (previous) {
    try {
      const old = unseal(previous.refreshTokenEnc, "refresh-token", key);
      if (old !== token.refreshToken) await revokeToken(old);
    } catch {
      /* 이전 키로 풀 수 없으면 폐기 생략 — 구글 계정 보안 화면에서 지울 수 있다 */
    }
  }
  const scopes = token.scopes.length ? token.scopes : requestedScopes(env.gmailMode);
  saveGoogleAccount({ email: identity.email, sub: identity.sub, scopes, refreshTokenEnc: seal(token.refreshToken, "refresh-token", key) });
  clearGoogleTokenCache();
  logEvent({ type: "google.connected", level: "success", message: `구글 계정 연결: ${maskEmail(identity.email)}` });
  return { ok: true, email: identity.email, missing: missingPermissions(scopes, env.gmailMode) };
}

/** 연결 끊기: 구글에 토큰 폐기를 요청하고 저장한 연결을 지운다(폐기가 실패해도 지운다 — 사유를 돌려준다) */
export async function disconnectGoogle(): Promise<{ revoked: boolean; detail: string }> {
  const row = getGoogleAccount();
  if (!row) return { revoked: true, detail: "not connected" };
  let outcome: { revoked: boolean; detail: string } = { revoked: false, detail: "key changed" };
  try {
    outcome = await revokeToken(unseal(row.refreshTokenEnc, "refresh-token"));
  } catch {
    /* 키가 바뀌어 풀 수 없음 — 저장한 것만 지운다 */
  }
  deleteGoogleAccount();
  clearGoogleTokenCache();
  logEvent({ type: "google.disconnected", level: outcome.revoked ? "info" : "warning", message: `구글 계정 연결 끊기: ${maskEmail(row.email)}${outcome.revoked ? "" : " (구글 폐기 확인 못 함)"}` });
  return outcome;
}

export function maskEmail(email: string): string {
  const [local, domain] = email.split("@");
  if (!local || !domain) return "***";
  return `${local.slice(0, 1)}***@${domain}`;
}
