import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { GOOGLE_MOCK_CLIENT_ID, GOOGLE_MOCK_CLIENT_SECRET, handleGoogle, resetGoogleMock } from "../mocks/google";
import { mockState, readBody } from "../mocks/shared";
import { parseMail } from "../mocks/mime-parse";
import { resetConfigForTests } from "@/lib/server/config";
import { AppError } from "@/lib/server/errors";
import { beginGoogleConnect, completeGoogleConnect, disconnectGoogle, getGoogleStatus } from "@/lib/google/service";
import { deliverScriptViaGoogle, deliveryPartial, googleDeliveryCapabilities } from "@/lib/google/delivery";
import { clearGoogleTokenCache, getAccessToken } from "@/lib/google/client";
import { createDocFromHtml, exportPdf, shareDoc } from "@/lib/google/drive";
import { gmailCreateDraft, gmailSend } from "@/lib/google/gmail";
import { getGoogleAccount } from "@/lib/google/repo";
import { canSaveGoogleToken, getGoogleKey, GoogleSecretError, requireGoogleKey, seal, unseal } from "@/lib/google/secret";

/**
 * 구글 계정 연결 — 가짜 구글 서버(tests/mocks/google.ts)를 이 프로세스에 띄워 실제 HTTP 로 확인한다.
 * 연결(state·PKCE) → 상태 연결됨 → 문서 만들기·공유·PDF·임시보관함·보내기 → 오류 사유 → 토큰 만료 → 끊기(폐기).
 */

const ORIGIN = "http://127.0.0.1:3470";
let server: http.Server;
let base = "";

async function inspect() {
  return (await (await fetch(`${base}/google/__inspect`)).json()) as {
    docs: Array<{ id: string; name: string; mimeType: string; html: string }>;
    permissions: Array<{ fileId: string; email: string; role: string; notify: boolean }>;
    sent: Array<{ raw: string }>;
    drafts: Array<{ raw: string }>;
    revoked: string[];
    authRequests: Array<Record<string, string>>;
    liveRefreshTokens: number;
  };
}

function setMode(m: Record<string, unknown> | undefined) {
  mockState.google = m;
}

/** 구글 동의 화면에서 '허용'(또는 '취소')을 누른 것처럼 콜백 주소의 값을 받는다 */
async function consent(url: string, choice: "allow" | "deny" = "allow"): Promise<URLSearchParams> {
  const html = await (await fetch(url)).text();
  const m = new RegExp(`data-testid="mock-google-${choice}" href="([^"]+)"`).exec(html);
  if (!m) throw new Error(`consent page without ${choice}: ${html.slice(0, 200)}`);
  return new URL(m[1]!.replace(/&amp;/g, "&")).searchParams;
}

async function connect(): Promise<void> {
  const { url, cookieValue } = beginGoogleConnect(ORIGIN);
  const outcome = await completeGoogleConnect(await consent(url), cookieValue);
  expect(outcome).toMatchObject({ ok: true });
}

beforeAll(async () => {
  server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const [, service, ...rest] = url.pathname.split("/");
    if (service !== "google") return void res.writeHead(404).end();
    await handleGoogle({ method: req.method ?? "GET", path: "/" + rest.join("/"), url, headers: req.headers, body: await readBody(req), port: 0 }, res);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
});

beforeEach(async () => {
  process.env.GOOGLE_CLIENT_ID = GOOGLE_MOCK_CLIENT_ID;
  process.env.GOOGLE_CLIENT_SECRET = GOOGLE_MOCK_CLIENT_SECRET;
  process.env.GOOGLE_API_BASE_URL = `${base}/google`;
  delete process.env.GOOGLE_GMAIL_SCOPE;
  delete process.env.GOOGLE_TOKEN_KEY;
  delete process.env.GOOGLE_REDIRECT_URI;
  delete process.env.VERCEL;
  resetConfigForTests();
  setMode(undefined);
  resetGoogleMock();
  clearGoogleTokenCache();
  await disconnectGoogle();
  resetGoogleMock();
});

describe("구글 계정 연결 상태", () => {
  it("클라이언트 ID·비밀값이 없으면 '개발자 설정 필요' 상태와 넣을 리디렉션 URI 를 알려 준다", () => {
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;
    const s = getGoogleStatus(ORIGIN);
    expect(s.state).toBe("unconfigured");
    expect(s.missingEnv).toEqual(["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"]);
    expect(s.redirectUri).toBe(`${ORIGIN}/api/settings/google/callback`);
    expect(googleDeliveryCapabilities()).toMatchObject({ googleDocs: false, gmailDraft: false, gmailSend: false, reason: expect.stringContaining("개발자 설정") });
    process.env.GOOGLE_REDIRECT_URI = "https://studio-1216.vercel.app/api/settings/google/callback";
    expect(getGoogleStatus(ORIGIN).redirectUri).toBe("https://studio-1216.vercel.app/api/settings/google/callback");
  });

  it("연결 시작 주소: offline·consent·PKCE S256·state, 범위는 openid·email·drive.file·gmail.compose", () => {
    expect(getGoogleStatus(ORIGIN).state).toBe("needs_connect");
    const { url, cookieValue } = beginGoogleConnect(ORIGIN);
    const q = new URL(url).searchParams;
    expect(url.startsWith(`${base}/google/o/oauth2/v2/auth?`)).toBe(true);
    expect(q.get("client_id")).toBe(GOOGLE_MOCK_CLIENT_ID);
    expect(q.get("redirect_uri")).toBe(`${ORIGIN}/api/settings/google/callback`);
    expect(q.get("response_type")).toBe("code");
    expect(q.get("access_type")).toBe("offline");
    expect(q.get("prompt")).toBe("consent");
    expect(q.get("code_challenge_method")).toBe("S256");
    expect(q.get("code_challenge")).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(q.get("scope")!.split(" ")).toEqual(["openid", "email", "https://www.googleapis.com/auth/drive.file", "https://www.googleapis.com/auth/gmail.compose"]);
    // 쿠키는 암호문 — state·verifier 가 그대로 보이지 않는다
    expect(cookieValue).toMatch(/^v1\./);
    expect(cookieValue).not.toContain(q.get("state")!);
    process.env.GOOGLE_GMAIL_SCOPE = "send";
    expect(new URL(beginGoogleConnect(ORIGIN).url).searchParams.get("scope")).toContain("gmail.send");
  });

  it("허용 → 연결됨: 계정 주소를 보이고, refresh token 은 암호문으로만 저장한다", async () => {
    await connect();
    const s = getGoogleStatus(ORIGIN);
    expect(s).toMatchObject({ state: "connected", email: "hagojob101@gmail.com", capabilities: { googleDocs: true, gmailDraft: true, gmailSend: true }, missingPermissions: [], problem: null });
    const row = getGoogleAccount()!;
    expect(row.refreshTokenEnc).toMatch(/^v1\./);
    expect(row.refreshTokenEnc).not.toContain("mock-refresh");
    expect(unseal(row.refreshTokenEnc, "refresh-token")).toMatch(/^1\/\/mock-refresh-/);
    expect(googleDeliveryCapabilities()).toEqual({ googleDocs: true, gmailDraft: true, gmailSend: true, account: "hagojob101@gmail.com", reason: null });
  });

  it("state 가 다르거나 쿠키가 없거나 취소하면 연결하지 않는다", async () => {
    const a = beginGoogleConnect(ORIGIN);
    const params = await consent(a.url);
    expect(await completeGoogleConnect(params, null)).toEqual({ ok: false, reason: "state" });
    const b = beginGoogleConnect(ORIGIN);
    expect(await completeGoogleConnect(params, b.cookieValue)).toEqual({ ok: false, reason: "state" });
    const c = beginGoogleConnect(ORIGIN);
    expect(await completeGoogleConnect(await consent(c.url, "deny"), c.cookieValue)).toMatchObject({ ok: false, reason: "access_denied" });
    expect(getGoogleStatus(ORIGIN).state).toBe("needs_connect");
  });

  it("사용자가 일부만 허용하면(구글 세부 동의) 빠진 항목을 알려 주고 그 기능은 막는다", async () => {
    setMode({ grantScopes: ["openid", "email", "https://www.googleapis.com/auth/gmail.compose"] });
    const { url, cookieValue } = beginGoogleConnect(ORIGIN);
    const out = await completeGoogleConnect(await consent(url), cookieValue);
    expect(out).toEqual({ ok: true, email: "hagojob101@gmail.com", missing: ["구글 문서 만들기·공유"] });
    expect(getGoogleStatus(ORIGIN).missingPermissions).toEqual(["구글 문서 만들기·공유"]);
    await expect(deliverScriptViaGoogle({ title: "t", html: "<p>x</p>", shareTo: [], mail: null })).rejects.toMatchObject({ code: "GOOGLE_SCOPE_MISSING" });
  });

  it("refresh token 을 주지 않으면 연결하지 않는다", async () => {
    setMode({ noRefreshToken: true });
    const { url, cookieValue } = beginGoogleConnect(ORIGIN);
    expect(await completeGoogleConnect(await consent(url), cookieValue)).toEqual({ ok: false, reason: "no_refresh" });
  });
});

describe("원고 전달 — 구글 문서 · 편집 권한 · PDF · Gmail", () => {
  const html = "<h1>하고잡 촬영 대본 — 김하늘 대표</h1><p>[오프닝] 안녕하세요.</p>";

  it("바로 보내기: 문서 만들기 → 편집 권한 공유(출연자·채널) → PDF → 메일(PDF 첨부 + 문서 링크) 기록이 순서대로 남는다", async () => {
    await connect();
    setMode({ share: "no-google-account" });
    const r = await deliverScriptViaGoogle({
      title: "[하고잡] 김하늘 대표 인터뷰 원고",
      html,
      shareTo: ["guest@naver.com", "hagojob101@gmail.com"],
      mail: { to: ["guest@naver.com", "hagojob101@gmail.com"], subject: "[하고잡] 인터뷰 원고 전달드립니다", text: "안녕하세요, 김하늘 대표님.\n원고를 보내 드려요.", attachPdf: true, mode: "send", fromName: "하고잡" },
    });
    expect(r.docUrl).toMatch(/^https:\/\/docs\.google\.com\/document\/d\/doc-/);
    expect(r.pdfBytes!.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    expect(r.pdfFileName).toBe("[하고잡] 김하늘 대표 인터뷰 원고.pdf");
    expect(r.messageId).toMatch(/^msg-/);
    expect(r.draftId).toBeNull();
    expect(r.log.map((l) => l.step)).toEqual(["doc", "share", "pdf", "send"]);
    expect(r.log[1]!.message).toBe("편집 권한 공유: guest@naver.com, hagojob101@gmail.com (구글 초대 메일: guest@naver.com)");
    expect(r.log[3]!.message).toBe("메일 보냄: guest@naver.com, hagojob101@gmail.com (PDF 첨부)");

    const st = await inspect();
    expect(st.docs).toHaveLength(1);
    expect(st.docs[0]!.mimeType).toBe("application/vnd.google-apps.document");
    expect(st.docs[0]!.html).toContain('<meta charset="utf-8">');
    expect(st.docs[0]!.html).toContain("하고잡 촬영 대본");
    // 구글 계정 없는 주소만 초대 메일, 나머지는 알림 없이(우리 메일에 링크)
    expect(st.permissions.map((p) => [p.email, p.role, p.notify])).toEqual([
      ["guest@naver.com", "writer", true],
      ["hagojob101@gmail.com", "writer", false],
    ]);
    const mail = parseMail(st.sent[0]!.raw);
    expect(mail.subject).toBe("[하고잡] 인터뷰 원고 전달드립니다");
    expect(mail.from).toBe("하고잡 <hagojob101@gmail.com>");
    expect(mail.to).toBe("guest@naver.com, hagojob101@gmail.com");
    expect(mail.text).toContain(`문서 링크: ${r.docUrl}`);
    expect(mail.attachments.map((a) => [a.filename, a.contentType])).toEqual([["[하고잡] 김하늘 대표 인터뷰 원고.pdf", "application/pdf"]]);
    expect(mail.attachments[0]!.data.equals(r.pdfBytes!)).toBe(true);
    expect(getGoogleStatus(ORIGIN).lastUsedAt).not.toBeNull();
  });

  it("임시보관함: 보내지 않고 Gmail 임시보관함에 넣는다", async () => {
    await connect();
    const r = await deliverScriptViaGoogle({ title: "원고", html, shareTo: ["guest@example.com"], mail: { to: ["guest@example.com"], subject: "원고", text: "본문", attachPdf: false, mode: "draft" } });
    expect(r.draftId).toMatch(/^r-/);
    expect(r.pdfBytes).toBeNull();
    expect(r.log.map((l) => l.step)).toEqual(["doc", "share", "draft"]);
    expect(r.log[2]!.message).toBe("Gmail 임시보관함에 넣음: guest@example.com");
    const st = await inspect();
    expect(st.sent).toHaveLength(0);
    expect(st.drafts).toHaveLength(1);
    expect(parseMail(st.drafts[0]!.raw).attachments).toHaveLength(0);
  });

  it("GOOGLE_GMAIL_SCOPE=send 로 연결하면 임시보관함은 막고 바로 보내기만 된다", async () => {
    process.env.GOOGLE_GMAIL_SCOPE = "send";
    await connect();
    expect(googleDeliveryCapabilities()).toMatchObject({ googleDocs: true, gmailDraft: false, gmailSend: true });
    await expect(gmailCreateDraft({ to: ["a@example.com"], subject: "s", text: "t" })).rejects.toMatchObject({ code: "GOOGLE_SCOPE_MISSING", message: expect.stringContaining("바로 보내기") });
    await expect(gmailSend({ to: ["a@example.com"], subject: "s", text: "t" })).resolves.toMatchObject({ messageId: expect.stringMatching(/^msg-/) });
  });

  it("주소가 잘못되면 문서를 만들기 전에 멈춘다", async () => {
    await connect();
    await expect(deliverScriptViaGoogle({ title: "t", html, shareTo: ["ok@example.com", "잘못된주소"], mail: null })).rejects.toMatchObject({ code: "GOOGLE_BAD_ADDRESS", message: expect.stringContaining("잘못된주소") });
    expect((await inspect()).docs).toHaveLength(0);
  });

  it("중간에 실패하면 원인별 사유를 주고, 그때까지 한 일(문서 주소·기록)을 돌려받아 문서를 다시 만들지 않고 이어 간다", async () => {
    await connect();
    setMode({ gmail: "quota" });
    let caught: unknown;
    try {
      await deliverScriptViaGoogle({ title: "원고", html, shareTo: ["guest@example.com"], mail: { to: ["guest@example.com"], subject: "원고", text: "본문", attachPdf: true, mode: "send" } });
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(AppError);
    expect(caught).toMatchObject({ code: "GOOGLE_QUOTA", retryable: true });
    const partial = deliveryPartial(caught)!;
    expect(partial.failedStep).toBe("send");
    expect(partial.log.map((l) => l.step)).toEqual(["doc", "share", "pdf"]);
    expect(partial.docId).toBeTruthy();

    setMode(undefined);
    const again = await deliverScriptViaGoogle({ title: "원고", html, shareTo: [], existingDocId: partial.docId, mail: { to: ["guest@example.com"], subject: "원고", text: "본문", attachPdf: true, mode: "send" } });
    expect(again.docId).toBe(partial.docId);
    expect(again.log.map((l) => l.step)).toEqual(["pdf", "send"]);
    expect((await inspect()).docs).toHaveLength(1);
  });

  it.each([
    [{ gmail: "bad-address" }, "GOOGLE_BAD_ADDRESS"],
    [{ gmail: "disabled" }, "GOOGLE_API_DISABLED"],
  ] as const)("Gmail 오류 %j → %s", async (m, code) => {
    await connect();
    setMode(m);
    await expect(gmailSend({ to: ["a@example.com"], subject: "s", text: "t" })).rejects.toMatchObject({ code });
  });

  it("Drive: API 꺼짐·없는 문서·PDF 한도·시간 한도를 사유로 알린다", async () => {
    await connect();
    const doc = await createDocFromHtml("원고", html);
    setMode({ exportTooLarge: true });
    await expect(exportPdf(doc.docId)).rejects.toMatchObject({ code: "GOOGLE_TOO_LARGE" });
    setMode(undefined);
    await expect(exportPdf("doc-none")).rejects.toMatchObject({ code: "GOOGLE_NOT_FOUND" });
    await expect(shareDoc(doc.docId, ["a@example.com"], "writer", { deadline: Date.now() - 1 })).rejects.toMatchObject({ code: "GOOGLE_TIMEOUT" });
    setMode({ drive: "disabled" });
    await expect(createDocFromHtml("원고", html)).rejects.toMatchObject({ code: "GOOGLE_API_DISABLED", message: expect.stringContaining("Google Drive API") });
  });
});

describe("토큰 만료·취소 · 연결 끊기 · 암호화 키", () => {
  it("refresh token 이 만료·취소되면(invalid_grant) '다시 연결 필요'로 바뀌고 전달을 막는다", async () => {
    await connect();
    setMode({ refresh: "invalid_grant" });
    clearGoogleTokenCache();
    await expect(createDocFromHtml("원고", "<p>x</p>")).rejects.toMatchObject({ code: "GOOGLE_RECONNECT" });
    const s = getGoogleStatus(ORIGIN);
    expect(s.state).toBe("reconnect");
    expect(s.problem?.message).toContain("다시 연결");
    expect(googleDeliveryCapabilities()).toMatchObject({ googleDocs: false, gmailSend: false, reason: expect.stringContaining("다시 연결") });
    await expect(deliverScriptViaGoogle({ title: "t", html: "x", shareTo: [], mail: null })).rejects.toMatchObject({ code: "GOOGLE_RECONNECT", status: 401 });
    // 다시 연결하면 연결됨으로 돌아온다
    setMode(undefined);
    await connect();
    expect(getGoogleStatus(ORIGIN).state).toBe("connected");
  });

  it("access token 은 메모리에만 두고 만료 전까지 다시 쓴다", async () => {
    await connect();
    const a = await getAccessToken();
    const b = await getAccessToken();
    expect(a).toBe(b);
    expect(await getAccessToken({ force: true })).not.toBe(a);
  });

  it("연결 끊기: 구글에 refresh token 폐기를 요청하고 저장한 연결을 지운다", async () => {
    await connect();
    const refresh = unseal(getGoogleAccount()!.refreshTokenEnc, "refresh-token");
    const out = await disconnectGoogle();
    expect(out.revoked).toBe(true);
    const st = await inspect();
    expect(st.revoked).toContain(refresh);
    expect(st.liveRefreshTokens).toBe(0);
    expect(getGoogleAccount()).toBeNull();
    expect(getGoogleStatus(ORIGIN).state).toBe("needs_connect");
  });

  it("다른 계정으로 다시 연결하면 이전 연결은 폐기한다", async () => {
    await connect();
    const first = unseal(getGoogleAccount()!.refreshTokenEnc, "refresh-token");
    setMode({ email: "studio1216@gmail.com" });
    await connect();
    expect(getGoogleAccount()!.email).toBe("studio1216@gmail.com");
    expect((await inspect()).revoked).toContain(first);
  });

  it("암호화 키가 바뀌면 저장한 연결을 풀지 못하고 '다시 연결 필요'로 바꾼다", async () => {
    await connect();
    process.env.GOOGLE_TOKEN_KEY = "changed-key-material-0123456789";
    clearGoogleTokenCache();
    await expect(getAccessToken()).rejects.toMatchObject({ code: "GOOGLE_KEY_CHANGED" });
    expect(getGoogleStatus(ORIGIN)).toMatchObject({ state: "reconnect", problem: { code: "GOOGLE_KEY_CHANGED" } });
  });

  it("암호문: 용도가 다르거나 바뀌면 TAMPERED, 키가 다르면 KEY_CHANGED", () => {
    process.env.GOOGLE_TOKEN_KEY = "key-a-material-0123456789";
    const sealed = seal("1//secret", "refresh-token");
    expect(unseal(sealed, "refresh-token")).toBe("1//secret");
    expect(() => unseal(sealed, "oauth-state")).toThrow(GoogleSecretError);
    const parts = sealed.split(".");
    parts[4] = Buffer.from("other").toString("base64url");
    expect(() => unseal(parts.join("."), "refresh-token")).toThrow(/바뀌었어요/);
    process.env.GOOGLE_TOKEN_KEY = "key-b-material-0123456789";
    try {
      unseal(sealed, "refresh-token");
      throw new Error("should fail");
    } catch (e) {
      expect((e as GoogleSecretError).reason).toBe("KEY_CHANGED");
    }
  });

  it("Vercel 에서 암호화 키 재료가 하나도 없으면 연결을 저장하지 않는다(사유 안내)", () => {
    process.env.VERCEL = "1";
    delete process.env.STUDIO_SESSION_SECRET;
    resetConfigForTests();
    try {
      expect(getGoogleKey()).toBeNull();
      expect(canSaveGoogleToken()).toBe(false);
      expect(() => requireGoogleKey()).toThrow(/GOOGLE_TOKEN_KEY/);
      process.env.STUDIO_SESSION_SECRET = "session-secret-for-test";
      expect(getGoogleKey()?.source).toBe("STUDIO_SESSION_SECRET");
      process.env.GOOGLE_TOKEN_KEY = "own-key-material";
      expect(getGoogleKey()?.source).toBe("GOOGLE_TOKEN_KEY");
    } finally {
      delete process.env.VERCEL;
      delete process.env.STUDIO_SESSION_SECRET;
      resetConfigForTests();
    }
  });
});
