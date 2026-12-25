/**
 * 메일 보내기 — 화면·서버 공용 목록과 규칙 (서버 전용 코드 없음).
 *  - 메일 서비스 프리셋(Gmail·네이버·다음·직접 입력)과 서비스별 준비 단계
 *  - 받는 주소 검사·가리기, 첨부 한도, 기본 제목·메시지
 *  - API 응답 타입
 */

export type MailProviderId = "gmail" | "naver" | "daum" | "custom";

export interface MailGuideStep {
  text: string;
  link?: { href: string; label: string };
}

export interface MailProviderInfo {
  id: MailProviderId;
  label: string;
  /** 직접 입력은 null — 화면에서 서버 주소를 받는다 */
  host: string | null;
  port: number;
  /** true = 처음부터 TLS(SSL, 465) · false = STARTTLS 필수(587) */
  secure: boolean;
  usernameHint: string;
  passwordLabel: string;
  passwordHint: string;
  steps: MailGuideStep[];
  note?: string;
}

/** 서비스 화면 이름은 바뀔 수 있다 — 준비 단계 아래에 한 줄로 붙인다 */
export const MAIL_GUIDE_CAVEAT = "서비스 화면 이름은 바뀔 수 있어요.";

/**
 * 링크는 공식 주소로 확인된 것만 넣는다(2026-12 확인: Google 앱 비밀번호 화면·도움말).
 * 네이버·다음은 공식 안내 주소를 확인하지 못해 화면 경로만 적는다.
 */
export const MAIL_PROVIDERS: Record<MailProviderId, MailProviderInfo> = {
  gmail: {
    id: "gmail",
    label: "Gmail",
    host: "smtp.gmail.com",
    port: 465,
    secure: true,
    usernameHint: "Gmail 주소 전체(예: name@gmail.com)",
    passwordLabel: "앱 비밀번호",
    passwordHint: "Google 이 만들어 준 16자리예요. 띄어쓰기는 빼고 저장해요.",
    steps: [
      { text: "Google 계정 > 보안에서 2단계 인증을 켜요." },
      {
        text: "앱 비밀번호 화면에서 앱 이름(예: 스튜디오1216)을 넣고 만들어요. 16자리 비밀번호는 만들 때 한 번만 보여요.",
        link: { href: "https://myaccount.google.com/apppasswords", label: "앱 비밀번호 화면 열기" },
      },
      { text: "아래에 Gmail 주소와 16자리 앱 비밀번호를 넣어요." },
    ],
    note: "회사·학교 계정은 관리자가 앱 비밀번호를 막아 두었을 수 있어요. 자세한 내용은 Google 도움말 '앱 비밀번호로 로그인'에 있어요.",
  },
  naver: {
    id: "naver",
    label: "네이버 메일",
    host: "smtp.naver.com",
    port: 465,
    secure: true,
    usernameHint: "네이버 메일 주소 전체(예: name@naver.com)",
    passwordLabel: "애플리케이션 비밀번호",
    passwordHint: "네이버 보안 설정에서 만든 비밀번호예요. 로그인 비밀번호와 달라요.",
    steps: [
      { text: "네이버 메일 > 환경설정 > POP3/IMAP 설정에서 'IMAP/SMTP 사용'을 사용함으로 바꾸고 저장해요." },
      { text: "네이버 내정보 > 보안 설정에서 2단계 인증을 켜요." },
      { text: "같은 보안 설정 화면의 애플리케이션 비밀번호 관리에서 새 비밀번호를 만들어요." },
      { text: "아래에 네이버 메일 주소 전체와 만든 비밀번호를 넣어요." },
    ],
  },
  daum: {
    id: "daum",
    label: "다음 메일",
    host: "smtp.daum.net",
    port: 465,
    secure: true,
    usernameHint: "다음 메일 주소 전체(예: name@daum.net)",
    passwordLabel: "비밀번호 또는 앱 비밀번호",
    passwordHint: "카카오 계정에 2단계 인증을 켰다면 앱 비밀번호를 넣어요.",
    steps: [
      { text: "다음 메일 > 환경설정 > IMAP/POP3에서 'IMAP/SMTP 사용'을 켜고 저장해요." },
      { text: "카카오 계정에 2단계 인증을 켜 두었다면 카카오 계정 > 보안에서 앱 비밀번호를 만들어요." },
      { text: "아래에 다음 메일 주소 전체와 비밀번호(2단계 인증이면 앱 비밀번호)를 넣어요." },
    ],
  },
  custom: {
    id: "custom",
    label: "직접 입력",
    host: null,
    port: 587,
    secure: false,
    usernameHint: "메일 서비스가 안내한 SMTP 아이디(보통 메일 주소 전체)",
    passwordLabel: "SMTP 비밀번호",
    passwordHint: "메일 서비스가 앱 비밀번호를 쓰라고 하면 그 비밀번호를 넣어요.",
    steps: [
      { text: "쓰는 메일 서비스의 SMTP 안내에서 보내는 메일 서버 주소·포트·보안 방식을 확인해요." },
      { text: "SMTP 사용을 따로 켜야 하는 서비스라면 메일 환경설정에서 먼저 켜요." },
      { text: "아래에 서버 주소·포트·보안 방식과 아이디·비밀번호를 넣어요. 포트 465 는 SSL, 587 은 STARTTLS 가 보통이에요." },
    ],
  },
};

export const MAIL_PROVIDER_ORDER: MailProviderId[] = ["gmail", "naver", "daum", "custom"];

export function isMailProviderId(v: unknown): v is MailProviderId {
  return typeof v === "string" && (MAIL_PROVIDER_ORDER as string[]).includes(v);
}

/** 첨부 합계 한도 — 넘으면 공유 링크로 보낸다(결정 A6) */
export const MAIL_ATTACH_LIMIT_BYTES = 20 * 1024 * 1024;
/** 받는 사람 + 참조 합계 */
export const MAIL_MAX_RECIPIENTS = 10;
export const MAIL_SUBJECT_MAX = 200;
export const MAIL_MESSAGE_MAX = 5000;
export const MAIL_FILES_MAX = 20;
export const MAIL_DEFAULT_FROM_NAME = "스튜디오1216";

/** 보내는 방식: 자동(20MB 이하 첨부, 넘으면 링크) · 링크로만 */
export type MailSendMode = "auto" | "link";

const EMAIL_RE = /^[^\s@<>()[\]\\,;:"]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

export function isEmailAddress(value: string): boolean {
  const v = value.trim();
  return v.length <= 254 && EMAIL_RE.test(v);
}

/** 쉼표·세미콜론·공백·줄바꿈으로 나눈 주소 목록 (중복은 대소문자 무시하고 하나만) */
export function splitAddresses(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of text.split(/[\s,;]+/)) {
    const v = part.trim().replace(/^<|>$/g, "");
    if (!v) continue;
    const key = v.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(v);
  }
  return out;
}

/** 'abcd@naver.com' → 'a***@naver.com' — 활동 기록·시스템 상태에 남길 때 */
export function maskEmail(address: string): string {
  const v = address.trim();
  const at = v.lastIndexOf("@");
  if (at <= 0) return "***";
  return `${v[0]}***${v.slice(at)}`;
}

/** 활동 기록용 받는 사람 요약: 'a***@naver.com 외 1명' */
export function describeRecipients(addresses: string[]): string {
  if (!addresses.length) return "";
  const first = maskEmail(addresses[0]!);
  return addresses.length > 1 ? `${first} 외 ${addresses.length - 1}명` : first;
}

export function defaultMailSubject(projectTitle: string): string {
  return `[스튜디오1216] ${projectTitle} 결과 파일`;
}

export function defaultMailMessage(projectTitle: string): string {
  return `안녕하세요.\n${projectTitle} 결과 파일을 보내 드려요.\n확인해 보시고 궁금한 점이 있으면 편하게 알려 주세요.`;
}

/** 대표님께 보낼 연결 안내문 (결정 A9) — 설정 화면 '연결 안내 복사' */
export const MAIL_CONNECT_PATH = "/settings?connect=mail";

export function mailConnectGuideText(origin: string): string {
  const url = `${origin.replace(/\/+$/, "")}${MAIL_CONNECT_PATH}`;
  return [
    "[스튜디오1216] 메일 연결 안내",
    "",
    "스튜디오1216에서 결과 파일을 메일로 보내려면 보내는 메일 계정을 한 번 연결해야 해요.",
    "",
    "1. 아래 주소를 열어 주세요. 로그인이 필요하면 로그인한 뒤 같은 화면으로 돌아와요.",
    `   ${url}`,
    "2. 쓰시는 메일 서비스(Gmail·네이버·다음)를 고르면 준비할 것이 차례대로 나와요.",
    "3. 메일 주소와 앱 비밀번호를 넣고 '연결하고 시험 메일 보내기'를 누르면 돼요. 시험 메일이 도착하면 연결이 끝난 거예요.",
    "",
    "앱 비밀번호는 로그인 비밀번호와 다른, 메일 보내기 전용 비밀번호예요. 스튜디오1216은 이 비밀번호를 암호화해 보관하고 화면에 다시 보여 주지 않아요.",
  ].join("\n");
}

// ── API 응답 ──

export interface MailStatusDTO {
  /** env = 서버 환경 변수(SMTP_*)로 연결 · app = 설정 화면에서 연결 · none = 연결 전 */
  source: "env" | "app" | "none";
  /** 지금 보낼 수 있는지 */
  configured: boolean;
  provider: MailProviderId | null;
  providerLabel: string | null;
  address: string | null;
  fromName: string | null;
  host: string | null;
  port: number | null;
  secure: boolean | null;
  verifiedAt: number | null;
  /** 연결은 있지만 지금 쓸 수 없는 이유(암호화 키가 바뀜 등) */
  problem: { code: string; message: string } | null;
  /** 화면에서 연결을 저장할 수 있는지 (서버 설정으로 연결됐거나 암호화 키가 없으면 false) */
  canSave: boolean;
  saveBlockedReason: string | null;
}

export interface MailConnectBody {
  provider: MailProviderId;
  host?: string;
  port?: number;
  secure?: boolean;
  username: string;
  password: string;
  fromName?: string;
}

export interface MailSendBody {
  exportIds: string[];
  to: string[];
  cc?: string[];
  subject?: string;
  message?: string;
  mode?: MailSendMode;
}

export interface MailSendResult {
  mode: "attach" | "link";
  to: number;
  cc: number;
  files: number;
  totalBytes: number;
  /** 링크로 보냈으면 링크 만료 시각 */
  linkExpiresAt: number | null;
}
