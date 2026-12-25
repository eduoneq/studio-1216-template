import "server-only";
import fsp from "node:fs/promises";
import { getMedia } from "@/lib/media/repo";
import { requireProject, touchProject } from "@/lib/projects/repo";
import { AppError } from "@/lib/server/errors";
import { logEvent } from "@/lib/server/events";
import { isValidId, newId } from "@/lib/server/ids";
import { ensureDirFor, exportPath, localFile, publishFile, removeDataPath } from "@/lib/server/storage";
import type { ExportDTO, ExportFormat, ExportScope, SourceRef } from "@/lib/types";
import {
  EXPORT_FORMAT_INFO,
  EXPORT_SCOPE_INFO,
  SCOPE_FORMATS,
  isFormatAllowed,
  isPlayableFormat,
  isSubtitleFormat,
  resolveExportOptions,
  type ExportOptions,
  type ExportPreview,
} from "./catalog";
import { buildExportFileName, buildExportTitle } from "./filename";
import { renderExport } from "./formatters";
import { isDraftContentEmpty, type ExportContext } from "./model";
import { assertResearchExportable } from "@/lib/research/export";
import { deleteExportRow, insertExportRow, listExportRows, loadExportContext, requireExportRow, toExportDTO } from "./repo";

/**
 * S12-F06 TXT/결과 문서 다운로드·간단 보관.
 * 데이터 수집 → 형식 변환 → DATA_DIR/exports/<projectId>/<exportId>.<ext> 저장 → exports 행 기록.
 * 같은 프로젝트의 보관함에서 다시 열기(미리보기)·다운로드할 수 있다.
 */

export interface CreateExportInput {
  projectId: string;
  scope: ExportScope;
  format: ExportFormat;
  /** 전사본 범위에서 고른 파일 (없으면 모든 전사본) */
  mediaId?: string | null;
  options?: Partial<ExportOptions> | null;
}

/** 미리보기 최대 크기 (넘으면 앞부분만) */
export const PREVIEW_MAX_BYTES = 2 * 1024 * 1024;

export function listExports(projectId: string): ExportDTO[] {
  requireProject(projectId);
  return listExportRows(projectId).map(toExportDTO);
}

function assertHasData(ctx: ExportContext, scope: ExportScope, mediaId: string | null, options: Partial<ExportOptions>): void {
  if (scope === "research") {
    assertResearchExportable(ctx.research);
    return;
  }
  if (scope === "transcript") {
    if (!ctx.transcripts.length) {
      throw new AppError(
        "NO_TRANSCRIPT",
        mediaId ? "이 녹음에는 아직 전사문이 없어요. ‘녹음’ 탭에서 받아쓰기를 먼저 해 주세요." : "아직 전사문이 없어요. ‘녹음’ 탭에서 받아쓰기를 먼저 해 주세요.",
        { status: 400 },
      );
    }
    return;
  }
  if (scope === "drafts") {
    const d = ctx.draft;
    if (d && !isDraftContentEmpty(d.content)) return;
    if (!d) throw new AppError("NO_DRAFT", "아직 정리가 없어요. ‘정리’ 탭에서 먼저 만들어 주세요.", { status: 400 });
    if (d.status === "generating") throw new AppError("DRAFT_GENERATING", "정리를 만드는 중이에요. 끝난 뒤 다시 시도해 주세요.", { status: 400 });
    if (d.status === "failed") throw new AppError("DRAFT_FAILED", "정리를 만들지 못해 내보낼 내용이 없어요. ‘정리’ 탭에서 다시 만들어 주세요.", { status: 400 });
    throw new AppError("NO_DRAFT", "아직 정리가 없어요. ‘정리’ 탭에서 먼저 만들어 주세요.", { status: 400 });
  }
  if (scope === "qa") {
    if (!ctx.qa.length) throw new AppError("NO_QA", "아직 질문하기 기록이 없어요. ‘정리’ 탭의 질문하기에서 물어볼 수 있어요.", { status: 400 });
    return;
  }
  const hasDraft = Boolean(ctx.draft && !isDraftContentEmpty(ctx.draft.content));
  const hasTranscript = Boolean(options.includeTranscript) && ctx.transcripts.length > 0;
  if (!hasDraft && !ctx.qa.length && !hasTranscript) {
    throw new AppError("EMPTY_REPORT", "보고서에 넣을 내용이 없어요. 정리나 질문하기를 먼저 하거나 ‘보고서에 전사문 전체 포함’을 켜 주세요.", { status: 400 });
  }
}

/** 이 문서가 어떤 전사본(버전)을 근거로 했는지 */
function exportSources(ctx: ExportContext, scope: ExportScope, options: Partial<ExportOptions>): SourceRef[] {
  const list: SourceRef[] = [];
  if (scope === "transcript" || (scope === "report" && options.includeTranscript)) {
    list.push(...ctx.transcripts.map((t) => ({ mediaId: t.mediaId, transcriptId: t.transcriptId, version: t.version })));
  }
  if ((scope === "drafts" || scope === "report") && ctx.draft) list.push(...ctx.draft.sources);
  if (scope === "qa" || scope === "report") for (const q of ctx.qa) list.push(...q.sources);
  const seen = new Set<string>();
  // 보관 문서의 근거는 '어떤 전사본 버전인가'만 남긴다(초안·질의 근거의 데모 기록은 문서 안 데모 표시에 이미 반영)
  return list
    .filter((s) => {
      const key = `${s.transcriptId}:${s.version}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map((s) => ({ mediaId: s.mediaId, transcriptId: s.transcriptId, version: s.version }));
}

export async function createExport(input: CreateExportInput): Promise<ExportDTO> {
  const project = requireProject(input.projectId);
  const { scope, format } = input;
  if (!isFormatAllowed(scope, format)) {
    const allowed = SCOPE_FORMATS[scope].map((f) => EXPORT_FORMAT_INFO[f].label).join("·");
    throw new AppError("BAD_FORMAT", `${EXPORT_SCOPE_INFO[scope].topic} ${allowed} 형식으로 내보낼 수 있어요.`, { status: 400 });
  }

  let mediaId: string | null = null;
  if (scope === "transcript" && input.mediaId) {
    if (!isValidId(input.mediaId)) throw new AppError("BAD_ID", "녹음 식별자가 올바르지 않아요.", { status: 400 });
    const media = getMedia(input.mediaId);
    if (!media || media.projectId !== project.id) throw new AppError("NOT_FOUND", "이 인터뷰에서 녹음을 찾을 수 없어요.", { status: 404 });
    mediaId = media.id;
  }
  if (isSubtitleFormat(format) && !mediaId) {
    throw new AppError("SUBTITLE_NEEDS_FILE", "자막(SRT·VTT)은 녹음을 하나 골라서 만들어요.", { status: 400 });
  }

  const options = resolveExportOptions(scope, format, input.options);
  const now = Date.now();
  const ctx = loadExportContext(project, { scope, mediaId }, now);
  // 보고서: 내용이 빈 초안(생성 중·실패)은 '아직 없음'으로 다룬다
  if (scope === "report" && ctx.draft && isDraftContentEmpty(ctx.draft.content)) ctx.draft = null;
  assertHasData(ctx, scope, mediaId, options);

  const rendered = await renderExport(ctx, scope, format, options);
  const single = scope === "transcript" && ctx.transcripts.length === 1 ? ctx.transcripts[0]! : null;
  const title = buildExportTitle({
    scope,
    mediaName: single?.mediaName ?? null,
    mediaCount: ctx.transcripts.length,
    qaCount: ctx.qa.length,
    includeTranscript: Boolean(options.includeTranscript),
  });
  const fileName = buildExportFileName({
    projectTitle: project.title,
    scope,
    format,
    mediaName: single?.mediaName ?? null,
    allMedia: scope === "transcript" && !single,
    demo: rendered.containsDemo,
  });

  const id = newId("ex");
  const rel = exportPath(project.id, id, EXPORT_FORMAT_INFO[format].ext);
  try {
    const abs = await ensureDirFor(rel);
    const tmp = `${abs}.tmp`;
    await fsp.writeFile(tmp, rendered.body);
    await fsp.rename(tmp, abs);
    await publishFile(rel);
  } catch (err) {
    await removeDataPath(`${rel}.tmp`);
    throw new AppError("EXPORT_WRITE_FAILED", "파일을 저장하지 못했어요. 저장 공간을 확인해 주세요.", { status: 500, detail: (err as Error).message });
  }

  const row = {
    id,
    projectId: project.id,
    mediaId: single?.mediaId ?? null,
    format,
    scope,
    title,
    fileName,
    storagePath: rel,
    mimeType: EXPORT_FORMAT_INFO[format].mimeType,
    sizeBytes: rendered.body.length,
    options: { ...options, demo: rendered.containsDemo } as Record<string, unknown>,
    sources: exportSources(ctx, scope, options),
    createdAt: now,
  };
  try {
    insertExportRow(row);
  } catch (err) {
    await removeDataPath(rel);
    throw err;
  }
  touchProject(project.id);
  logEvent({
    projectId: project.id,
    mediaId: row.mediaId,
    type: "export.created",
    level: "success",
    message: `${EXPORT_SCOPE_INFO[scope].label} ${EXPORT_FORMAT_INFO[format].label} 파일을 내보냈어요: ${fileName}`,
    data: { exportId: id, scope, format },
  });
  return toExportDTO(row);
}

export async function deleteExport(id: string): Promise<void> {
  const row = requireExportRow(id);
  deleteExportRow(id);
  await removeDataPath(row.storagePath);
  touchProject(row.projectId);
  logEvent({ projectId: row.projectId, mediaId: row.mediaId, type: "export.deleted", level: "info", message: `내보낸 파일을 지웠어요: ${row.fileName}` });
}

/** 앱 안에서 다시 열기 (텍스트 형식만). BOM 제거·줄바꿈 LF 통일 */
export async function readExportPreview(id: string): Promise<ExportPreview> {
  const row = requireExportRow(id);
  if (!EXPORT_FORMAT_INFO[row.format]?.previewable) {
    if (isPlayableFormat(row.format)) throw new AppError("PREVIEW_UNSUPPORTED", "음성·영상 파일은 ‘다시 열기’에서 바로 재생해요.", { status: 409 });
    throw new AppError("PREVIEW_UNSUPPORTED", "DOCX 파일은 앱 안에서 미리 볼 수 없어요. 내려받아 워드나 한글에서 열어 주세요.", { status: 409 });
  }
  let buf: Buffer;
  let truncated = false;
  try {
    const fh = await fsp.open(await localFile(row.storagePath), "r");
    try {
      const { size } = await fh.stat();
      truncated = size > PREVIEW_MAX_BYTES;
      const len = Math.min(size, PREVIEW_MAX_BYTES);
      buf = Buffer.alloc(len);
      await fh.read(buf, 0, len, 0);
    } finally {
      await fh.close();
    }
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError("FILE_MISSING", "저장된 파일을 찾을 수 없어요. 내보낸 파일 목록에서 지우고 다시 만들어 주세요.", { status: 404, detail: (err as Error).message });
  }
  const content = buf.toString("utf8").replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  return { format: row.format, content, truncated, title: row.title, fileName: row.fileName };
}
