/**
 * 시험용 SMTP 서버 (smtp-server, TLS 없음) — 받은 메일을 mailparser 로 풀어 보관한다.
 * 단위 테스트(tests/unit/mail-*.test.ts)는 임시 포트로, E2E(tests/e2e/delivery.spec.ts)는 E2E_SMTP_PORT(기본 3462)로 띄운다.
 * 앱은 STUDIO_ENABLE_TEST_ROUTES=1 + STUDIO_MAIL_TEST_SMTP=127.0.0.1:<포트> 일 때만 이 서버로 보낸다(src/lib/mail/transport.ts).
 *
 * 계정: users 에 있는 아이디·비밀번호만 로그인된다. 틀리면 535(인증 실패)로 답한다.
 */
import type { AddressInfo } from "node:net";
import { SMTPServer } from "smtp-server";
import { simpleParser, type ParsedMail } from "mailparser";

export interface ReceivedMail {
  envelope: { from: string | null; to: string[] };
  authUser: string | null;
  raw: Buffer;
  parsed: ParsedMail;
}

export interface MockSmtp {
  port: number;
  messages: ReceivedMail[];
  /** 로그인 시도 기록(아이디만) */
  logins: Array<{ username: string; ok: boolean }>;
  waitFor(count: number, timeoutMs?: number): Promise<ReceivedMail[]>;
  reset(): void;
  close(): Promise<void>;
}

export async function startMockSmtp(opts: { port?: number; host?: string; users: Record<string, string> }): Promise<MockSmtp> {
  const messages: ReceivedMail[] = [];
  const logins: MockSmtp["logins"] = [];
  const server = new SMTPServer({
    secure: false,
    disabledCommands: ["STARTTLS"],
    allowInsecureAuth: true,
    authOptional: false,
    logger: false,
    size: 40 * 1024 * 1024,
    onAuth(auth, _session, callback) {
      const ok = opts.users[auth.username ?? ""] === auth.password;
      logins.push({ username: auth.username ?? "", ok });
      if (!ok) {
        const err = new Error("5.7.8 Username and Password not accepted") as Error & { responseCode: number };
        err.responseCode = 535;
        return callback(err);
      }
      callback(null, { user: auth.username });
    },
    onData(stream, session, callback) {
      const chunks: Buffer[] = [];
      stream.on("data", (c: Buffer) => chunks.push(c));
      stream.on("end", () => {
        const raw = Buffer.concat(chunks);
        simpleParser(raw)
          .then((parsed) => {
            messages.push({
              envelope: {
                from: session.envelope.mailFrom ? session.envelope.mailFrom.address : null,
                to: session.envelope.rcptTo.map((r) => r.address),
              },
              authUser: typeof session.user === "string" ? session.user : null,
              raw,
              parsed,
            });
            callback();
          })
          .catch((err: Error) => callback(err));
      });
    },
  });
  const host = opts.host ?? "127.0.0.1";
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(opts.port ?? 0, host, () => resolve());
  });
  const port = (server.server.address() as AddressInfo).port;

  return {
    port,
    messages,
    logins,
    async waitFor(count, timeoutMs = 15_000) {
      const start = Date.now();
      while (messages.length < count) {
        if (Date.now() - start > timeoutMs) throw new Error(`메일 ${count}통을 기다렸지만 ${messages.length}통만 받았어요`);
        await new Promise((r) => setTimeout(r, 50));
      }
      return messages.slice(0, count);
    },
    reset() {
      messages.length = 0;
      logins.length = 0;
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

/** mailparser 주소 값(AddressObject | AddressObject[]) → 주소 목록 */
export function addressesOf(value: ParsedMail["to"] | ParsedMail["cc"]): string[] {
  if (!value) return [];
  const list = Array.isArray(value) ? value : [value];
  return list.flatMap((a) => a.value.map((v) => v.address ?? "")).filter(Boolean);
}
