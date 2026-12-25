/**
 * 구글 계정 연결 — 화면과 서버가 함께 쓰는 이름·범위·문구 (서버 전용 값 없음).
 *
 * 범위(2026-12-23 구글 공식 문서 확인, docs/features/google.md 출처):
 *  - openid · email          — 연결한 계정 주소 표시(기본 범위)
 *  - drive.file              — 이 앱이 만든 파일만(비민감). 구글 문서 만들기·공유·PDF 받기
 *  - gmail.compose (기본)    — 임시보관함 만들기 + 보내기(제한 범위)
 *  - gmail.send (선택)       — 보내기만(민감 범위). GOOGLE_GMAIL_SCOPE=send 일 때 임시보관함은 쓰지 않는다
 */

export const GOOGLE_CONNECT_PATH = "/settings?connect=google";
export const GOOGLE_CALLBACK_PATH = "/api/settings/google/callback";
export const GOOGLE_START_PATH = "/api/settings/google/start";
export const GOOGLE_STATUS_PATH = "/api/settings/google";

export const GOOGLE_SCOPES = {
  openid: "openid",
  email: "email",
  userinfoEmail: "https://www.googleapis.com/auth/userinfo.email",
  driveFile: "https://www.googleapis.com/auth/drive.file",
  driveFull: "https://www.googleapis.com/auth/drive",
  gmailSend: "https://www.googleapis.com/auth/gmail.send",
  gmailCompose: "https://www.googleapis.com/auth/gmail.compose",
  gmailModify: "https://www.googleapis.com/auth/gmail.modify",
  gmailFull: "https://mail.google.com/",
} as const;

export type GmailScopeMode = "compose" | "send";

/** 연결할 때 요청하는 범위 */
export function requestedScopes(mode: GmailScopeMode): string[] {
  return [GOOGLE_SCOPES.openid, GOOGLE_SCOPES.email, GOOGLE_SCOPES.driveFile, mode === "send" ? GOOGLE_SCOPES.gmailSend : GOOGLE_SCOPES.gmailCompose];
}

export interface GoogleCapabilities {
  /** 구글 문서 만들기 · 편집 권한 공유 · PDF 받기 */
  googleDocs: boolean;
  /** Gmail 임시보관함에 넣기 */
  gmailDraft: boolean;
  /** Gmail 바로 보내기 */
  gmailSend: boolean;
}

export const NO_CAPABILITIES: GoogleCapabilities = { googleDocs: false, gmailDraft: false, gmailSend: false };

/** 허용된 범위로 할 수 있는 일. 구글은 사용자가 범위를 골라 허용할 수 있어 요청한 것보다 적을 수 있다 */
export function capabilitiesFromScopes(scopes: readonly string[]): GoogleCapabilities {
  const has = (s: string) => scopes.includes(s);
  const drafts = has(GOOGLE_SCOPES.gmailCompose) || has(GOOGLE_SCOPES.gmailModify) || has(GOOGLE_SCOPES.gmailFull);
  return {
    googleDocs: has(GOOGLE_SCOPES.driveFile) || has(GOOGLE_SCOPES.driveFull),
    gmailDraft: drafts,
    gmailSend: drafts || has(GOOGLE_SCOPES.gmailSend),
  };
}

/** 요청했는데 허용되지 않은 기능(사람이 읽는 이름) */
export function missingPermissions(scopes: readonly string[], mode: GmailScopeMode): string[] {
  const c = capabilitiesFromScopes(scopes);
  const out: string[] = [];
  if (!c.googleDocs) out.push("구글 문서 만들기·공유");
  if (!c.gmailSend) out.push("Gmail 보내기");
  else if (mode === "compose" && !c.gmailDraft) out.push("Gmail 임시보관함");
  return out;
}

export type GoogleState = "unconfigured" | "needs_connect" | "connected" | "reconnect";

export interface GoogleStatusDTO {
  state: GoogleState;
  /** GOOGLE_CLIENT_ID · GOOGLE_CLIENT_SECRET 이 서버에 있다 */
  configured: boolean;
  /** 비어 있는 환경 변수 이름(값은 보여 주지 않음) */
  missingEnv: string[];
  /** 구글 클라우드 OAuth 클라이언트에 넣을 '승인된 리디렉션 URI' */
  redirectUri: string;
  /** 토큰을 암호화해 저장할 수 있다(Vercel 에서 키가 하나도 없으면 false) */
  canSave: boolean;
  saveBlockedReason: string | null;
  email: string | null;
  connectedAt: number | null;
  lastUsedAt: number | null;
  scopes: string[];
  capabilities: GoogleCapabilities;
  missingPermissions: string[];
  problem: { code: string; message: string } | null;
  gmailMode: GmailScopeMode;
}

/** 대표님께 보낼 연결 안내(카카오톡·메일에 붙여 넣기) */
export function googleConnectGuideText(origin: string): string {
  return [
    "[스튜디오1216] 구글 계정 연결 안내",
    `1. 설정 화면을 열어요: ${origin}${GOOGLE_CONNECT_PATH}`,
    "2. '구글 계정 연결'을 눌러요.",
    "3. 원고를 보낼 구글 계정을 고르고 '허용'을 눌러요. ('확인되지 않은 앱' 안내가 나오면 '고급'을 누른 뒤 '이동'을 누르면 돼요.)",
  ].join("\n");
}

/** 콜백이 설정 화면으로 돌려보내는 사유 코드 → 화면 문구. 주소의 글자를 그대로 보여 주지 않고 이 표에서만 고른다 */
export const GOOGLE_CALLBACK_MESSAGES: Record<string, string> = {
  access_denied: "구글 화면에서 허용하지 않아 연결하지 않았어요. 다시 하려면 '구글 계정 연결'을 눌러 '허용'까지 진행해 주세요.",
  state: "연결 요청이 만료되었거나 다른 창에서 시작되었어요. 이 화면에서 '구글 계정 연결'을 다시 눌러 주세요.",
  no_refresh: "구글이 계속 쓸 수 있는 연결 키를 보내지 않았어요. '구글 계정 연결'을 다시 눌러 주세요.",
  no_email: "연결한 구글 계정의 메일 주소를 받지 못했어요. '구글 계정 연결'을 다시 눌러 계정 보기 권한도 허용해 주세요.",
  exchange: "구글에서 연결을 마치지 못했어요. 잠시 뒤 다시 시도해 주세요.",
  config: "개발자 설정이 필요해요. 관리자가 구글 클라우드 OAuth 클라이언트를 서버에 넣어야 연결할 수 있어요.",
  key: "구글 연결 키를 암호화할 키가 없어 저장하지 않았어요. 관리자가 서버 환경 변수 GOOGLE_TOKEN_KEY(또는 STUDIO_SESSION_SECRET)를 넣고 다시 배포해야 해요.",
  unknown: "구글 계정을 연결하지 못했어요. 다시 시도해 주세요.",
};

export function googleCallbackMessage(reason: string | null | undefined): string {
  return (reason && GOOGLE_CALLBACK_MESSAGES[reason]) || GOOGLE_CALLBACK_MESSAGES.unknown!;
}
