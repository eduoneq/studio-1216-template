import "server-only";
import { isEmailAddress, MAIL_DEFAULT_FROM_NAME } from "./catalog";

/**
 * 서버 환경 변수로 연결한 메일(SMTP_HOST·SMTP_PORT·SMTP_USER·SMTP_PASS·SMTP_FROM).
 * 있으면 화면 연결보다 우선하고, 화면에는 '서버 설정으로 연결됨'으로 보이며 바꿀 수 없다.
 *  - SMTP_PORT 기본 465. 465 는 처음부터 TLS, 그 밖의 포트는 STARTTLS 필수(SMTP_SECURE=true/false 로 바꿀 수 있음)
 *  - SMTP_FROM: '보내는 이름 <주소>' 또는 주소. 없으면 SMTP_USER(메일 주소일 때)
 */

export interface EnvMailConfig {
  host: string;
  port: number;
  secure: boolean;
  username: string | null;
  password: string | null;
  fromName: string;
  fromAddress: string | null;
}

function env(name: string): string | undefined {
  const v = process.env[name]?.trim();
  return v ? v : undefined;
}

export function parseFrom(raw: string | undefined): { name: string | null; address: string | null } {
  if (!raw) return { name: null, address: null };
  const m = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(raw);
  if (m) {
    const address = m[2]!.trim();
    return { name: m[1]!.trim() || null, address: isEmailAddress(address) ? address : null };
  }
  return { name: null, address: isEmailAddress(raw) ? raw.trim() : null };
}

export function envMailConfig(): EnvMailConfig | null {
  const host = env("SMTP_HOST");
  if (!host) return null;
  const portRaw = Number.parseInt(env("SMTP_PORT") ?? "465", 10);
  const port = Number.isFinite(portRaw) && portRaw > 0 && portRaw < 65536 ? portRaw : 465;
  const secureRaw = env("SMTP_SECURE")?.toLowerCase();
  const secure = secureRaw ? ["1", "true", "yes", "on", "ssl"].includes(secureRaw) : port === 465;
  const username = env("SMTP_USER") ?? null;
  const password = process.env.SMTP_PASS ?? null;
  const from = parseFrom(env("SMTP_FROM"));
  const fromAddress = from.address ?? (username && isEmailAddress(username) ? username : null);
  return { host, port, secure, username, password: password && password.length ? password : null, fromName: from.name ?? MAIL_DEFAULT_FROM_NAME, fromAddress };
}
