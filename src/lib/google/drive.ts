import "server-only";
import crypto from "node:crypto";
import { AppError } from "@/lib/server/errors";
import { googleEnv } from "@/lib/google/env";
import { googleFetch, googleReasonsOf } from "@/lib/google/client";
import { normalizeEmails } from "@/lib/google/mime";

/**
 * Google Drive — drive.file 범위(이 앱이 만든 파일만).
 *  - 구글 문서 만들기: HTML 을 multipart 업로드하면서 메타데이터 mimeType 을 application/vnd.google-apps.document 로 → 구글 문서로 변환
 *  - 편집 권한 공유: permissions.create(type=user, role=writer). 기본은 구글 알림 메일 없이(우리 메일에 링크를 넣는다).
 *    구글 계정이 아닌 주소는 구글이 초대 메일 없이는 공유를 받지 않을 수 있어, 그때만 알림 메일을 켜고 한 번 더 시도한다.
 *  - PDF: files.export(mimeType=application/pdf). 구글 내보내기 결과는 10MB 까지.
 */

export const DOC_MIME = "application/vnd.google-apps.document";
/** HTML 업로드 한도 — 구글 안내의 multipart 권장 크기(5MB) */
export const MAX_DOC_HTML_BYTES = 5 * 1024 * 1024;
const CREATE_TIMEOUT_MS = 60_000;
const SHARE_TIMEOUT_MS = 20_000;
const EXPORT_TIMEOUT_MS = 90_000;

export interface CreatedDoc {
  docId: string;
  url: string;
  name: string;
}

export function docUrl(docId: string): string {
  return `https://docs.google.com/document/d/${encodeURIComponent(docId)}/edit`;
}

/** 조각 HTML 이면 문서로 감싼다(한글이 깨지지 않게 charset 명시) */
export function wrapHtml(title: string, html: string): string {
  if (/<html[\s>]/i.test(html)) return html;
  const esc = title.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>${esc}</title></head><body>${html}</body></html>`;
}

export async function createDocFromHtml(title: string, html: string, opts: { deadline?: number } = {}): Promise<CreatedDoc> {
  const name = title.replace(/[\r\n]+/g, " ").trim().slice(0, 200) || "원고";
  const body = wrapHtml(name, html);
  if (Buffer.byteLength(body, "utf8") > MAX_DOC_HTML_BYTES) {
    throw new AppError("GOOGLE_TOO_LARGE", "원고가 커서 구글 문서로 만들지 못했어요(5MB 까지). 이미지나 긴 표를 줄여 주세요.", { status: 413 });
  }
  const boundary = `studio1216-${crypto.randomBytes(12).toString("hex")}`;
  const multipart = [
    `--${boundary}`,
    "Content-Type: application/json; charset=UTF-8",
    "",
    JSON.stringify({ name, mimeType: DOC_MIME }),
    `--${boundary}`,
    "Content-Type: text/html; charset=UTF-8",
    "",
    body,
    `--${boundary}--`,
    "",
  ].join("\r\n");
  const url = `${googleEnv().endpoints.driveUpload}/files?uploadType=multipart&fields=id,name,mimeType,webViewLink`;
  const res = await googleFetch("drive", url, {
    method: "POST",
    headers: { "content-type": `multipart/related; boundary=${boundary}` },
    body: multipart,
    timeoutMs: CREATE_TIMEOUT_MS,
    deadline: opts.deadline,
  });
  const file = (await res.json()) as { id?: string; name?: string; mimeType?: string; webViewLink?: string };
  if (!file.id) throw new AppError("GOOGLE_FAILED", "구글 문서를 만들었는지 확인하지 못했어요. Google Drive 에서 확인해 주세요.", { status: 502, detail: "no file id" });
  return { docId: file.id, url: file.webViewLink ?? docUrl(file.id), name: file.name ?? name };
}

export type ShareRole = "writer" | "commenter" | "reader";

export interface ShareResult {
  email: string;
  permissionId: string | null;
  /** 구글이 초대 메일을 보냈다(구글 계정이 아닌 주소 등) */
  notified: boolean;
}

export async function shareDoc(
  docId: string,
  emails: readonly string[],
  role: ShareRole = "writer",
  opts: { notify?: boolean; message?: string; deadline?: number } = {},
): Promise<ShareResult[]> {
  const { ok, bad } = normalizeEmails(emails);
  if (bad.length) throw new AppError("GOOGLE_BAD_ADDRESS", `공유할 주소를 확인해 주세요: ${bad.join(", ")}`, { status: 400 });
  const out: ShareResult[] = [];
  for (const email of ok) {
    const once = async (notify: boolean) => {
      const q = new URLSearchParams({ sendNotificationEmail: String(notify), fields: "id" });
      if (notify && opts.message) q.set("emailMessage", opts.message.slice(0, 1000));
      const res = await googleFetch("drive", `${googleEnv().endpoints.drive}/files/${encodeURIComponent(docId)}/permissions?${q}`, {
        method: "POST",
        headers: { "content-type": "application/json; charset=UTF-8" },
        body: JSON.stringify({ type: "user", role, emailAddress: email }),
        timeoutMs: SHARE_TIMEOUT_MS,
        deadline: opts.deadline,
      });
      return ((await res.json()) as { id?: string }).id ?? null;
    };
    const notify = opts.notify ?? false;
    try {
      out.push({ email, permissionId: await once(notify), notified: notify });
    } catch (err) {
      const { status, reasons } = googleReasonsOf(err);
      // 구글 계정이 없는 주소: 알림 메일(초대)을 켜야 공유를 받는다
      if (!notify && status === 400 && reasons.includes("invalidSharingRequest")) {
        out.push({ email, permissionId: await once(true), notified: true });
        continue;
      }
      if (err instanceof AppError && err.code === "GOOGLE_FAILED") {
        throw new AppError("GOOGLE_SHARE_FAILED", `${email} 에게 편집 권한을 주지 못했어요. 주소를 확인하고 다시 시도해 주세요.`, { status: 400, detail: err.detail });
      }
      throw err;
    }
  }
  return out;
}

export async function exportPdf(docId: string, opts: { deadline?: number } = {}): Promise<Buffer> {
  const res = await googleFetch("drive", `${googleEnv().endpoints.drive}/files/${encodeURIComponent(docId)}/export?mimeType=application%2Fpdf`, {
    timeoutMs: EXPORT_TIMEOUT_MS,
    deadline: opts.deadline,
  });
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 5 || buf.subarray(0, 5).toString("latin1") !== "%PDF-") {
    throw new AppError("GOOGLE_FAILED", "구글이 PDF 가 아닌 내용을 돌려줬어요. 잠시 뒤 다시 시도해 주세요.", { status: 502, detail: `export ${buf.length} bytes, not PDF` });
  }
  return buf;
}
