import "server-only";
import { requireProject } from "@/lib/projects/repo";
import { AppError } from "@/lib/server/errors";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { scripts, type ScriptRow } from "@/lib/db/schema";
import { createGoogleDoc, DeliveryFailure, deliveryCapabilities, loadDeliveryRecipients, loadScriptInputs, sendScriptMail, type BridgeLogLine } from "./bridges";
import { createScriptExport, scriptHtml } from "./export";
import { appendDeliveryLog } from "./logs";
import { currentDocUrl, getScriptRow, requireApprovedScript } from "./repo";
import { buildScriptMail, isEmail, maskEmail, normalizeRecipients } from "./shared";
import { listQuotes } from "./quotes";
import { parseScriptText } from "./format";

/**
 * 원고 보내기 — 구글 문서 만들기(편집 권한 공유) · 메일 보내기(PDF 첨부 + 문서 링크).
 * 실제로 보내는 일은 bridges.ts 의 어댑터(구글 계정·메일 연결)가 한다. 연결 전이면 '연결 필요'로 멈춘다.
 * 승인한 원고만 보낼 수 있다.
 */

export type DeliveryAction = { action: "google_doc" } | { action: "mail"; mode: "draft" | "send" };

/** 받는 사람: 연결된 주소가 있으면 그것, 없으면 담당자가 적은 주소 */
function recipientsFor(projectId: string, typed: { guest: string; channel: string }): string[] {
  const linked = loadDeliveryRecipients(projectId);
  const list = [linked.guest ?? typed.guest, linked.channel ?? typed.channel].map((s) => (s ?? "").trim()).filter(Boolean);
  const bad = list.find((s) => !isEmail(s));
  if (bad) throw new AppError("BAD_RECIPIENT", `받는 사람 메일 주소를 확인해 주세요 (${maskEmail(bad)}).`, { status: 400 });
  return [...new Set(list)];
}

/** 만든 구글 문서를 이번 승인에 묶어 둔다. 같은 문서면 처음 받은 주소를 그대로 둔다 */
function saveDoc(row: ScriptRow, doc: { docId: string | null; docUrl: string | null }): void {
  if (!doc.docId || !doc.docUrl) return;
  if (row.googleDocId === doc.docId && row.googleDocApprovedAt === row.approvedAt) return;
  getDb()
    .update(scripts)
    .set({ googleDocId: doc.docId, googleDocUrl: doc.docUrl, googleDocApprovedAt: row.approvedAt, updatedAt: Date.now() })
    .where(eq(scripts.id, row.id))
    .run();
}

function writeLogs(projectId: string, logs: BridgeLogLine[]): void {
  for (const l of logs) appendDeliveryLog(projectId, l.kind, l.detail);
}

/** 어댑터 실패 — 그때까지 한 일(문서·기록)은 남기고 원래 오류를 다시 던진다 */
function settleFailure(projectId: string, row: ScriptRow, err: unknown): never {
  if (err instanceof DeliveryFailure) {
    saveDoc(row, err.done);
    writeLogs(projectId, err.done.logs);
    throw err.error;
  }
  throw err;
}

/**
 * 원고 보내기 — 1. 구글 문서 만들기(편집 권한 공유) · 2. 메일 보내기(Gmail: 문서 PDF 첨부 + 링크 / 메일 연결: DOCX 첨부).
 * 승인한 원고만 보낼 수 있고, 기록은 실제로 한 일만 남긴다(중간에 실패해도 그때까지 한 일은 남김).
 */
export async function deliverScript(projectId: string, input: DeliveryAction, opts: { origin?: string } = {}): Promise<{ ok: true; docUrl?: string; via?: "gmail" | "smtp" }> {
  const project = requireProject(projectId);
  const caps = deliveryCapabilities();
  if (input.action === "google_doc" && !caps.googleDocs) {
    throw new AppError("DELIVERY_NOT_CONNECTED", "구글 문서 만들기는 설정에서 구글 계정을 연결하면 쓸 수 있어요.", { status: 400 });
  }
  if (input.action === "mail" && !(input.mode === "draft" ? caps.gmail : caps.gmail || caps.smtp)) {
    throw new AppError(
      "DELIVERY_NOT_CONNECTED",
      input.mode === "draft" && caps.smtp ? "임시보관함에 넣기는 구글 계정을 연결하면 쓸 수 있어요. 메일 연결로는 바로 보내기만 돼요." : "메일 보내기는 설정에서 구글 계정(또는 메일)을 연결하면 쓸 수 있어요.",
      { status: 400 },
    );
  }
  const row = requireApprovedScript(projectId);
  const to = recipientsFor(projectId, normalizeRecipients(row.recipients));
  if (!to.length) throw new AppError("NO_RECIPIENT", "받는 사람 메일 주소를 적어 주세요.", { status: 400 });
  const inputs = loadScriptInputs(projectId);
  const title = `${inputs.channel ? `[${inputs.channel}] ` : ""}${inputs.guest.name ?? project.title} 인터뷰 원고`;
  const html = scriptHtml({ shootingScript: row.shootingScript, article: row.article, isDemo: row.isDemo });
  // 같은 승인으로 만든 문서가 있으면 그 문서를 쓴다(다시 공유·PDF·링크). 원고를 고쳐 다시 승인하면 새 문서를 만든다
  const existingDocId = row.googleDocId && row.googleDocApprovedAt === row.approvedAt ? row.googleDocId : null;

  if (input.action === "google_doc") {
    try {
      const doc = await createGoogleDoc({ title, html, editors: to, existingDocId });
      saveDoc(row, { docId: doc.docId, docUrl: doc.url });
      writeLogs(projectId, doc.logs);
      return { ok: true, docUrl: (existingDocId ? currentDocUrl(row) : null) ?? doc.url };
    } catch (err) {
      settleFailure(projectId, row, err);
    }
  }

  const docUrl = existingDocId ? currentDocUrl(row) : null;
  // Gmail 이 되면 Gmail(문서 PDF 첨부 + 링크), 아니면 메일 연결(SMTP, DOCX 첨부)
  const viaGmail = caps.gmail;
  const mail = buildScriptMail({
    channel: inputs.channel,
    guestName: inputs.guest.name,
    note: row.deliveryNote,
    docUrl,
    channelEmail: loadDeliveryRecipients(projectId).channel,
    attachPdf: viaGmail,
  });
  let attachment: { exportId: string; origin: string } | null = null;
  if (!viaGmail) {
    const exp = await createScriptExport(projectId, { part: "both", format: "docx", log: false });
    attachment = { exportId: exp.id, origin: opts.origin ?? "http://localhost:3000" };
  }
  try {
    const sent = await sendScriptMail({
      projectId,
      to,
      subject: mail.subject,
      body: mail.body,
      mode: input.mode,
      google: viaGmail ? { title, html, existingDocId, fromName: inputs.channel ?? undefined } : null,
      smtp: attachment,
    });
    saveDoc(row, sent);
    writeLogs(projectId, sent.logs);
    return { ok: true, docUrl: docUrl ?? sent.docUrl ?? undefined, via: sent.via };
  } catch (err) {
    settleFailure(projectId, row, err);
  }
}

// ───────────────────────── 비주얼로 이어질 데이터 ─────────────────────────

export interface ScriptVisualData {
  /** 기사 제목 (인용 제목, 따옴표 없이) */
  articleTitle: string | null;
  articleSubtitle: string | null;
  /** 기사 초안의 직접 인용 — 원문 대조를 통과해 따옴표가 남은 것만 */
  quotes: Array<{ text: string; speaker: string | null }>;
  approved: boolean;
}

/**
 * 비주얼(기사 대표 이미지·핵심 발언 카드)이 읽는 원고 데이터. Higgsfield 는 여기서 부르지 않는다.
 * 원고가 없으면 null.
 */
export function listScriptForVisuals(projectId: string): ScriptVisualData | null {
  requireProject(projectId);
  const inputs = loadScriptInputs(projectId);
  // 승인 전 원고도 읽되 approved 로 알린다
  const current = getScriptRow(projectId);
  if (!current || !current.article.trim()) return null;
  const lines = parseScriptText(current.article, "article");
  const title = lines.find((l) => l.kind === "title")?.text ?? null;
  const subtitle = lines.find((l) => l.kind === "subtitle")?.text ?? null;
  const cleanTitle = title ? title.replace(/^["“”]+|["“”]+$/g, "").trim() : null;
  return {
    articleTitle: cleanTitle || null,
    articleSubtitle: subtitle,
    quotes: listQuotes(current.article).map((text) => ({ text, speaker: inputs.guest.name })),
    approved: current.approvedAt !== null,
  };
}
