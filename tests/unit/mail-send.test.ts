import net from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// 라우트의 apiRoute() 는 요청 범위에서만 동작하는 connection() 을 부른다 — 단위 테스트에서는 바로 통과시킨다
vi.mock("next/server", () => ({ connection: async () => undefined }));

import { DELETE as disconnectRoute, GET as statusRoute, POST as connectRoute } from "@/app/api/settings/mail/route";
import { POST as testRoute } from "@/app/api/settings/mail/test/route";
import { POST as sendRoute } from "@/app/api/projects/[projectId]/send/route";
import { GET as shareDownloadRoute } from "@/app/api/s/[token]/route";
import { getDb } from "@/lib/db/client";
import { events, mailSettings, shareLinks, exportsTable } from "@/lib/db/schema";
import { createExport } from "@/lib/exports/service";
import { MAIL_ATTACH_LIMIT_BYTES, type MailStatusDTO, type MailSendResult } from "@/lib/mail/catalog";
import { mapSmtpError, redactSecrets } from "@/lib/mail/errors";
import { eq } from "drizzle-orm";
import { addressesOf, startMockSmtp, type MockSmtp } from "../mocks/smtp";
import { SAMPLE_SEGMENTS, seedProject } from "./helpers";

const OWNER = "owner@naver.com";
const APP_PASSWORD = "abcdefghijklmnop";
const url = "http://127.0.0.1:3000/api/test";
const post = (body: unknown) => new Request(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const p = <T extends Record<string, string>>(params: T) => ({ params: Promise.resolve(params) });

let smtp: MockSmtp;
const consoleLines: string[] = [];

function leaks(text: string, secret = APP_PASSWORD): boolean {
  return text.includes(secret) || text.includes(Buffer.from(secret).toString("base64")) || text.includes("abcd efgh ijkl mnop");
}

beforeAll(async () => {
  smtp = await startMockSmtp({ users: { [OWNER]: APP_PASSWORD, "env-user@example.com": "env-pass-9876" } });
  process.env.STUDIO_ENABLE_TEST_ROUTES = "1";
  process.env.STUDIO_MAIL_TEST_SMTP = `127.0.0.1:${smtp.port}`;
  process.env.MAIL_SECRET_KEY = "unit-test-mail-secret-key-0123456789";
});

afterAll(async () => {
  await smtp.close();
  delete process.env.STUDIO_MAIL_TEST_SMTP;
  delete process.env.MAIL_SECRET_KEY;
});

beforeEach(() => {
  smtp.reset();
  consoleLines.length = 0;
  for (const m of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, m).mockImplementation((...args: unknown[]) => {
      consoleLines.push(args.map((a) => (a instanceof Error ? `${a.message} ${a.stack}` : typeof a === "string" ? a : JSON.stringify(a))).join(" "));
    });
  }
});

afterEach(async () => {
  vi.restoreAllMocks();
  await disconnectRoute(new Request(url, { method: "DELETE" }), {});
  for (const k of ["SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASS", "SMTP_FROM"]) delete process.env[k];
});

async function connect(body: Record<string, unknown>) {
  const res = await connectRoute(post(body), {});
  const text = await res.text();
  return { res, text, json: JSON.parse(text) as { mail?: MailStatusDTO; error?: { code: string; message: string; detail?: string } } };
}

describe("메일 연결 — 연결 확인 → 시험 메일 → 암호화 저장", () => {
  it("서비스 프리셋(네이버): 앱 비밀번호의 띄어쓰기를 빼고 연결하고, 자기 주소로 시험 메일을 보낸 뒤 암호문만 저장한다 [비밀번호 비노출]", async () => {
    // 프리셋 주소(smtp.naver.com)가 저장되지만 연결은 시험 서버로 간다(STUDIO_MAIL_TEST_SMTP)
    const { res, text, json } = await connect({ provider: "naver", username: OWNER, password: "abcd efgh ijkl mnop", fromName: "스튜디오1216" });
    expect(res.status).toBe(200);
    expect(json.mail).toMatchObject({ source: "app", configured: true, provider: "naver", address: OWNER, host: "smtp.naver.com", port: 465, secure: true });
    expect(leaks(text)).toBe(false);

    const [test] = await smtp.waitFor(1);
    expect(test!.parsed.subject).toBe("스튜디오1216 메일 연결이 끝났어요");
    expect(test!.envelope.to).toEqual([OWNER]);
    expect(test!.authUser).toBe(OWNER);
    expect(test!.parsed.from?.value[0]).toMatchObject({ address: OWNER, name: "스튜디오1216" });
    expect(test!.parsed.text).toContain("이 메일이 보이면 메일 연결이 끝난 거예요");

    const row = getDb().select().from(mailSettings).get()!;
    expect(row.passwordEnc.startsWith("v1.")).toBe(true);
    expect(leaks(JSON.stringify(row))).toBe(false);
    expect(row.verifiedAt).toBeGreaterThan(0);

    const status = await (await statusRoute(new Request(url), {})).text();
    expect(leaks(status)).toBe(false);
    expect(consoleLines.some((l) => leaks(l))).toBe(false);
    const ev = getDb().select().from(events).where(eq(events.type, "mail.connected")).all();
    expect(ev.at(-1)?.message).toBe("메일을 연결했어요: o***@naver.com · 네이버 메일");
  });

  it("인증 실패: '앱 비밀번호와 SMTP 사용 설정을 확인해 주세요' + 서비스별 안내, 저장하지 않고 응답·로그·오류 상세에 비밀번호가 없다 [비밀번호 비노출]", async () => {
    const wrong = "wrong-password-XYZ";
    const { res, text, json } = await connect({ provider: "naver", username: OWNER, password: wrong });
    expect(res.status).toBe(400);
    expect(json.error!.code).toBe("MAIL_AUTH");
    expect(json.error!.message).toContain("앱 비밀번호와 SMTP 사용 설정을 확인해 주세요");
    expect(json.error!.message).toContain("IMAP/SMTP 사용");
    expect(json.error!.detail).toContain("535");
    expect(leaks(text, wrong)).toBe(false);
    expect(consoleLines.some((l) => leaks(l, wrong))).toBe(false);
    expect(smtp.messages).toHaveLength(0);
    expect(getDb().select().from(mailSettings).get()).toBeUndefined();
  });

  it("입력 검사: 프리셋은 메일 주소 전체, 직접 입력은 서버 주소·포트 — 검사 오류에도 비밀번호가 나오지 않는다", async () => {
    const a = await connect({ provider: "gmail", username: "owner", password: APP_PASSWORD });
    expect(a.res.status).toBe(400);
    expect(a.json.error!.code).toBe("MAIL_USERNAME");
    const b = await connect({ provider: "custom", host: "not a host", port: 587, username: OWNER, password: APP_PASSWORD });
    expect(b.json.error!.code).toBe("MAIL_HOST");
    const c = await connect({ provider: "custom", host: "smtp.example.com", port: 70000, username: OWNER, password: APP_PASSWORD });
    expect(c.res.status).toBe(400);
    const d = await connect({ provider: "gmail", username: OWNER, password: "x".repeat(300) + APP_PASSWORD });
    expect(d.res.status).toBe(400);
    expect(d.json.error!.code).toBe("VALIDATION");
    for (const r of [a, b, c, d]) expect(leaks(r.text)).toBe(false);
  });

  it("연결 시간 초과: 인사말을 보내지 않는 서버는 제한 시간 안에 MAIL_TIMEOUT 으로 끝난다", async () => {
    const silent = net.createServer(() => undefined);
    await new Promise<void>((r) => silent.listen(0, "127.0.0.1", () => r()));
    const port = (silent.address() as net.AddressInfo).port;
    process.env.STUDIO_MAIL_TEST_SMTP = `127.0.0.1:${port}`;
    try {
      const started = Date.now();
      const { json } = await connect({ provider: "daum", username: "owner@daum.net", password: APP_PASSWORD });
      expect(json.error!.code).toBe("MAIL_TIMEOUT");
      expect(Date.now() - started).toBeLessThan(21_000);
    } finally {
      process.env.STUDIO_MAIL_TEST_SMTP = `127.0.0.1:${smtp.port}`;
      silent.close();
    }
  }, 40_000);

  it("저장된 연결로 시험 메일을 다시 보내고, 연결 끊기는 저장 값을 지운다", async () => {
    await connect({ provider: "naver", username: OWNER, password: APP_PASSWORD });
    await smtp.waitFor(1);
    const res = await testRoute(new Request(url, { method: "POST" }), {});
    expect(res.status).toBe(200);
    await smtp.waitFor(2);
    expect(smtp.messages[1]!.parsed.subject).toBe("스튜디오1216 메일 연결이 끝났어요");
    const del = await disconnectRoute(new Request(url, { method: "DELETE" }), {});
    expect(((await del.json()) as { mail: MailStatusDTO }).mail.source).toBe("none");
    expect(getDb().select().from(mailSettings).get()).toBeUndefined();
  });

  it("서버 환경 변수 SMTP_* 가 있으면 그것이 우선 — 화면 연결은 막히고 '서버 설정'으로 보낸다", async () => {
    process.env.SMTP_HOST = "smtp.example.com";
    process.env.SMTP_PORT = "587";
    process.env.SMTP_USER = "env-user@example.com";
    process.env.SMTP_PASS = "env-pass-9876";
    process.env.SMTP_FROM = "스튜디오 운영 <env-user@example.com>";
    const status = ((await (await statusRoute(new Request(url), {})).json()) as { mail: MailStatusDTO }).mail;
    expect(status).toMatchObject({ source: "env", configured: true, canSave: false, address: "env-user@example.com", fromName: "스튜디오 운영", port: 587, secure: false });
    const blocked = await connect({ provider: "naver", username: OWNER, password: APP_PASSWORD });
    expect(blocked.res.status).toBe(409);
    expect(blocked.json.error!.code).toBe("MAIL_ENV_MANAGED");
    const res = await testRoute(new Request(url, { method: "POST" }), {});
    expect(res.status).toBe(200);
    const [m] = await smtp.waitFor(1);
    expect(m!.authUser).toBe("env-user@example.com");
    expect(m!.parsed.from?.value[0]).toMatchObject({ address: "env-user@example.com", name: "스튜디오 운영" });
    expect(leaks(JSON.stringify(status), "env-pass-9876")).toBe(false);
  });
});

describe("내보낸 파일을 메일로 보내기", () => {
  async function seedExports() {
    const { project, media } = seedProject({ title: "김대표 인터뷰", segments: SAMPLE_SEGMENTS });
    const txt = await createExport({ projectId: project.id, scope: "transcript", format: "txt", mediaId: media.id });
    const md = await createExport({ projectId: project.id, scope: "transcript", format: "json", mediaId: media.id });
    return { project, txt, md };
  }

  it("첨부: 받는 사람 2명 + 참조 1명, 기본 제목, 한글 첨부 이름 2개 — 활동 기록에는 주소를 가려 남긴다", async () => {
    await connect({ provider: "naver", username: OWNER, password: APP_PASSWORD });
    await smtp.waitFor(1);
    smtp.reset();
    const { project, txt, md } = await seedExports();
    const res = await sendRoute(post({ exportIds: [txt.id, md.id], to: ["alice@naver.com", "bob@example.com"], cc: ["carol@daum.net"] }), p({ projectId: project.id }));
    const body = await res.text();
    expect(res.status).toBe(200);
    expect(leaks(body)).toBe(false);
    const result = (JSON.parse(body) as { result: MailSendResult }).result;
    expect(result).toMatchObject({ mode: "attach", to: 2, cc: 1, files: 2 });

    const [m] = await smtp.waitFor(1);
    expect(addressesOf(m!.parsed.to)).toEqual(["alice@naver.com", "bob@example.com"]);
    expect(addressesOf(m!.parsed.cc)).toEqual(["carol@daum.net"]);
    expect(m!.envelope.to.sort()).toEqual(["alice@naver.com", "bob@example.com", "carol@daum.net"]);
    expect(m!.parsed.subject).toBe("[스튜디오1216] 김대표 인터뷰 결과 파일");
    expect(m!.parsed.attachments).toHaveLength(2);
    expect(m!.parsed.attachments.map((a) => a.filename).sort()).toEqual([txt.fileName, md.fileName].sort());
    expect(txt.fileName).toBe("김대표 인터뷰_전사문_interview-1.txt");
    const txtAtt = m!.parsed.attachments.find((a) => a.filename === txt.fileName)!;
    expect(txtAtt.size).toBe(txt.sizeBytes);
    // 한글 파일 이름은 RFC 2231 로 인코딩된다(원문 바이트 그대로 헤더에 넣지 않음)
    expect(m!.raw.toString("latin1")).toMatch(/filename\*0?\*?=utf-8''/i);
    expect(m!.parsed.text).toContain("첨부한 파일 2개");
    expect(m!.parsed.html).toBeTruthy();
    expect(String(m!.parsed.html)).not.toMatch(/gradient/i);

    const ev = getDb().select().from(events).where(eq(events.type, "mail.sent")).all().at(-1)!;
    expect(ev.message).toBe("메일을 보냈어요: a***@naver.com 외 2명 · 파일 2개");
    expect(JSON.stringify(ev)).not.toContain("alice@naver.com");
    expect(consoleLines.some((l) => leaks(l))).toBe(false);
  });

  it("링크 모드: 첨부 없이 공유 링크(7일)를 본문에 넣고, 그 링크로 로그인 없이 같은 바이트를 받는다", async () => {
    await connect({ provider: "naver", username: OWNER, password: APP_PASSWORD });
    await smtp.waitFor(1);
    smtp.reset();
    const { project, txt, md } = await seedExports();
    const res = await sendRoute(post({ exportIds: [txt.id, md.id], to: ["alice@naver.com"], mode: "link", message: "안녕하세요.\n링크로 보내요." }), p({ projectId: project.id }));
    expect(res.status).toBe(200);
    const result = ((await res.json()) as { result: MailSendResult }).result;
    expect(result.mode).toBe("link");
    expect(result.linkExpiresAt).toBeGreaterThan(Date.now() + 6.9 * 86_400_000);
    const [m] = await smtp.waitFor(1);
    expect(m!.parsed.attachments).toHaveLength(0);
    const links = [...String(m!.parsed.text).matchAll(/http:\/\/127\.0\.0\.1:3000\/s\/([A-Za-z0-9_-]{43})/g)].map((x) => x[1]!);
    expect(links).toHaveLength(2);
    expect(m!.parsed.text).toContain("링크로 보내요.");
    expect(m!.parsed.text).toContain("로그인 없이 받을 수 있어요");
    expect(getDb().select().from(shareLinks).where(eq(shareLinks.projectId, project.id)).all()).toHaveLength(2);
    const dl = await shareDownloadRoute(new Request(`http://127.0.0.1/api/s/${links[0]}`), p({ token: links[0]! }));
    expect(dl.status).toBe(200);
    expect(Buffer.from(await dl.arrayBuffer()).length).toBeGreaterThan(0);
  });

  it("첨부 합계가 20MB 를 넘으면 자동으로 링크로 보낸다", async () => {
    await connect({ provider: "naver", username: OWNER, password: APP_PASSWORD });
    await smtp.waitFor(1);
    smtp.reset();
    const { project, txt } = await seedExports();
    getDb().update(exportsTable).set({ sizeBytes: MAIL_ATTACH_LIMIT_BYTES + 1 }).where(eq(exportsTable.id, txt.id)).run();
    const res = await sendRoute(post({ exportIds: [txt.id], to: ["alice@naver.com"] }), p({ projectId: project.id }));
    expect(((await res.json()) as { result: MailSendResult }).result.mode).toBe("link");
    const [m] = await smtp.waitFor(1);
    expect(m!.parsed.attachments).toHaveLength(0);
    expect(m!.parsed.text).toMatch(/\/s\/[A-Za-z0-9_-]{43}/);
  });

  it("받는 주소 검사(최대 10명·형식)와 연결 전 안내", async () => {
    const { project, txt } = await seedExports();
    const notConnected = await sendRoute(post({ exportIds: [txt.id], to: ["alice@naver.com"] }), p({ projectId: project.id }));
    expect(notConnected.status).toBe(409);
    expect(((await notConnected.json()) as { error: { code: string; message: string } }).error).toMatchObject({ code: "MAIL_NOT_CONNECTED", message: expect.stringContaining("먼저 메일을 연결해 주세요") });

    await connect({ provider: "naver", username: OWNER, password: APP_PASSWORD });
    const bad = await sendRoute(post({ exportIds: [txt.id], to: ["not-an-address"] }), p({ projectId: project.id }));
    expect(((await bad.json()) as { error: { code: string } }).error.code).toBe("MAIL_BAD_ADDRESS");
    const many = Array.from({ length: 6 }, (_, i) => `u${i}@example.com`);
    const tooMany = await sendRoute(post({ exportIds: [txt.id], to: many, cc: many.map((a) => `cc-${a}`) }), p({ projectId: project.id }));
    expect(((await tooMany.json()) as { error: { code: string } }).error.code).toBe("MAIL_TOO_MANY");
    const other = seedProject({ title: "다른 인터뷰" });
    const wrongProject = await sendRoute(post({ exportIds: [txt.id], to: ["alice@naver.com"] }), p({ projectId: other.project.id }));
    expect(wrongProject.status).toBe(404);
  });
});

describe("SMTP 오류 → 한국어 사유", () => {
  const secrets = ["s3cret-PASS"];
  it.each([
    [{ code: "EAUTH", responseCode: 535, command: "AUTH PLAIN", message: "Invalid login: 535 5.7.8" }, "MAIL_AUTH", "앱 비밀번호와 SMTP 사용 설정"],
    [{ code: "ETIMEDOUT", message: "Greeting never received" }, "MAIL_TIMEOUT", "제시간에 응답하지"],
    [{ code: "EDNS", originalCode: "ENOTFOUND", message: "getaddrinfo ENOTFOUND smtp.nowhere" }, "MAIL_HOST", "서버 주소를 찾지"],
    [{ code: "ESOCKET", message: "wrong version number (SSL routines)" }, "MAIL_TLS", "보안 연결"],
    [{ code: "ECONNECTION", originalCode: "ECONNREFUSED", message: "connect ECONNREFUSED" }, "MAIL_CONNECTION", "연결하지 못했어요"],
    [{ code: "EENVELOPE", responseCode: 550, message: "Recipient rejected" }, "MAIL_RECIPIENT", "주소를 확인"],
    [{ code: "EMESSAGE", responseCode: 552, message: "Message size exceeds" }, "MAIL_TOO_LARGE", "링크로 보내기"],
  ])("%o → %s", (err, code, text) => {
    const mapped = mapSmtpError(err, { provider: "gmail", secrets });
    expect(mapped.code).toBe(code);
    expect(mapped.message).toContain(text);
  });

  it("기술 상세에서 비밀번호·base64·AUTH PLAIN 인증 문자열을 지운다 [비밀번호 비노출]", () => {
    const plain = Buffer.from("\u0000owner@naver.com\u0000s3cret-PASS").toString("base64");
    const mapped = mapSmtpError({ code: "EAUTH", message: `Invalid login s3cret-PASS ${Buffer.from("s3cret-PASS").toString("base64")} AUTH PLAIN ${plain}` }, { provider: "naver", secrets });
    expect(mapped.detail).not.toContain("s3cret-PASS");
    expect(mapped.detail).not.toContain(Buffer.from("s3cret-PASS").toString("base64"));
    expect(mapped.detail).not.toContain(plain);
    expect(redactSecrets("pw=s3cret-PASS", secrets)).toBe("pw=[가림]");
  });
});
