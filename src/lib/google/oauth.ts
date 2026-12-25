import "server-only";
import crypto from "node:crypto";
import { AppError } from "@/lib/server/errors";
import { googleEnv } from "@/lib/google/env";
import { GOOGLE_MESSAGES, googleAppError, googleNetworkError, parseGoogleError, retryAfterSeconds } from "@/lib/google/errors";

/**
 * 구글 OAuth 2.0 웹 서버 흐름(authorization code + PKCE S256) — REST 를 fetch 로 직접 부른다.
 *  - 인증: https://accounts.google.com/o/oauth2/v2/auth (access_type=offline, prompt=consent → refresh token)
 *  - 토큰: https://oauth2.googleapis.com/token  (authorization_code · refresh_token)
 *  - 폐기: https://oauth2.googleapis.com/revoke (refresh token 을 폐기하면 함께 받은 access token 도 끝난다)
 */

const TOKEN_TIMEOUT_MS = 20_000;

export interface Pkce {
  verifier: string;
  challenge: string;
}

/** code_verifier 43자(32바이트 base64url) + S256 challenge */
export function createPkce(): Pkce {
  const verifier = crypto.randomBytes(32).toString("base64url");
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

export function randomState(): string {
  return crypto.randomBytes(24).toString("base64url");
}

export function buildAuthUrl(opts: { redirectUri: string; scopes: string[]; state: string; challenge: string; loginHint?: string | null }): string {
  const env = googleEnv();
  if (!env.clientId) throw new AppError("GOOGLE_NOT_CONFIGURED", GOOGLE_MESSAGES.notConfigured, { status: 503 });
  const url = new URL(env.endpoints.auth);
  url.searchParams.set("client_id", env.clientId);
  url.searchParams.set("redirect_uri", opts.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", opts.scopes.join(" "));
  url.searchParams.set("access_type", "offline");
  // 다시 연결할 때도 refresh token 을 새로 받도록 동의 화면을 매번 띄운다
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("include_granted_scopes", "true");
  url.searchParams.set("state", opts.state);
  url.searchParams.set("code_challenge", opts.challenge);
  url.searchParams.set("code_challenge_method", "S256");
  if (opts.loginHint) url.searchParams.set("login_hint", opts.loginHint);
  return url.toString();
}

export interface TokenResponse {
  accessToken: string;
  expiresInSec: number;
  refreshToken: string | null;
  scopes: string[];
  idToken: string | null;
}

async function postForm(url: string, form: Record<string, string>): Promise<Response> {
  try {
    return await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(form).toString(),
      signal: AbortSignal.timeout(TOKEN_TIMEOUT_MS),
      cache: "no-store",
    });
  } catch (err) {
    throw googleNetworkError("oauth", err);
  }
}

async function readToken(res: Response): Promise<TokenResponse> {
  const text = await res.text();
  if (!res.ok) throw googleAppError("oauth", parseGoogleError(res.status, text), retryAfterSeconds(res));
  let body: { access_token?: string; expires_in?: number; refresh_token?: string; scope?: string; id_token?: string };
  try {
    body = JSON.parse(text);
  } catch {
    throw new AppError("GOOGLE_FAILED", "구글 로그인 응답을 읽지 못했어요. 잠시 뒤 다시 시도해 주세요.", { status: 502, detail: "token response is not JSON" });
  }
  if (!body.access_token) throw new AppError("GOOGLE_FAILED", "구글 로그인 응답에 접근 키가 없어요. 다시 연결해 주세요.", { status: 502, detail: "no access_token" });
  return {
    accessToken: body.access_token,
    expiresInSec: typeof body.expires_in === "number" ? body.expires_in : 3600,
    refreshToken: body.refresh_token ?? null,
    scopes: (body.scope ?? "").split(/\s+/).filter(Boolean),
    idToken: body.id_token ?? null,
  };
}

function clientCredentials(): { client_id: string; client_secret: string } {
  const env = googleEnv();
  if (!env.clientId || !env.clientSecret) throw new AppError("GOOGLE_NOT_CONFIGURED", GOOGLE_MESSAGES.notConfigured, { status: 503 });
  return { client_id: env.clientId, client_secret: env.clientSecret };
}

export async function exchangeCode(opts: { code: string; verifier: string; redirectUri: string }): Promise<TokenResponse> {
  const res = await postForm(googleEnv().endpoints.token, {
    ...clientCredentials(),
    code: opts.code,
    code_verifier: opts.verifier,
    redirect_uri: opts.redirectUri,
    grant_type: "authorization_code",
  });
  return readToken(res);
}

export async function refreshAccessToken(refreshToken: string): Promise<TokenResponse> {
  const res = await postForm(googleEnv().endpoints.token, { ...clientCredentials(), refresh_token: refreshToken, grant_type: "refresh_token" });
  return readToken(res);
}

/** 토큰 폐기. 이미 만료·취소된 토큰이면 구글이 400 을 주므로 그것도 끝난 것으로 본다 */
export async function revokeToken(token: string): Promise<{ revoked: boolean; detail: string }> {
  try {
    const res = await postForm(googleEnv().endpoints.revoke, { token });
    if (res.ok) return { revoked: true, detail: "revoked" };
    const p = parseGoogleError(res.status, await res.text());
    if (res.status === 400) return { revoked: true, detail: `already invalid (${p.reasons.join(",") || "400"})` };
    return { revoked: false, detail: `HTTP ${res.status} ${p.reasons.join(",")}`.trim() };
  } catch (err) {
    return { revoked: false, detail: err instanceof AppError ? (err.detail ?? err.code) : String(err) };
  }
}

export interface GoogleIdentity {
  email: string | null;
  sub: string;
}

/**
 * 토큰 엔드포인트가 TLS 로 직접 돌려준 id_token 의 본문을 읽는다(OpenID Connect Core 3.1.3.7 — 토큰 엔드포인트에서
 * 받은 ID 토큰은 TLS 서버 검증으로 서명 검증을 대신할 수 있다). aud 가 우리 클라이언트인지는 확인한다.
 */
export function readIdToken(idToken: string): GoogleIdentity | null {
  const parts = idToken.split(".");
  if (parts.length < 2) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1]!, "base64url").toString("utf8")) as { email?: string; sub?: string; aud?: string | string[]; email_verified?: boolean };
    const clientId = googleEnv().clientId;
    const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (clientId && !aud.includes(clientId)) return null;
    if (!payload.sub) return null;
    return { email: payload.email ?? null, sub: payload.sub };
  } catch {
    return null;
  }
}

/** id_token 이 없을 때 OpenID userinfo 로 메일 주소를 받는다 */
export async function fetchUserinfo(accessToken: string): Promise<GoogleIdentity | null> {
  try {
    const res = await fetch(googleEnv().endpoints.userinfo, {
      headers: { authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(TOKEN_TIMEOUT_MS),
      cache: "no-store",
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { email?: string; sub?: string };
    return body.sub ? { email: body.email ?? null, sub: body.sub } : null;
  } catch {
    return null;
  }
}
