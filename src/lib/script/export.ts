import "server-only";
import fsp from "node:fs/promises";
import { EXPORT_FORMAT_INFO } from "@/lib/exports/catalog";
import { APP_NAME, DEMO_LABEL, type DocBlock, type ExportDocument } from "@/lib/exports/document";
import { sanitizeFileNamePart } from "@/lib/exports/filename";
import { renderDocx } from "@/lib/exports/formatters/docx";
import { renderMarkdown } from "@/lib/exports/formatters/markdown";
import { renderPlainText } from "@/lib/exports/formatters/plain";
import { insertExportRow, toExportDTO } from "@/lib/exports/repo";
import { formatDocDateTime, resolveTimeZone } from "@/lib/exports/time";
import type { ProjectRow, ScriptRow } from "@/lib/db/schema";
import { requireProject, touchProject } from "@/lib/projects/repo";
import { AppError } from "@/lib/server/errors";
import { logEvent } from "@/lib/server/events";
import { newId } from "@/lib/server/ids";
import { ensureDirFor, exportPath, publishFile, removeDataPath } from "@/lib/server/storage";
import type { ExportDTO, ScriptPart } from "@/lib/types";
import { parseScriptText } from "./format";
import { appendDeliveryLog } from "./logs";
import { requireApprovedScript } from "./repo";
import { SCRIPT_LABEL } from "./shared";

/**
 * 원고 내려받기 — 기존 내보내기와 같은 길(문서 블록 → DOCX·Markdown·TXT 변환기 → exports 기록·파일 저장).
 * 승인한 원고만 내려받을 수 있다. 같은 인터뷰의 '내보내기' 탭 '내보낸 파일'에도 함께 보인다(범위 script).
 * 파일 이름: "<인터뷰 이름>_원고.docx" · "_원고_촬영대본" · "_원고_기사초안" (데모면 끝에 "_데모")
 */

export type ScriptExportFormat = "docx" | "md" | "txt";

const PART_FILE: Record<ScriptPart, string | null> = { both: null, shooting: "촬영대본", article: "기사초안" };
const PART_TITLE: Record<ScriptPart, string> = { both: "촬영 대본·인터뷰 기사 초안", shooting: SCRIPT_LABEL.shooting, article: SCRIPT_LABEL.article };

export function buildScriptFileName(input: { projectTitle: string; part: ScriptPart; format: ScriptExportFormat; demo: boolean }): string {
  const parts = [sanitizeFileNamePart(input.projectTitle) || "인터뷰", "원고"];
  const suffix = PART_FILE[input.part];
  if (suffix) parts.push(suffix);
  if (input.demo) parts.push(DEMO_LABEL);
  return `${parts.join("_").slice(0, 150)}.${EXPORT_FORMAT_INFO[input.format].ext}`;
}

/** 고친 글 → 문서 블록 */
export function scriptBlocks(text: string, kind: "shooting" | "article"): DocBlock[] {
  const out: DocBlock[] = [];
  let bullets: Array<Array<{ text: string }>> = [];
  const flush = () => {
    if (bullets.length) out.push({ kind: "bullets", items: bullets });
    bullets = [];
  };
  for (const line of parseScriptText(text, kind)) {
    if (line.kind !== "bullet") flush();
    switch (line.kind) {
      case "title":
        out.push({ kind: "heading", level: 2, text: line.text });
        break;
      case "subtitle":
        out.push({ kind: "paragraph", inlines: [{ text: line.text, tone: "muted" }] });
        break;
      case "section":
        out.push({ kind: "heading", level: 3, text: line.text });
        break;
      case "question":
        out.push({ kind: "paragraph", inlines: [{ text: line.text, bold: true }] });
        break;
      case "bullet":
        bullets.push([{ text: line.text }]);
        break;
      case "quote":
        out.push({ kind: "paragraph", inlines: [{ text: `“${line.text}”`, italic: true }] });
        break;
      case "paragraph":
        out.push({ kind: "paragraph", inlines: [{ text: line.text }] });
        break;
    }
  }
  flush();
  return out;
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** 원고 한 편 → 구글 문서용 HTML 조각 (제목 h1 · 단계·소제목 h2 · 질문 굵게 · 목록 · 인용) */
export function scriptHtmlPart(text: string, kind: "shooting" | "article"): string {
  const out: string[] = [];
  let list: string[] = [];
  const flush = () => {
    if (list.length) out.push(`<ul>${list.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>`);
    list = [];
  };
  for (const line of parseScriptText(text, kind)) {
    if (line.kind !== "bullet") flush();
    switch (line.kind) {
      case "title":
        out.push(`<h1>${esc(line.text)}</h1>`);
        break;
      case "subtitle":
        out.push(`<p><em>${esc(line.text)}</em></p>`);
        break;
      case "section":
        out.push(`<h2>${esc(line.text)}</h2>`);
        break;
      case "question":
        out.push(`<p><strong>${esc(line.text)}</strong></p>`);
        break;
      case "bullet":
        list.push(line.text);
        break;
      case "quote":
        out.push(`<blockquote>“${esc(line.text)}”</blockquote>`);
        break;
      case "paragraph":
        out.push(`<p>${esc(line.text)}</p>`);
        break;
    }
  }
  flush();
  return out.join("\n");
}

/** 두 원고 → 구글 문서 HTML (데모면 맨 위에 안내 한 줄) */
export function scriptHtml(input: { shootingScript: string; article: string; isDemo: boolean }): string {
  const parts = [
    input.isDemo ? "<p><strong>데모 뼈대예요. 실제 AI 원고가 아니에요.</strong></p>" : "",
    input.shootingScript.trim() ? scriptHtmlPart(input.shootingScript, "shooting") : "",
    input.article.trim() ? scriptHtmlPart(input.article, "article") : "",
  ].filter(Boolean);
  return parts.join("\n<hr>\n");
}

export function buildScriptDocument(input: {
  projectTitle: string;
  part: ScriptPart;
  shootingScript: string;
  article: string;
  isDemo: boolean;
  approvedAt: number | null;
  generatedAt: number;
  timeZone: string;
}): ExportDocument {
  const generatedLabel = formatDocDateTime(input.generatedAt, input.timeZone);
  const blocks: DocBlock[] = [];
  if (input.isDemo) blocks.push({ kind: "notice", tone: "demo", label: DEMO_LABEL, text: "데모 뼈대로 만든 원고예요. 실제 AI 원고가 아니에요." });
  const meta = [{ label: "인터뷰", value: input.projectTitle }, { label: "문서 종류", value: `원고 · ${PART_TITLE[input.part]}` }];
  if (input.approvedAt) meta.push({ label: "승인", value: `${formatDocDateTime(input.approvedAt, input.timeZone)} 담당자 확인` });
  blocks.push({ kind: "meta", rows: meta });
  if (input.part !== "article" && input.shootingScript.trim()) blocks.push(...scriptBlocks(input.shootingScript, "shooting"));
  if (input.part !== "shooting" && input.article.trim()) blocks.push(...scriptBlocks(input.article, "article"));
  return {
    title: `${input.projectTitle} — ${PART_TITLE[input.part]}${input.isDemo ? ` (${DEMO_LABEL})` : ""}`,
    kindLabel: "원고",
    subtitle: `${APP_NAME} · ${generatedLabel} 생성`,
    generatedLabel,
    blocks,
    containsDemo: input.isDemo,
  };
}

async function renderScript(doc: ExportDocument, format: ScriptExportFormat, projectTitle: string): Promise<Buffer> {
  if (format === "docx") return renderDocx(doc, { projectTitle });
  if (format === "md") return Buffer.from(renderMarkdown(doc), "utf8");
  return Buffer.from(renderPlainText(doc), "utf8");
}

function partText(row: ScriptRow, part: ScriptPart): boolean {
  if (part === "shooting") return Boolean(row.shootingScript.trim());
  if (part === "article") return Boolean(row.article.trim());
  return Boolean(row.shootingScript.trim() || row.article.trim());
}

/** 승인한 원고의 문서(파일로 쓰기 전) — 내려받기·검수 등록부가 같이 쓴다. 승인 전이면 400 SCRIPT_NOT_APPROVED */
export function approvedScriptDocument(projectId: string, part: ScriptPart): { project: ProjectRow; row: ScriptRow; doc: ExportDocument } {
  const project = requireProject(projectId);
  const row = requireApprovedScript(projectId);
  if (!partText(row, part)) throw new AppError("NO_SCRIPT", `${PART_TITLE[part]}에 내려받을 내용이 없어요.`, { status: 400 });
  const doc = buildScriptDocument({
    projectTitle: project.title,
    part,
    shootingScript: row.shootingScript,
    article: row.article,
    isDemo: row.isDemo,
    approvedAt: row.approvedAt,
    generatedAt: Date.now(),
    timeZone: resolveTimeZone(process.env.STUDIO_TIMEZONE),
  });
  return { project, row, doc };
}

/** 승인한 원고를 파일로 만들고 내보낸 파일에 남긴다. 기록 'DOCX 내려받기'도 남기되, log=false(메일 첨부용)면 남기지 않는다 */
export async function createScriptExport(projectId: string, input: { part: ScriptPart; format?: ScriptExportFormat; log?: boolean }): Promise<ExportDTO> {
  const format = input.format ?? "docx";
  const { project, row, doc } = approvedScriptDocument(projectId, input.part);
  const now = Date.now();
  const body = await renderScript(doc, format, project.title);
  const fileName = buildScriptFileName({ projectTitle: project.title, part: input.part, format, demo: row.isDemo });

  const id = newId("ex");
  const rel = exportPath(project.id, id, EXPORT_FORMAT_INFO[format].ext);
  try {
    const abs = await ensureDirFor(rel);
    const tmp = `${abs}.tmp`;
    await fsp.writeFile(tmp, body);
    await fsp.rename(tmp, abs);
    await publishFile(rel);
  } catch (err) {
    await removeDataPath(`${rel}.tmp`);
    throw new AppError("EXPORT_WRITE_FAILED", "파일을 저장하지 못했어요. 저장 공간을 확인해 주세요.", { status: 500, detail: (err as Error).message });
  }
  const exportRow = {
    id,
    projectId: project.id,
    mediaId: null,
    format,
    scope: "script" as const,
    title: `원고 · ${PART_TITLE[input.part]}`,
    fileName,
    storagePath: rel,
    mimeType: EXPORT_FORMAT_INFO[format].mimeType,
    sizeBytes: body.length,
    options: { part: input.part, demo: row.isDemo, scriptVersion: row.version } as Record<string, unknown>,
    sources: [],
    createdAt: now,
  };
  try {
    insertExportRow(exportRow);
  } catch (err) {
    await removeDataPath(rel);
    throw err;
  }
  if (input.log !== false) appendDeliveryLog(project.id, "export_docx", fileName);
  touchProject(project.id);
  logEvent({ projectId: project.id, type: "export.created", level: "success", message: `원고 ${EXPORT_FORMAT_INFO[format].label} 파일을 내보냈어요: ${fileName}`, data: { exportId: id, scope: "script", format } });
  return toExportDTO(exportRow);
}
