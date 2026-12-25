/**
 * 가짜 구글 서버 (시험 전용) — 실제 구글을 부르지 않고 연결·문서·공유·PDF·Gmail 을 흉내 낸다.
 * 앱은 GOOGLE_API_BASE_URL=<목>/google 이면 아래 경로를 부른다(src/lib/google/env.ts).
 *
 *   GET  /o/oauth2/v2/auth                 동의 화면(허용·취소 링크) — client_id·redirect_uri·S256 challenge·offline 확인
 *   POST /token                            authorization_code(PKCE 확인) · refresh_token
 *   POST /revoke                           토큰 폐기
 *   GET  /v1/userinfo                      OpenID userinfo
 *   POST /upload/drive/v3/files            multipart 업로드 → 구글 문서
 *   POST /drive/v3/files/:id/permissions   공유
 *   GET  /drive/v3/files/:id/export        PDF
 *   POST /upload/gmail/v1/users/me/messages/send · /drafts   message/rfc822
 *   GET  /__inspect                        받은 것(문서·공유·메일·폐기) — 시험이 확인
 *   POST /__reset                          저장한 것 비우기
 * 동작 모드: POST /__mock/state { service: "google", email, grantScopes, refresh: "invalid_grant", noRefreshToken,
 *   share: "no-google-account", gmail: "quota" | "bad-address" | "disabled", drive: "disabled" }
 */
import crypto from "node:crypto";
import type http from "node:http";
import { mockState, sendJson, type MockRequest } from "./shared";

export const GOOGLE_MOCK_CLIENT_ID = "test-google-client.apps.googleusercontent.com";
export const GOOGLE_MOCK_CLIENT_SECRET = "test-google-secret";

interface Grant {
  email: string;
  scopes: string[];
}

interface Store {
  codes: Map<string, Grant & { challenge: string; method: string; redirectUri: string; clientId: string }>;
  access: Map<string, Grant & { refresh: string }>;
  refresh: Map<string, Grant & { revoked: boolean }>;
  docs: Array<{ id: string; name: string; mimeType: string; html: string; owner: string }>;
  permissions: Array<{ fileId: string; email: string; role: string; type: string; notify: boolean; message: string | null }>;
  exports: Array<{ fileId: string; bytes: number }>;
  sent: Array<{ id: string; raw: string; owner: string }>;
  drafts: Array<{ id: string; messageId: string; raw: string; owner: string }>;
  revoked: string[];
  authRequests: Array<Record<string, string>>;
}

const store: Store = {
  codes: new Map(),
  access: new Map(),
  refresh: new Map(),
  docs: [],
  permissions: [],
  exports: [],
  sent: [],
  drafts: [],
  revoked: [],
  authRequests: [],
};

export function resetGoogleMock(): void {
  store.codes.clear();
  store.access.clear();
  store.refresh.clear();
  store.docs.length = 0;
  store.permissions.length = 0;
  store.exports.length = 0;
  store.sent.length = 0;
  store.drafts.length = 0;
  store.revoked.length = 0;
  store.authRequests.length = 0;
}

function mode(): Record<string, unknown> {
  return mockState.google ?? {};
}

const SCOPE = {
  driveFile: "https://www.googleapis.com/auth/drive.file",
  gmailSend: "https://www.googleapis.com/auth/gmail.send",
  gmailCompose: "https://www.googleapis.com/auth/gmail.compose",
};

function rand(prefix: string): string {
  return `${prefix}${crypto.randomBytes(9).toString("base64url")}`;
}

function apiError(res: http.ServerResponse, code: number, status: string, message: string, reason?: string): void {
  sendJson(res, code, {
    error: {
      code,
      message,
      status,
      errors: reason ? [{ message, domain: "global", reason }] : undefined,
      details: reason ? [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason }] : undefined,
    },
  });
}

function bearer(req: MockRequest): (Grant & { refresh: string }) | null {
  const h = req.headers.authorization ?? "";
  const m = /^Bearer (.+)$/.exec(h);
  if (!m) return null;
  const grant = store.access.get(m[1]!);
  if (!grant) return null;
  if (store.refresh.get(grant.refresh)?.revoked) return null;
  return grant;
}

function form(body: Buffer): URLSearchParams {
  return new URLSearchParams(body.toString("utf8"));
}

function idToken(clientId: string, g: Grant): string {
  const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${enc({ alg: "none", typ: "JWT" })}.${enc({ iss: "https://accounts.google.com", aud: clientId, sub: `sub-${g.email}`, email: g.email, email_verified: true, iat: Math.floor(Date.now() / 1000) })}.sig`;
}

function issue(clientId: string, g: Grant, withRefresh: boolean): Record<string, unknown> {
  const access = rand("ya29.mock-");
  let refresh = "";
  if (withRefresh) {
    refresh = rand("1//mock-refresh-");
    store.refresh.set(refresh, { ...g, revoked: false });
  }
  store.access.set(access, { ...g, refresh });
  return {
    access_token: access,
    expires_in: 3599,
    token_type: "Bearer",
    scope: g.scopes.join(" "),
    ...(withRefresh && !mode().noRefreshToken ? { refresh_token: refresh } : {}),
    id_token: idToken(clientId, g),
  };
}

/** 아주 작은 PDF(문서 번호를 글자로) */
export function tinyPdf(label: string): Buffer {
  const text = label.replace(/[^\x20-\x7e]/g, "?").replace(/[()\\]/g, "");
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    null,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  const stream = `BT /F1 18 Tf 72 760 Td (${text}) Tj ET`;
  objs[3] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

function parseMultipart(contentType: string, body: Buffer): Array<{ headers: Record<string, string>; body: string }> {
  const m = /boundary="?([^";]+)"?/i.exec(contentType);
  if (!m) return [];
  const text = body.toString("utf8");
  return text
    .split(`--${m[1]}`)
    .slice(1)
    .filter((p) => !p.startsWith("--"))
    .map((p) => {
      const part = p.replace(/^\r\n/, "");
      const idx = part.indexOf("\r\n\r\n");
      const head = idx >= 0 ? part.slice(0, idx) : "";
      const content = idx >= 0 ? part.slice(idx + 4).replace(/\r\n$/, "") : part;
      const headers: Record<string, string> = {};
      for (const line of head.split("\r\n")) {
        const i = line.indexOf(":");
        if (i > 0) headers[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
      }
      return { headers, body: content };
    });
}

function consentPage(params: URLSearchParams, email: string): string {
  const redirect = params.get("redirect_uri") ?? "";
  const state = params.get("state") ?? "";
  const code = rand("mock-code-");
  store.codes.set(code, {
    email,
    scopes: (Array.isArray(mode().grantScopes) ? (mode().grantScopes as string[]) : (params.get("scope") ?? "").split(/\s+/).filter(Boolean)).map((s) =>
      s === "email" ? "https://www.googleapis.com/auth/userinfo.email" : s,
    ),
    challenge: params.get("code_challenge") ?? "",
    method: params.get("code_challenge_method") ?? "",
    redirectUri: redirect,
    clientId: params.get("client_id") ?? "",
  });
  const allow = `${redirect}?${new URLSearchParams({ code, state, scope: params.get("scope") ?? "" })}`;
  const deny = `${redirect}?${new URLSearchParams({ error: "access_denied", state })}`;
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>가짜 구글 동의 화면</title></head><body style="font-family:sans-serif;padding:32px">
<h1>가짜 구글 동의 화면 (시험용)</h1>
<p data-testid="mock-google-account">${esc(email)}</p>
<ul>${(params.get("scope") ?? "").split(/\s+/).map((s) => `<li>${esc(s)}</li>`).join("")}</ul>
<p><a data-testid="mock-google-allow" href="${esc(allow)}">허용</a> · <a data-testid="mock-google-deny" href="${esc(deny)}">취소</a></p>
</body></html>`;
}

export async function handleGoogle(req: MockRequest, res: http.ServerResponse): Promise<void> {
  const p = req.path;
  const email = typeof mode().email === "string" ? (mode().email as string) : "hagojob101@gmail.com";

  if (p === "/__reset" && req.method === "POST") {
    resetGoogleMock();
    return sendJson(res, 200, { ok: true });
  }
  if (p === "/__inspect") {
    return sendJson(res, 200, {
      docs: store.docs,
      permissions: store.permissions,
      exports: store.exports,
      sent: store.sent,
      drafts: store.drafts,
      revoked: store.revoked,
      authRequests: store.authRequests,
      liveRefreshTokens: [...store.refresh.values()].filter((r) => !r.revoked).length,
    });
  }

  // ── OAuth ──
  if (p === "/o/oauth2/v2/auth" && req.method === "GET") {
    const q = req.url.searchParams;
    store.authRequests.push(Object.fromEntries(q.entries()));
    const problems: string[] = [];
    if (q.get("client_id") !== GOOGLE_MOCK_CLIENT_ID) problems.push("client_id");
    if (q.get("response_type") !== "code") problems.push("response_type");
    if (!q.get("redirect_uri")) problems.push("redirect_uri");
    if (q.get("code_challenge_method") !== "S256" || !q.get("code_challenge")) problems.push("pkce");
    if (q.get("access_type") !== "offline") problems.push("access_type");
    if (!q.get("state")) problems.push("state");
    if (problems.length) {
      res.writeHead(400, { "content-type": "text/plain; charset=utf-8" });
      return void res.end(`invalid_request: ${problems.join(",")}`);
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    return void res.end(consentPage(q, email));
  }

  if (p === "/token" && req.method === "POST") {
    const f = form(req.body);
    if (f.get("client_id") !== GOOGLE_MOCK_CLIENT_ID || f.get("client_secret") !== GOOGLE_MOCK_CLIENT_SECRET) {
      return sendJson(res, 401, { error: "invalid_client", error_description: "The OAuth client was not found." });
    }
    if (f.get("grant_type") === "authorization_code") {
      const code = store.codes.get(f.get("code") ?? "");
      if (!code) return sendJson(res, 400, { error: "invalid_grant", error_description: "Malformed auth code." });
      store.codes.delete(f.get("code")!);
      const verifier = f.get("code_verifier") ?? "";
      const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
      if (code.method !== "S256" || challenge !== code.challenge) return sendJson(res, 400, { error: "invalid_grant", error_description: "Invalid code verifier." });
      if (f.get("redirect_uri") !== code.redirectUri) return sendJson(res, 400, { error: "redirect_uri_mismatch", error_description: "Bad Request" });
      return sendJson(res, 200, issue(code.clientId, { email: code.email, scopes: code.scopes }, true));
    }
    if (f.get("grant_type") === "refresh_token") {
      const r = store.refresh.get(f.get("refresh_token") ?? "");
      if (!r || r.revoked || mode().refresh === "invalid_grant") return sendJson(res, 400, { error: "invalid_grant", error_description: "Token has been expired or revoked." });
      const t = issue(GOOGLE_MOCK_CLIENT_ID, r, false);
      store.access.set(t.access_token as string, { email: r.email, scopes: r.scopes, refresh: f.get("refresh_token")! });
      return sendJson(res, 200, t);
    }
    return sendJson(res, 400, { error: "unsupported_grant_type" });
  }

  if (p === "/revoke" && req.method === "POST") {
    const token = form(req.body).get("token") ?? req.url.searchParams.get("token") ?? "";
    const r = store.refresh.get(token);
    if (r && !r.revoked) {
      r.revoked = true;
      store.revoked.push(token);
      return sendJson(res, 200, {});
    }
    const a = store.access.get(token);
    if (a) {
      store.access.delete(token);
      store.revoked.push(token);
      return sendJson(res, 200, {});
    }
    return sendJson(res, 400, { error: "invalid_token", error_description: "Token expired or revoked" });
  }

  if (p === "/v1/userinfo") {
    const g = bearer(req);
    if (!g) return apiError(res, 401, "UNAUTHENTICATED", "Request had invalid authentication credentials.");
    return sendJson(res, 200, { sub: `sub-${g.email}`, email: g.email, email_verified: true });
  }

  // ── Drive ──
  if (p.startsWith("/upload/drive/v3/files") || p.startsWith("/drive/v3/files")) {
    const g = bearer(req);
    if (!g) return apiError(res, 401, "UNAUTHENTICATED", "Request had invalid authentication credentials.");
    if (mode().drive === "disabled") return apiError(res, 403, "PERMISSION_DENIED", "Google Drive API has not been used in project 123 before or it is disabled.", "accessNotConfigured");
    if (!g.scopes.includes(SCOPE.driveFile)) return apiError(res, 403, "PERMISSION_DENIED", "Request had insufficient authentication scopes.", "ACCESS_TOKEN_SCOPE_INSUFFICIENT");

    if (p === "/upload/drive/v3/files" && req.method === "POST") {
      if (req.url.searchParams.get("uploadType") !== "multipart") return apiError(res, 400, "INVALID_ARGUMENT", "uploadType", "badRequest");
      const parts = parseMultipart(String(req.headers["content-type"] ?? ""), req.body);
      const meta = JSON.parse(parts[0]?.body ?? "{}") as { name?: string; mimeType?: string };
      if (!parts[0]?.headers["content-type"]?.startsWith("application/json")) return apiError(res, 400, "INVALID_ARGUMENT", "metadata part must be JSON", "badRequest");
      const id = rand("doc-");
      store.docs.push({ id, name: meta.name ?? "Untitled", mimeType: meta.mimeType ?? "", html: parts[1]?.body ?? "", owner: g.email });
      return sendJson(res, 200, { id, name: meta.name, mimeType: meta.mimeType, webViewLink: `https://docs.google.com/document/d/${id}/edit?usp=drivesdk` });
    }
    const perm = /^\/drive\/v3\/files\/([^/]+)\/permissions$/.exec(p);
    if (perm && req.method === "POST") {
      const fileId = decodeURIComponent(perm[1]!);
      if (!store.docs.some((d) => d.id === fileId)) return apiError(res, 404, "NOT_FOUND", `File not found: ${fileId}.`, "notFound");
      const body = JSON.parse(req.body.toString("utf8") || "{}") as { type?: string; role?: string; emailAddress?: string };
      const notify = req.url.searchParams.get("sendNotificationEmail") !== "false";
      if (mode().share === "no-google-account" && !notify && /@(naver\.com|daum\.net)$/i.test(body.emailAddress ?? "")) {
        return apiError(res, 400, "INVALID_ARGUMENT", "Bad Request. User message: \"You are trying to invite a person without a Google account. Notify people must be checked.\"", "invalidSharingRequest");
      }
      store.permissions.push({ fileId, email: body.emailAddress ?? "", role: body.role ?? "", type: body.type ?? "", notify, message: req.url.searchParams.get("emailMessage") });
      return sendJson(res, 200, { id: rand("perm-") });
    }
    const exp = /^\/drive\/v3\/files\/([^/]+)\/export$/.exec(p);
    if (exp && req.method === "GET") {
      const fileId = decodeURIComponent(exp[1]!);
      if (!store.docs.some((d) => d.id === fileId)) return apiError(res, 404, "NOT_FOUND", `File not found: ${fileId}.`, "notFound");
      if (mode().exportTooLarge) return apiError(res, 403, "PERMISSION_DENIED", "This file is too large to be exported.", "exportSizeLimitExceeded");
      if (req.url.searchParams.get("mimeType") !== "application/pdf") return apiError(res, 400, "INVALID_ARGUMENT", "mimeType", "badRequest");
      const pdf = tinyPdf(`studio1216 ${fileId}`);
      store.exports.push({ fileId, bytes: pdf.length });
      res.writeHead(200, { "content-type": "application/pdf" });
      return void res.end(pdf);
    }
    return apiError(res, 404, "NOT_FOUND", "unknown drive path", "notFound");
  }

  // ── Gmail ──
  if (p.startsWith("/upload/gmail/v1/users/me/")) {
    const g = bearer(req);
    if (!g) return apiError(res, 401, "UNAUTHENTICATED", "Request had invalid authentication credentials.");
    if (mode().gmail === "disabled") return apiError(res, 403, "PERMISSION_DENIED", "Gmail API has not been used in project 123 before or it is disabled.", "accessNotConfigured");
    if (String(req.headers["content-type"] ?? "") !== "message/rfc822") return apiError(res, 400, "INVALID_ARGUMENT", "Media type not supported", "badContent");
    const raw = req.body.toString("utf8");
    const isDraft = p === "/upload/gmail/v1/users/me/drafts";
    const canCompose = g.scopes.includes(SCOPE.gmailCompose);
    const canSend = canCompose || g.scopes.includes(SCOPE.gmailSend);
    if ((isDraft && !canCompose) || (!isDraft && !canSend)) return apiError(res, 403, "PERMISSION_DENIED", "Request had insufficient authentication scopes.", "ACCESS_TOKEN_SCOPE_INSUFFICIENT");
    if (mode().gmail === "quota") return apiError(res, 429, "RESOURCE_EXHAUSTED", "User-rate limit exceeded.  Retry after 2026-12-23T09:00:00.000Z", "rateLimitExceeded");
    if (mode().gmail === "bad-address") return apiError(res, 400, "INVALID_ARGUMENT", "Invalid To header", "invalidArgument");
    if (!/^To: /m.test(raw)) return apiError(res, 400, "INVALID_ARGUMENT", "Recipient address required", "invalidArgument");
    if (isDraft && req.method === "POST") {
      const id = rand("r-");
      const messageId = rand("msg-");
      store.drafts.push({ id, messageId, raw, owner: g.email });
      return sendJson(res, 200, { id, message: { id: messageId, threadId: messageId, labelIds: ["DRAFT"] } });
    }
    if (p === "/upload/gmail/v1/users/me/messages/send" && req.method === "POST") {
      const id = rand("msg-");
      store.sent.push({ id, raw, owner: g.email });
      return sendJson(res, 200, { id, threadId: id, labelIds: ["SENT"] });
    }
  }

  sendJson(res, 404, { error: { code: 404, message: `unknown google mock path ${req.method} ${p}`, status: "NOT_FOUND" } });
}
