import "server-only";
import fsp from "node:fs/promises";
import { EXPORT_FORMAT_INFO } from "@/lib/exports/catalog";
import { APP_NAME, DEMO_LABEL, type DocBlock, type ExportDocument } from "@/lib/exports/document";
import { buildExportFileName, buildExportTitle } from "@/lib/exports/filename";
import { renderDocx } from "@/lib/exports/formatters/docx";
import { renderMarkdown } from "@/lib/exports/formatters/markdown";
import { insertExportRow, toExportDTO } from "@/lib/exports/repo";
import { formatDocDateTime } from "@/lib/exports/time";
import { requireProject, touchProject } from "@/lib/projects/repo";
import { AppError } from "@/lib/server/errors";
import { logEvent } from "@/lib/server/events";
import { newId } from "@/lib/server/ids";
import { ensureDirFor, exportPath, publishFile, removeDataPath } from "@/lib/server/storage";
import type { ExportDTO, PreChannel, PreInterviewNoteContent, PreItemDTO } from "@/lib/types";
import { FREE_TEXT_KEY, getNoteRow } from "./note";
import { channelOf, preItemsForProject } from "./repo";
import { hasAnswer } from "./shared";

/**
 * 사전 인터뷰 노트 내보내기(.md·.docx) — 기존 내보내기와 같은 문서 구조(ExportDocument)·변환기·보관(exports 표, 범위 pre_interview_note)을 쓴다.
 * 승인한 노트만 내보낸다. 연락처·원고 받을 이메일은 문서에 넣지 않는다.
 */

export type NoteExportFormat = "md" | "docx";

function itemLabel(key: string | null, items: PreItemDTO[]): string | null {
  if (!key) return null;
  if (key === FREE_TEXT_KEY) return "자유 녹취";
  const item = items.find((i) => i.key === key);
  if (!item) return null;
  return item.kind === "followup" ? `질문 ${item.number} 꼬리 질문` : `질문 ${item.number}`;
}

export function buildNoteDocument(input: {
  projectTitle: string;
  channel: PreChannel | null;
  content: PreInterviewNoteContent;
  items: PreItemDTO[];
  freeText: string;
  isDemo: boolean;
  approvedAt: number;
  generatedAt: number;
}): ExportDocument {
  const generatedLabel = formatDocDateTime(input.generatedAt);
  const kindLabel = "사전 인터뷰 노트";
  const blocks: DocBlock[] = [];
  const rows = [{ label: "인터뷰", value: input.projectTitle }];
  if (input.channel) rows.push({ label: "채널", value: input.channel.name });
  rows.push({ label: "승인", value: `${formatDocDateTime(input.approvedAt)} · 전사와 인용 확인` });
  rows.push({ label: "답변", value: `${input.items.filter(hasAnswer).length}/${input.items.length}개 (꼬리 질문 ${input.items.filter((i) => i.kind === "followup").length}개 포함)` });
  blocks.push({ kind: "meta", rows });
  if (input.isDemo) {
    blocks.push({ kind: "notice", tone: "demo", label: DEMO_LABEL, text: "AI 연결 전 규칙으로 만든 노트예요. 인용은 실제 답변 문장이고, 요약은 개수 안내뿐이에요." });
  }
  blocks.push({ kind: "heading", level: 2, text: "요약" });
  blocks.push({ kind: "paragraph", inlines: [{ text: input.content.summary || "(요약 없음)" }] });

  blocks.push({ kind: "heading", level: 2, text: "핵심 발언" });
  if (input.content.quotes.length) {
    for (const q of input.content.quotes) {
      const from = itemLabel(q.itemKey, input.items);
      blocks.push({ kind: "quote", text: q.text, attribution: from ? [{ text: from, tone: "muted" }] : [], context: q.use || null });
    }
  } else {
    blocks.push({ kind: "paragraph", inlines: [{ text: "(핵심 발언 없음)", tone: "muted" }] });
  }

  blocks.push({ kind: "heading", level: 2, text: "본 촬영 추가 질문" });
  if (input.content.questions.length) {
    blocks.push({
      kind: "numbered",
      items: input.content.questions.map((q) => {
        const from = itemLabel(q.itemKey, input.items);
        return { inlines: [{ text: q.question }], detail: [{ text: `근거: ${q.basis}${from ? ` (${from})` : ""}`, tone: "muted" }] };
      }),
    });
  } else {
    blocks.push({ kind: "paragraph", inlines: [{ text: "(추가 질문 없음)", tone: "muted" }] });
  }

  blocks.push({ kind: "heading", level: 2, text: "질문별 답변" });
  for (const item of input.items) {
    const tag = item.kind === "followup" ? `질문 ${item.number} 꼬리 질문` : `질문 ${item.number}`;
    blocks.push({ kind: "heading", level: 3, text: `${tag}. ${item.prompt}` });
    blocks.push({ kind: "paragraph", inlines: [hasAnswer(item) ? { text: item.answer.trim() } : { text: "(건너뜀)", tone: "muted" }] });
  }
  if (input.freeText.trim()) {
    blocks.push({ kind: "heading", level: 2, text: "자유 녹취" });
    for (const para of input.freeText.trim().split(/\n{2,}/)) blocks.push({ kind: "paragraph", inlines: [{ text: para.trim() }] });
  }
  return {
    title: `${input.projectTitle} — ${kindLabel}${input.isDemo ? ` (${DEMO_LABEL})` : ""}`,
    kindLabel,
    subtitle: `${APP_NAME} · ${generatedLabel} 생성`,
    generatedLabel,
    blocks,
    containsDemo: input.isDemo,
  };
}

/** 승인한 노트를 파일 내용으로 만든다(내보내기·검수 등록부가 같이 쓴다). 노트가 없거나 승인 전이면 막는다 */
export async function renderApprovedNote(projectId: string, format: NoteExportFormat) {
  const project = requireProject(projectId);
  const row = getNoteRow(projectId);
  if (!row?.content || row.status !== "ready") throw new AppError("NO_NOTE", "아직 노트가 없어요. 먼저 만들어 주세요.", { status: 400 });
  if (!row.approvedAt) throw new AppError("NOT_APPROVED", "노트를 승인한 뒤 내보낼 수 있어요.", { status: 409 });
  const { session, items } = preItemsForProject(projectId);
  const doc = buildNoteDocument({
    projectTitle: project.title,
    channel: session ? channelOf(session) : null,
    content: row.content,
    items,
    freeText: row.freeText,
    isDemo: row.isDemo,
    approvedAt: row.approvedAt,
    generatedAt: Date.now(),
  });
  const body = format === "docx" ? await renderDocx(doc, { projectTitle: project.title }) : Buffer.from(renderMarkdown(doc), "utf8");
  const fileName = buildExportFileName({ projectTitle: project.title, scope: "pre_interview_note", format, demo: row.isDemo });
  return { project, row, body, fileName, mime: EXPORT_FORMAT_INFO[format].mimeType };
}

export async function exportPreInterviewNote(projectId: string, format: NoteExportFormat): Promise<ExportDTO> {
  const { project, row, body, fileName } = await renderApprovedNote(projectId, format);
  const now = Date.now();
  const id = newId("ex");
  const rel = exportPath(project.id, id, EXPORT_FORMAT_INFO[format].ext);
  try {
    const abs = await ensureDirFor(rel);
    await fsp.writeFile(`${abs}.tmp`, body);
    await fsp.rename(`${abs}.tmp`, abs);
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
    scope: "pre_interview_note" as const,
    title: buildExportTitle({ scope: "pre_interview_note" }),
    fileName,
    storagePath: rel,
    mimeType: EXPORT_FORMAT_INFO[format].mimeType,
    sizeBytes: body.length,
    options: { demo: row.isDemo, approvedAt: row.approvedAt, noteVersion: row.version } as Record<string, unknown>,
    sources: [],
    createdAt: now,
  };
  try {
    insertExportRow(exportRow);
  } catch (err) {
    await removeDataPath(rel);
    throw err;
  }
  touchProject(project.id);
  logEvent({ projectId: project.id, type: "export.created", level: "success", message: `사전 인터뷰 노트 ${EXPORT_FORMAT_INFO[format].label} 파일을 내보냈어요: ${exportRow.fileName}`, data: { exportId: id, scope: "pre_interview_note", format } });
  return toExportDTO(exportRow);
}
