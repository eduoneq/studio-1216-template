import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { GOOGLE_MOCK_CLIENT_ID, GOOGLE_MOCK_CLIENT_SECRET, handleGoogle, resetGoogleMock } from "../mocks/google";
import { mockState, readBody } from "../mocks/shared";
import { parseMail } from "../mocks/mime-parse";
import { addressesOf, startMockSmtp, type MockSmtp } from "../mocks/smtp";
import { resetConfigForTests } from "@/lib/server/config";
import { AppError, describeError } from "@/lib/server/errors";
import { beginGoogleConnect, completeGoogleConnect, disconnectGoogle } from "@/lib/google/service";
import { clearGoogleTokenCache } from "@/lib/google/client";
import { claimNextJob, completeJob, failJob, getJob } from "@/lib/jobs/queue";
import { createProject } from "@/lib/projects/repo";
import { createMediaSlot, updateMedia } from "@/lib/media/repo";
import { writeTranscriptFromStt } from "@/lib/transcripts/repo";
import { copyReviewItem, listReviewItems, saveReviewItem } from "@/lib/review";
import { deliveryCapabilities } from "@/lib/script/bridges";
import { deliverScript } from "@/lib/script/delivery";
import { scriptHandler } from "@/lib/script/job";
import { listDeliveryLogs } from "@/lib/script/logs";
import { getScriptResponse, saveScriptEdits, startScriptGeneration } from "@/lib/script/repo";
import { SAMPLE_SEGMENTS } from "./helpers";

/**
 * ④ 원고 보내기 — 가짜 구글 서버(tests/mocks/google.ts)와 시험용 SMTP(tests/mocks/smtp.ts)로 실제 HTTP·SMTP 를 거쳐 확인한다.
 * 구글: 문서 만들기 → 편집 권한 공유 → Gmail(문서 PDF 첨부 + 링크). 일부만 성공하면 한 일만 기록하고 문서를 다시 만들지 않는다.
 * 메일 연결만: DOCX 첨부로 바로 보내기. 기록의 메일 주소는 가린다. 검수 등록부 항목 script.draft.
 */

const ORIGIN = "http://127.0.0.1:3470";
const GUEST = "hong.guest@example.com";
const CHANNEL = "team@hagojob.kr";
const OWNER = "owner@naver.com";
const APP_PASSWORD = "abcdefghijklmnop";

let server: http.Server;
let base = "";
let smtp: MockSmtp;

async function inspect() {
  return (await (await fetch(`${base}/google/__inspect`)).json()) as {
    docs: Array<{ id: string; name: string; html: string }>;
    permissions: Array<{ fileId: string; email: string; role: string }>;
    sent: Array<{ raw: string }>;
    drafts: Array<{ raw: string }>;
  };
}

async function connectGoogle(): Promise<void> {
  const { url, cookieValue } = beginGoogleConnect(ORIGIN);
  const html = await (await fetch(url)).text();
  const m = /data-testid="mock-google-allow" href="([^"]+)"/.exec(html);
  if (!m) throw new Error("consent page without allow");
  const outcome = await completeGoogleConnect(new URL(m[1]!.replace(/&amp;/g, "&")).searchParams, cookieValue);
  expect(outcome).toMatchObject({ ok: true });
}

function useSmtp(): void {
  process.env.SMTP_HOST = "smtp.example.com";
  process.env.SMTP_PORT = "587";
  process.env.SMTP_USER = OWNER;
  process.env.SMTP_PASS = APP_PASSWORD;
  process.env.SMTP_FROM = `스튜디오 운영 <${OWNER}>`;
  resetConfigForTests();
}

function noGoogle(): void {
  delete process.env.GOOGLE_CLIENT_ID;
  delete process.env.GOOGLE_CLIENT_SECRET;
  resetConfigForTests();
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
  smtp = await startMockSmtp({ users: { [OWNER]: APP_PASSWORD } });
  process.env.STUDIO_ENABLE_TEST_ROUTES = "1";
  process.env.STUDIO_MAIL_TEST_SMTP = `127.0.0.1:${smtp.port}`;
  process.env.MAIL_SECRET_KEY = "unit-test-mail-secret-key-0123456789";
});

afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  await smtp.close();
  for (const k of ["STUDIO_MAIL_TEST_SMTP", "MAIL_SECRET_KEY", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_API_BASE_URL"]) delete process.env[k];
  resetConfigForTests();
});

beforeEach(async () => {
  for (const k of ["LLM_PROVIDER", "ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL", "GOOGLE_GMAIL_SCOPE", "GOOGLE_TOKEN_KEY", "GOOGLE_REDIRECT_URI", "VERCEL"]) delete process.env[k];
  process.env.GOOGLE_CLIENT_ID = GOOGLE_MOCK_CLIENT_ID;
  process.env.GOOGLE_CLIENT_SECRET = GOOGLE_MOCK_CLIENT_SECRET;
  process.env.GOOGLE_API_BASE_URL = `${base}/google`;
  resetConfigForTests();
  mockState.google = undefined;
  resetGoogleMock();
  clearGoogleTokenCache();
  await disconnectGoogle();
  resetGoogleMock();
  smtp.reset();
  const { getSqlite } = await import("@/lib/db/client");
  getSqlite().prepare("UPDATE jobs SET status = 'canceled' WHERE status IN ('queued', 'processing')").run();
});

afterEach(() => {
  for (const k of ["SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASS", "SMTP_FROM"]) delete process.env[k];
  resetConfigForTests();
});

/** 데모 원고를 만들고 받는 사람을 적은 뒤 승인한다 */
async function seedApproved(opts: { approve?: boolean } = {}) {
  const project = createProject({ title: "공방 플랫폼 인터뷰", interviewee: "김대표", description: "지역 공방 온라인 판로" });
  const slot = createMediaSlot({ projectId: project.id, originalName: "interview-1.m4a", sizeBytes: 1000, mimeType: "audio/mp4" });
  const media = updateMedia(slot.id, { status: "ready", durationMs: 33_000, audioPath: `media/${project.id}/${slot.id}/audio.mp3`, kind: "audio" });
  writeTranscriptFromStt({ projectId: project.id, mediaId: media.id, source: "stt", provider: "test", model: "test-model", language: "ko", isDemo: false, durationMs: 33_000, segments: SAMPLE_SEGMENTS });
  startScriptGeneration(project.id);
  const job = claimNextJob("script");
  if (!job) throw new Error("no queued script job");
  try {
    const result = await scriptHandler.run({ job, signal: new AbortController().signal, progress: () => {}, setExternalId: () => {} });
    completeJob(job.id, result ?? undefined);
  } catch (err) {
    failJob(job.id, describeError(err));
    throw err;
  }
  expect(getJob(job.id)!.status).toBe("completed");
  let s = getScriptResponse(project.id).script!;
  s = saveScriptEdits(project.id, { baseVersion: s.version, recipients: { guest: GUEST, channel: CHANNEL } });
  if (opts.approve !== false) s = saveScriptEdits(project.id, { baseVersion: s.version, approved: true });
  return { project, script: s };
}

const kinds = (projectId: string) => listDeliveryLogs(projectId).map((l) => l.kind);

describe("구글 계정으로 보내기", () => {
  it("문서를 만들고 두 사람에게 편집 권한을 준 뒤, 같은 문서를 PDF 로 붙여 Gmail 임시보관함에 넣는다 [기록은 주소를 가림]", async () => {
    await connectGoogle();
    expect(deliveryCapabilities()).toEqual({ googleDocs: true, gmail: true, smtp: false });
    const { project } = await seedApproved();

    const made = await deliverScript(project.id, { action: "google_doc" }, { origin: ORIGIN });
    expect(made.docUrl).toMatch(/^https?:\/\//);
    let st = await inspect();
    expect(st.docs).toHaveLength(1);
    expect(st.docs[0]!.name).toBe("김대표 인터뷰 원고");
    expect(st.docs[0]!.html).toContain("<h2>");
    expect(st.permissions.map((p) => [p.email, p.role])).toEqual([
      [GUEST, "writer"],
      [CHANNEL, "writer"],
    ]);
    expect(getScriptResponse(project.id).script!.docUrl).toBe(made.docUrl);
    const docLogs = listDeliveryLogs(project.id).filter((l) => l.kind === "google_doc" || l.kind === "doc_shared");
    expect(docLogs.map((l) => l.kind)).toEqual(["google_doc", "doc_shared"]);
    expect(docLogs[1]!.message).toBe("편집 권한 공유: h***@example.com, t***@hagojob.kr");
    expect(JSON.stringify(listDeliveryLogs(project.id))).not.toContain("hong.guest@");

    const drafted = await deliverScript(project.id, { action: "mail", mode: "draft" }, { origin: ORIGIN });
    expect(drafted.via).toBe("gmail");
    st = await inspect();
    expect(st.docs).toHaveLength(1); // 같은 승인의 문서를 다시 쓴다
    expect(st.permissions).toHaveLength(2); // 공유는 문서를 만들 때 한 번만
    expect(st.sent).toHaveLength(0);
    expect(st.drafts).toHaveLength(1);
    const mail = parseMail(st.drafts[0]!.raw);
    expect(mail.subject).toBe("인터뷰 원고 전달드립니다");
    expect(mail.text).toContain("김대표님, 안녕하세요.");
    expect(mail.text).toContain("두 원고는 PDF 로 붙였어요.");
    expect(mail.text).toContain(made.docUrl!);
    expect(mail.text.split(made.docUrl!).length - 1).toBe(1); // 링크는 한 번만
    expect(mail.attachments).toHaveLength(1);
    expect(mail.attachments[0]!.contentType).toContain("pdf");
    const last = listDeliveryLogs(project.id).at(-1)!;
    expect(last.kind).toBe("gmail_draft");
    expect(last.message).toMatch(/^Gmail 임시보관함에 넣음: h\*\*\*@example\.com, t\*\*\*@hagojob\.kr/);

    // '구글 문서 다시 공유하기' — 새 문서 없이 공유만 다시
    const again = await deliverScript(project.id, { action: "google_doc" });
    expect(again.docUrl).toBe(made.docUrl);
    st = await inspect();
    expect(st.docs).toHaveLength(1);
    expect(st.permissions).toHaveLength(4);
    expect(kinds(project.id).slice(-2)).toEqual(["gmail_draft", "doc_shared"]);
  });

  it("원고를 고치면 승인과 문서 링크가 풀리고, 다시 승인하면 새 문서를 만든다", async () => {
    await connectGoogle();
    const { project } = await seedApproved();
    await deliverScript(project.id, { action: "google_doc" });
    let s = getScriptResponse(project.id).script!;
    expect(s.docUrl).not.toBeNull();
    s = saveScriptEdits(project.id, { baseVersion: s.version, shootingScript: `${s.shootingScript}\n추가한 줄` });
    expect(s.approvedAt).toBeNull();
    expect(s.docUrl).toBeNull();
    await expect(deliverScript(project.id, { action: "google_doc" })).rejects.toMatchObject({ code: "SCRIPT_NOT_APPROVED" });
    s = saveScriptEdits(project.id, { baseVersion: s.version, approved: true });
    expect(s.docUrl).toBeNull();
    await deliverScript(project.id, { action: "google_doc" });
    expect((await inspect()).docs).toHaveLength(2);
    expect(getScriptResponse(project.id).script!.docUrl).not.toBeNull();
  });

  it("보내기에서 실패하면 그때까지 한 일(문서·공유)만 기록하고, 다시 보내면 문서를 새로 만들지 않는다", async () => {
    await connectGoogle();
    const { project } = await seedApproved();
    mockState.google = { gmail: "quota" };
    let caught: unknown;
    try {
      await deliverScript(project.id, { action: "mail", mode: "send" });
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(AppError);
    expect(caught).toMatchObject({ code: "GOOGLE_QUOTA" });
    expect(kinds(project.id)).toContain("google_doc");
    expect(kinds(project.id)).toContain("doc_shared");
    expect(kinds(project.id)).not.toContain("mail_sent");
    const docUrl = getScriptResponse(project.id).script!.docUrl;
    expect(docUrl).not.toBeNull();

    mockState.google = undefined;
    const again = await deliverScript(project.id, { action: "mail", mode: "send" });
    expect(again).toMatchObject({ ok: true, via: "gmail", docUrl });
    const st = await inspect();
    expect(st.docs).toHaveLength(1);
    expect(st.sent).toHaveLength(1);
    expect(kinds(project.id).filter((k) => k === "google_doc")).toHaveLength(1);
    const last = listDeliveryLogs(project.id).at(-1)!;
    expect(last.kind).toBe("mail_sent");
    expect(last.message).toContain("메일 보냄: h***@example.com, t***@hagojob.kr");
  });

  it("승인 전이거나 받는 사람이 없으면 아무것도 하지 않는다", async () => {
    await connectGoogle();
    const { project, script } = await seedApproved({ approve: false });
    await expect(deliverScript(project.id, { action: "google_doc" })).rejects.toMatchObject({ code: "SCRIPT_NOT_APPROVED" });
    let s = saveScriptEdits(project.id, { baseVersion: script.version, recipients: { guest: "", channel: "" } });
    s = saveScriptEdits(project.id, { baseVersion: s.version, approved: true });
    await expect(deliverScript(project.id, { action: "mail", mode: "draft" })).rejects.toMatchObject({ code: "NO_RECIPIENT" });
    s = saveScriptEdits(project.id, { baseVersion: s.version, recipients: { guest: "주소아님" } });
    saveScriptEdits(project.id, { baseVersion: s.version, approved: true });
    await expect(deliverScript(project.id, { action: "mail", mode: "draft" })).rejects.toMatchObject({ code: "BAD_RECIPIENT" });
    expect((await inspect()).docs).toHaveLength(0);
    expect(kinds(project.id).some((k) => ["google_doc", "doc_shared", "gmail_draft", "mail_sent"].includes(k))).toBe(false);
  });
});

describe("메일 연결(SMTP)만 있을 때", () => {
  it("DOCX 를 붙여 바로 보내고, 임시보관함은 구글 계정이 있어야 한다고 알린다", async () => {
    noGoogle();
    useSmtp();
    expect(deliveryCapabilities()).toEqual({ googleDocs: false, gmail: false, smtp: true });
    const { project } = await seedApproved();

    await expect(deliverScript(project.id, { action: "google_doc" })).rejects.toMatchObject({ code: "DELIVERY_NOT_CONNECTED" });
    await expect(deliverScript(project.id, { action: "mail", mode: "draft" })).rejects.toMatchObject({ code: "DELIVERY_NOT_CONNECTED", message: expect.stringContaining("바로 보내기") });

    const sent = await deliverScript(project.id, { action: "mail", mode: "send" }, { origin: ORIGIN });
    expect(sent).toMatchObject({ ok: true, via: "smtp" });
    const [m] = await smtp.waitFor(1);
    expect(addressesOf(m!.parsed.to).sort()).toEqual([CHANNEL, GUEST].sort());
    expect(m!.parsed.subject).toBe("인터뷰 원고 전달드립니다");
    expect(m!.parsed.text).toContain("김대표님, 안녕하세요.");
    expect(m!.parsed.text).not.toContain("PDF");
    expect(m!.parsed.attachments).toHaveLength(1);
    expect(m!.parsed.attachments[0]!.filename).toBe("공방 플랫폼 인터뷰_원고_데모.docx");
    expect(m!.parsed.attachments[0]!.content.subarray(0, 2).toString()).toBe("PK");

    const logs = listDeliveryLogs(project.id);
    expect(logs.at(-1)!.message).toBe("메일 보냄: h***@example.com, t***@hagojob.kr (DOCX 첨부)");
    expect(logs.some((l) => l.kind === "export_docx")).toBe(false); // 첨부용 파일은 '내려받기'로 남기지 않는다
  });
});

describe("검수 등록부 — script.draft", () => {
  it("원고가 없으면 '아직 없음', 승인 전이면 저장·복사 409, 승인하면 두 원고를 담은 Markdown", async () => {
    noGoogle();
    const project = createProject({ title: "빈 인터뷰", interviewee: "", description: "" });
    const empty = (await listReviewItems(project.id)).find((e) => e.item.id === "script.draft")!;
    expect(empty.state).toBe("missing");

    const { project: p2, script } = await seedApproved({ approve: false });
    const pending = (await listReviewItems(p2.id)).find((e) => e.item.id === "script.draft")!;
    expect(pending.state).toBe("pending");
    expect(pending.item.group).toBe("준비");
    expect(pending.item.order).toBe(200);
    await expect(saveReviewItem(p2.id, "script.draft")).rejects.toMatchObject({ code: "NOT_APPROVED", status: 409 });
    await expect(copyReviewItem(p2.id, "script.draft")).rejects.toMatchObject({ code: "NOT_APPROVED", status: 409 });

    saveScriptEdits(p2.id, { baseVersion: script.version, approved: true });
    const approved = (await listReviewItems(p2.id)).find((e) => e.item.id === "script.draft")!;
    expect(approved.state).toBe("approved");
    const copied = await copyReviewItem(p2.id, "script.draft");
    expect(copied.fileName).toMatch(/^공방 플랫폼 인터뷰_검수_원고.*\.md$/);
    expect(copied.fileName).toContain("데모");
    const s = getScriptResponse(p2.id).script!;
    const firstShootingLine = s.shootingScript.split("\n").find((l) => l.trim())!.replace(/^#+\s*/, "").trim();
    expect(copied.text).toContain(firstShootingLine.slice(0, 10));
    expect(copied.text).toContain("승인");
    const saved = await saveReviewItem(p2.id, "script.draft");
    expect(saved.scope).toBe("review");
    expect(saved.format).toBe("md");
  });
});
