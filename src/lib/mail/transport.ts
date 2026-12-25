import "server-only";
import nodemailer, { type SMTPTransportOptions, type SendMailOptions } from "nodemailer";
import { AppError } from "@/lib/server/errors";

/**
 * SMTP 전송 (nodemailer, Node 런타임). Vercel 은 25번 포트만 막고 465·587 은 열어 둔다.
 *  - 465 는 처음부터 TLS(secure), 587 은 STARTTLS 필수(requireTLS) — 암호화되지 않은 연결로 비밀번호를 보내지 않는다
 *  - 파일·URL 읽기는 끈다(disableFileAccess·disableUrlAccess). 첨부는 서버가 연 스트림으로만 넘긴다
 *  - 로그·디버그 출력은 끈다(SMTP 대화에 인증 정보가 들어 있다)
 *  - 한 번의 연결·시험·보내기는 MAIL_DEADLINE_MS 안에 끝나거나 시간 초과로 실패한다
 */

export interface SmtpConnection {
  host: string;
  port: number;
  secure: boolean;
  username: string | null;
  password: string | null;
}

export const MAIL_DEADLINE_MS = 20_000;
/** 첨부를 보낼 때는 올리는 시간이 더 걸린다 (함수 시간 한도 300초 안) */
export const MAIL_SEND_DEADLINE_MS = 120_000;

/**
 * 시험 전용: STUDIO_ENABLE_TEST_ROUTES=1 이고 STUDIO_MAIL_TEST_SMTP=호스트:포트 이면
 * 모든 연결을 그 로컬 SMTP 서버로 보낸다(TLS 없음). E2E·단위 테스트의 목 SMTP 서버용. 운영에서는 무시한다.
 */
export function testSmtpOverride(): { host: string; port: number } | null {
  if (process.env.STUDIO_ENABLE_TEST_ROUTES !== "1") return null;
  const raw = process.env.STUDIO_MAIL_TEST_SMTP?.trim();
  if (!raw) return null;
  const m = /^([A-Za-z0-9.-]+):(\d{1,5})$/.exec(raw);
  if (!m) return null;
  return { host: m[1]!, port: Number(m[2]) };
}

export function transportOptions(conn: SmtpConnection, deadlineMs = MAIL_DEADLINE_MS): SMTPTransportOptions {
  const auth = conn.username ? { user: conn.username, pass: conn.password ?? "" } : undefined;
  const common: SMTPTransportOptions = {
    auth,
    connectionTimeout: Math.min(10_000, deadlineMs),
    greetingTimeout: Math.min(10_000, deadlineMs),
    socketTimeout: deadlineMs,
    dnsTimeout: Math.min(10_000, deadlineMs),
    logger: false,
    debug: false,
    disableFileAccess: true,
    disableUrlAccess: true,
  };
  const override = testSmtpOverride();
  if (override) {
    return { ...common, host: override.host, port: override.port, secure: false, ignoreTLS: true };
  }
  return {
    ...common,
    host: conn.host,
    port: conn.port,
    secure: conn.secure,
    requireTLS: !conn.secure,
    tls: { minVersion: "TLSv1.2", servername: conn.host },
  };
}

/** 시간 한도 — 넘으면 연결을 닫고 MAIL_TIMEOUT */
async function withDeadline<T>(work: Promise<T>, ms: number, onTimeout: () => void): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      onTimeout();
      const err = new Error(`${Math.round(ms / 1000)}초 안에 끝나지 않았어요`) as Error & { code: string };
      err.code = "ETIMEDOUT";
      reject(err);
    }, ms);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** 연결·로그인 확인 (메일을 보내지 않음) */
export async function verifySmtp(conn: SmtpConnection): Promise<void> {
  const transporter = nodemailer.createTransport(transportOptions(conn));
  try {
    await withDeadline(transporter.verify(), MAIL_DEADLINE_MS, () => transporter.close());
  } finally {
    transporter.close();
  }
}

export async function sendSmtp(conn: SmtpConnection, message: SendMailOptions, deadlineMs = MAIL_DEADLINE_MS): Promise<{ messageId: string; accepted: number; rejected: number }> {
  const transporter = nodemailer.createTransport(transportOptions(conn, deadlineMs));
  try {
    const info = await withDeadline(transporter.sendMail(message), deadlineMs, () => transporter.close());
    const rejected = Array.isArray(info.rejected) ? info.rejected.length : 0;
    if (rejected && !(Array.isArray(info.accepted) && info.accepted.length)) {
      throw new AppError("MAIL_RECIPIENT", "메일 서버가 받는 주소를 모두 거절했어요. 주소를 확인해 주세요.", { status: 400 });
    }
    return { messageId: String(info.messageId ?? ""), accepted: Array.isArray(info.accepted) ? info.accepted.length : 0, rejected };
  } finally {
    transporter.close();
  }
}
