import "server-only";
import { GOOGLE_CALLBACK_PATH, type GmailScopeMode } from "@/lib/google/catalog";

/**
 * 구글 연결 환경 변수 (서버 전용).
 *  - GOOGLE_CLIENT_ID · GOOGLE_CLIENT_SECRET  — 구글 클라우드 'OAuth 클라이언트 ID(웹 애플리케이션)'
 *  - GOOGLE_REDIRECT_URI (선택)              — 비우면 요청 주소 + /api/settings/google/callback
 *  - GOOGLE_GMAIL_SCOPE (선택)               — compose(기본, 임시보관함+보내기) | send(보내기만)
 *  - GOOGLE_TOKEN_KEY (선택)                 — refresh token 암호화 키 재료(없으면 STUDIO_SESSION_SECRET)
 *  - GOOGLE_API_BASE_URL (시험 전용)          — 가짜 구글 서버 주소. STUDIO_ENABLE_TEST_ROUTES=1 또는 NODE_ENV=test 일 때만 읽는다
 */

export interface GoogleEndpoints {
  auth: string;
  token: string;
  revoke: string;
  userinfo: string;
  drive: string;
  driveUpload: string;
  gmail: string;
  gmailUpload: string;
}

export interface GoogleEnv {
  configured: boolean;
  clientId: string | undefined;
  clientSecret: string | undefined;
  missing: string[];
  gmailMode: GmailScopeMode;
  endpoints: GoogleEndpoints;
  /** 가짜 구글 서버를 쓰는 중(시험) */
  mock: boolean;
}

const REAL: GoogleEndpoints = {
  auth: "https://accounts.google.com/o/oauth2/v2/auth",
  token: "https://oauth2.googleapis.com/token",
  revoke: "https://oauth2.googleapis.com/revoke",
  userinfo: "https://openidconnect.googleapis.com/v1/userinfo",
  drive: "https://www.googleapis.com/drive/v3",
  driveUpload: "https://www.googleapis.com/upload/drive/v3",
  gmail: "https://gmail.googleapis.com/gmail/v1",
  gmailUpload: "https://gmail.googleapis.com/upload/gmail/v1",
};

function env(name: string): string | undefined {
  const v = process.env[name]?.trim();
  return v ? v : undefined;
}

function testOverridesAllowed(): boolean {
  return process.env.STUDIO_ENABLE_TEST_ROUTES === "1" || process.env.NODE_ENV === "test";
}

function mockEndpoints(base: string): GoogleEndpoints {
  return {
    auth: `${base}/o/oauth2/v2/auth`,
    token: `${base}/token`,
    revoke: `${base}/revoke`,
    userinfo: `${base}/v1/userinfo`,
    drive: `${base}/drive/v3`,
    driveUpload: `${base}/upload/drive/v3`,
    gmail: `${base}/gmail/v1`,
    gmailUpload: `${base}/upload/gmail/v1`,
  };
}

export function googleEnv(): GoogleEnv {
  const clientId = env("GOOGLE_CLIENT_ID");
  const clientSecret = env("GOOGLE_CLIENT_SECRET");
  const missing = [!clientId ? "GOOGLE_CLIENT_ID" : null, !clientSecret ? "GOOGLE_CLIENT_SECRET" : null].filter((v): v is string => v !== null);
  const base = testOverridesAllowed() ? env("GOOGLE_API_BASE_URL")?.replace(/\/+$/, "") : undefined;
  return {
    configured: missing.length === 0,
    clientId,
    clientSecret,
    missing,
    gmailMode: env("GOOGLE_GMAIL_SCOPE")?.toLowerCase() === "send" ? "send" : "compose",
    endpoints: base ? mockEndpoints(base) : REAL,
    mock: Boolean(base),
  };
}

/** 구글에 넘기는 콜백 주소. 구글 클라우드에 등록한 값과 글자 하나까지 같아야 한다 */
export function googleRedirectUri(requestOrigin: string): string {
  return env("GOOGLE_REDIRECT_URI") ?? `${requestOrigin.replace(/\/+$/, "")}${GOOGLE_CALLBACK_PATH}`;
}
