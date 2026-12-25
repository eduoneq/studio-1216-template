import { describe, expect, it } from "vitest";
import { buildMime, encodeHeaderValue, formatAddress, normalizeEmails, safeFileName } from "@/lib/google/mime";
import { googleAppError, parseGoogleError } from "@/lib/google/errors";
import { capabilitiesFromScopes, googleCallbackMessage, googleConnectGuideText, missingPermissions, requestedScopes, GOOGLE_SCOPES } from "@/lib/google/catalog";
import { decodeWords, parseMail } from "../mocks/mime-parse";

describe("메일 원문 — 한글 제목·첨부 이름 (RFC 2047 · RFC 2231)", () => {
  it("ASCII 제목은 그대로, 한글 제목은 encoded-word 로 바꾸고 단어마다 75자 이하로 접는다", () => {
    expect(encodeHeaderValue("Hello world")).toBe("Hello world");
    const subject = "[하고잡] 김하늘 대표 인터뷰 원고 전달드립니다 — 퇴사 후 동네 빵집을 연 3년, 실패와 다시 일어선 이야기";
    const enc = encodeHeaderValue(subject);
    const words = enc.split("\r\n ");
    expect(words.length).toBeGreaterThan(2);
    for (const w of words) {
      expect(w).toMatch(/^=\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=$/);
      expect(w.length).toBeLessThanOrEqual(75);
    }
    expect(decodeWords(enc.replace(/\r\n /g, " "))).toBe(subject);
  });

  it("머리글 값의 줄바꿈을 지워 머리글을 끼워 넣지 못한다", () => {
    const mime = buildMime({ to: ["a@example.com"], subject: "제목\r\nBcc: evil@example.com", text: "본문" }).toString("utf8");
    const head = mime.split("\r\n\r\n")[0]!;
    expect(head).not.toMatch(/^Bcc:/m);
    expect(decodeWords(parseMail(mime).headers.subject!)).toContain("Bcc: evil@example.com");
  });

  it("보낸 사람 표시 이름(한글)과 주소, 첨부 PDF(한글 파일 이름)를 따로 만든 읽개로 다시 풀 수 있다", () => {
    const pdf = Buffer.from("%PDF-1.4\n" + "x".repeat(300) + "\n%%EOF");
    const mime = buildMime({
      from: { email: "hagojob101@gmail.com", name: "하고잡" },
      to: ["guest@example.com", "hagojob101@gmail.com"],
      subject: "[하고잡] 인터뷰 원고 전달드립니다",
      text: "안녕하세요.\n원고를 보내 드려요.\n\n문서 링크: https://docs.google.com/document/d/abc/edit",
      attachments: [{ filename: "하고잡 촬영 대본 — 김하늘 대표.pdf", contentType: "application/pdf", data: pdf }],
    }).toString("utf8");
    expect(mime).toMatch(/^MIME-Version: 1\.0$/m);
    expect(mime).toMatch(/^Content-Type: multipart\/mixed; boundary="studio1216-[0-9a-f]+"$/m);
    expect(mime).toContain("filename*=UTF-8''");
    for (const line of mime.split("\r\n")) expect(line.length).toBeLessThanOrEqual(998);
    const m = parseMail(mime);
    expect(m.subject).toBe("[하고잡] 인터뷰 원고 전달드립니다");
    expect(m.from).toBe("하고잡 <hagojob101@gmail.com>");
    expect(m.to).toBe("guest@example.com, hagojob101@gmail.com");
    expect(m.text).toBe("안녕하세요.\r\n원고를 보내 드려요.\r\n\r\n문서 링크: https://docs.google.com/document/d/abc/edit");
    expect(m.attachments).toHaveLength(1);
    expect(m.attachments[0]!.filename).toBe("하고잡 촬영 대본 — 김하늘 대표.pdf");
    expect(m.attachments[0]!.contentType).toBe("application/pdf");
    expect(m.attachments[0]!.data.equals(pdf)).toBe(true);
  });

  it("첨부가 없으면 text/plain 한 부분, ASCII 이름에 특수 문자가 있으면 따옴표로 감싼다", () => {
    const mime = buildMime({ to: ["a@example.com"], subject: "Hi", text: "plain" }).toString("utf8");
    expect(mime).toMatch(/^Content-Type: text\/plain; charset=UTF-8$/m);
    expect(parseMail(mime).text).toBe("plain");
    expect(formatAddress({ email: "a@example.com", name: "Kim, Studio" })).toBe('"Kim, Studio" <a@example.com>');
  });

  it("주소 정리: 쉼표·세미콜론·줄바꿈으로 나누고 중복(대소문자 무시)과 잘못된 주소를 가른다", () => {
    expect(normalizeEmails(["a@x.com, B@x.com; a@X.com", "\nbad@", "c@y.co.kr"])).toEqual({ ok: ["a@x.com", "B@x.com", "c@y.co.kr"], bad: ["bad@"] });
    expect(safeFileName('a/b\\c:"d"\n.pdf')).toBe("a_b_c__d_.pdf");
  });
});

describe("구글 범위 · 할 수 있는 일 · 안내 문구", () => {
  it("기본은 drive.file + gmail.compose, send 로 두면 gmail.send", () => {
    expect(requestedScopes("compose")).toEqual(["openid", "email", GOOGLE_SCOPES.driveFile, GOOGLE_SCOPES.gmailCompose]);
    expect(requestedScopes("send")).toContain(GOOGLE_SCOPES.gmailSend);
    expect(capabilitiesFromScopes([GOOGLE_SCOPES.driveFile, GOOGLE_SCOPES.gmailCompose])).toEqual({ googleDocs: true, gmailDraft: true, gmailSend: true });
    expect(capabilitiesFromScopes([GOOGLE_SCOPES.driveFile, GOOGLE_SCOPES.gmailSend])).toEqual({ googleDocs: true, gmailDraft: false, gmailSend: true });
    expect(missingPermissions([GOOGLE_SCOPES.gmailSend], "compose")).toEqual(["구글 문서 만들기·공유", "Gmail 임시보관함"]);
    expect(missingPermissions([GOOGLE_SCOPES.driveFile, GOOGLE_SCOPES.gmailSend], "send")).toEqual([]);
  });

  it("대표님께 보낼 연결 안내는 설정 바로가기와 3단계, 콜백 사유는 표에 있는 문구만 보인다", () => {
    const text = googleConnectGuideText("https://studio-1216.vercel.app");
    expect(text.split("\n")).toHaveLength(4);
    expect(text).toContain("https://studio-1216.vercel.app/settings?connect=google");
    expect(text).toContain("'구글 계정 연결'을 눌러요");
    expect(googleCallbackMessage("access_denied")).toContain("허용하지 않아");
    expect(googleCallbackMessage("<script>")).toBe(googleCallbackMessage("unknown"));
  });
});

describe("구글 오류 → 원인별 한국어 사유", () => {
  const api = (status: number, reason: string, message = "x") => parseGoogleError(status, JSON.stringify({ error: { code: status, message, status: "X", errors: [{ reason }] } }));
  it.each([
    ["oauth", parseGoogleError(400, JSON.stringify({ error: "invalid_grant", error_description: "Token has been expired or revoked." })), "GOOGLE_RECONNECT"],
    ["drive", api(403, "insufficientPermissions"), "GOOGLE_SCOPE_MISSING"],
    ["gmail", parseGoogleError(403, JSON.stringify({ error: { code: 403, details: [{ reason: "ACCESS_TOKEN_SCOPE_INSUFFICIENT" }] } })), "GOOGLE_SCOPE_MISSING"],
    ["gmail", api(429, "rateLimitExceeded"), "GOOGLE_QUOTA"],
    ["drive", api(403, "userRateLimitExceeded"), "GOOGLE_QUOTA"],
    ["gmail", api(400, "invalidArgument", "Invalid To header"), "GOOGLE_BAD_ADDRESS"],
    ["gmail", api(403, "accessNotConfigured", "Gmail API has not been used"), "GOOGLE_API_DISABLED"],
    ["drive", api(403, "exportSizeLimitExceeded"), "GOOGLE_TOO_LARGE"],
    ["drive", api(404, "notFound"), "GOOGLE_NOT_FOUND"],
    ["gmail", api(503, "backendError"), "GOOGLE_UNAVAILABLE"],
    ["gmail", api(429, "x", "Mail sending limit exceeded"), "GOOGLE_SEND_LIMIT"],
    ["oauth", parseGoogleError(401, JSON.stringify({ error: "invalid_client" })), "GOOGLE_NOT_CONFIGURED"],
  ] as const)("%s %j → %s", (service, parsed, code) => {
    const err = googleAppError(service, parsed, 30);
    expect(err.code).toBe(code);
    expect(err.message).toMatch(/[가-힣]/);
    expect(err.detail ?? "").not.toMatch(/ya29|refresh/);
    if (code === "GOOGLE_QUOTA") {
      expect(err.retryable).toBe(true);
      expect(err.retryAfterMs).toBe(30_000);
    }
  });
});
