import "server-only";
import fsp from "node:fs/promises";
import { EXPORT_FORMAT_INFO } from "@/lib/exports/catalog";
import { insertExportRow, toExportDTO } from "@/lib/exports/repo";
import { requireProject, touchProject } from "@/lib/projects/repo";
import { AppError } from "@/lib/server/errors";
import { logEvent } from "@/lib/server/events";
import { newId } from "@/lib/server/ids";
import { ensureDirFor, exportPath, publishFile, removeDataPath } from "@/lib/server/storage";
import { compressible, uniqueZipNames, zipChunks, zipFileName, type ZipEntrySource } from "@/lib/share/zip";
import type { ExportDTO, ExportFormat, SourceRef } from "@/lib/types";
import {
  COPYABLE_FORMATS,
  REVIEW_BUNDLE_LABEL,
  REVIEW_NOTICE,
  type ReviewCopyResponse,
  type ReviewItemDTO,
  type ReviewListResponse,
  type ReviewZipResponse,
} from "./catalog";
import { getReviewItem, kindOf, listReviewItems, reviewEntry, type ReviewEntry, type ReviewFile, type ReviewItem } from "./registry";
import { advanceGuestStage } from "@/lib/guests/auto-stage";

/**
 * ⑥ 검수·내보내기 — 목록·저장·복사·전체 묶음.
 * 승인 확인은 화면이 아니라 여기서 한다: 승인 전 항목은 API 로 불러도 409 로 막는다.
 */

const NOTHING_APPROVED = "승인한 결과가 아직 없어요. 단계마다 승인하면 묶어서 받을 수 있어요.";

function toDTO(e: ReviewEntry): ReviewItemDTO {
  const { item, approval, state } = e;
  const reason = e.exportable ? null : (e.problem ?? approval?.reason ?? (state === "missing" ? "아직 내보낼 결과가 없어요." : "아직 승인 전이에요."));
  return {
    id: item.id,
    label: item.label,
    format: item.format,
    formatLabel: EXPORT_FORMAT_INFO[item.format].label,
    group: item.group,
    kind: kindOf(item),
    state,
    approvedAt: approval?.approvedAt ?? null,
    reason,
    note: approval?.note ?? null,
    place: item.place ?? null,
    copyable: COPYABLE_FORMATS.includes(item.format),
    exportable: e.exportable,
    visuals: Boolean(item.visuals),
  };
}

function bundleCounts(entries: ReviewEntry[]) {
  const approved = entries.filter((e) => e.state === "approved").length;
  const included = entries.filter((e) => e.state === "included").length;
  return { approved, included };
}

export async function getReviewOverview(projectId: string, now = Date.now()): Promise<ReviewListResponse> {
  const project = requireProject(projectId);
  const entries = await listReviewItems(project.id);
  const { approved, included } = bundleCounts(entries);
  return {
    notice: REVIEW_NOTICE,
    items: entries.map(toDTO),
    bundle: {
      ready: approved > 0,
      reason: approved > 0 ? null : NOTHING_APPROVED,
      approvedCount: approved,
      includedCount: included,
      fileName: zipFileName(project.title, now, REVIEW_BUNDLE_LABEL),
    },
  };
}

/** 내보낼 수 있는 항목인지 확인 — 없으면 404, 아직 없음·승인 전이면 409 */
async function requireExportable(projectId: string, itemId: string): Promise<ReviewEntry> {
  const item = getReviewItem(itemId);
  if (!item) throw new AppError("REVIEW_ITEM_NOT_FOUND", "검수·내보내기에 없는 항목이에요.", { status: 404 });
  const entry = await reviewEntry(item, projectId);
  if (entry.state === "missing") {
    throw new AppError("REVIEW_ITEM_EMPTY", entry.problem ?? `'${item.label}' 항목은 아직 내보낼 결과가 없어요.`, { status: 409 });
  }
  if (!entry.exportable) {
    const why = entry.approval?.reason ? ` ${entry.approval.reason}` : "";
    throw new AppError("NOT_APPROVED", `'${item.label}' 항목은 아직 승인 전이에요.${why}`, { status: 409 });
  }
  return entry;
}

function bodyBuffer(file: ReviewFile): Buffer {
  return typeof file.body === "string" ? Buffer.from(file.body, "utf8") : file.body;
}

async function renderItem(item: ReviewItem, projectId: string): Promise<ReviewFile> {
  const file = await item.render(projectId);
  return { ...file, fileName: file.fileName.normalize("NFC") };
}

/** 복사용 내용 (텍스트 형식만) */
export async function copyReviewItem(projectId: string, itemId: string): Promise<ReviewCopyResponse> {
  requireProject(projectId);
  const { item } = await requireExportable(projectId, itemId);
  if (!COPYABLE_FORMATS.includes(item.format)) {
    throw new AppError("NOT_COPYABLE", `${EXPORT_FORMAT_INFO[item.format].label} 파일은 복사할 수 없어요. 저장해서 열어 주세요.`, { status: 400 });
  }
  const file = await renderItem(item, projectId);
  // 자막·문서 앞의 BOM 은 붙여 넣을 때 보이지 않는 글자로 남는다
  const text = bodyBuffer(file).toString("utf8").replace(/^﻿/, "");
  return { itemId: item.id, fileName: file.fileName, text };
}

interface SaveInput {
  projectId: string;
  format: ExportFormat;
  body: Buffer;
  fileName: string;
  title: string;
  mediaId: string | null;
  options: Record<string, unknown>;
  sources: SourceRef[];
  now: number;
}

/** 기존 내보내기 경로(DATA_DIR/exports/<인터뷰>/<id>.<확장자> + exports 행)로 저장 — '내보낸 파일' 목록에 나온다 */
async function saveAsExport(input: SaveInput): Promise<ExportDTO> {
  const id = newId("ex");
  const rel = exportPath(input.projectId, id, EXPORT_FORMAT_INFO[input.format].ext);
  try {
    const abs = await ensureDirFor(rel);
    const tmp = `${abs}.tmp`;
    await fsp.writeFile(tmp, input.body);
    await fsp.rename(tmp, abs);
    await publishFile(rel);
  } catch (err) {
    await removeDataPath(`${rel}.tmp`);
    await removeDataPath(rel);
    throw new AppError("EXPORT_WRITE_FAILED", "파일을 저장하지 못했어요. 저장 공간을 확인해 주세요.", { status: 500, detail: (err as Error).message });
  }
  const row = {
    id,
    projectId: input.projectId,
    mediaId: input.mediaId,
    format: input.format,
    scope: "review" as const,
    title: input.title,
    fileName: input.fileName,
    storagePath: rel,
    mimeType: EXPORT_FORMAT_INFO[input.format].mimeType,
    sizeBytes: input.body.length,
    options: input.options,
    sources: input.sources,
    createdAt: input.now,
  };
  try {
    insertExportRow(row);
  } catch (err) {
    await removeDataPath(rel);
    throw err;
  }
  touchProject(input.projectId);
  return toExportDTO(row);
}

/** 항목 하나를 내보낸 파일로 저장 */
export async function saveReviewItem(projectId: string, itemId: string, now = Date.now()): Promise<ExportDTO> {
  requireProject(projectId);
  const { item, approval } = await requireExportable(projectId, itemId);
  const file = await renderItem(item, projectId);
  const exp = await saveAsExport({
    projectId,
    format: item.format,
    body: bodyBuffer(file),
    fileName: file.fileName,
    title: `검수 · ${item.label}`,
    mediaId: file.mediaId ?? null,
    options: { reviewItem: item.id, kind: kindOf(item), approvedAt: approval?.approvedAt ?? null, demo: Boolean(file.demo) },
    sources: file.sources ?? [],
    now,
  });
  logEvent({
    projectId,
    mediaId: exp.mediaId,
    type: "export.created",
    level: "success",
    message: `검수·내보내기에서 '${item.label}' 파일을 저장했어요: ${exp.fileName}`,
    data: { exportId: exp.id, scope: "review", format: item.format, reviewItem: item.id },
  });
  return exp;
}

/**
 * 전체 묶음 .zip — 승인된 항목 + 함께 담기(자막 2종). 승인된 항목이 하나도 없으면 409.
 * 이름은 NFC·같은 이름 번호, UTF-8 표시(0x800)는 묶어 받기(src/lib/share/zip.ts)와 같다.
 */
export async function saveReviewBundle(projectId: string, now = Date.now()): Promise<ReviewZipResponse> {
  const project = requireProject(projectId);
  const entries = await listReviewItems(project.id);
  const approved = entries.filter((e) => e.state === "approved");
  if (!approved.length) throw new AppError("NOTHING_APPROVED", NOTHING_APPROVED, { status: 409 });

  const files: Array<{ entry: ReviewEntry; file: ReviewFile }> = [];
  const skipped: ReviewZipResponse["skipped"] = [];
  for (const entry of entries) {
    if (!entry.exportable) continue;
    try {
      files.push({ entry, file: await renderItem(entry.item, project.id) });
    } catch (err) {
      // 승인한 결과물은 빠지면 안 된다 — 실패를 그대로 알린다. 함께 담기(자막)만 빼고 계속한다
      if (entry.state === "approved" || !(err instanceof AppError)) throw err;
      skipped.push({ id: entry.item.id, label: entry.item.label, reason: err.message });
    }
  }

  const names = uniqueZipNames(files.map((f) => f.file.fileName));
  const zipEntries: ZipEntrySource[] = files.map((f, i) => ({ name: names[i]!, data: bodyBuffer(f.file), mtime: now, compress: compressible(f.file.mime) }));
  const chunks: Uint8Array[] = [];
  for await (const chunk of zipChunks(zipEntries)) chunks.push(chunk);
  const body = Buffer.concat(chunks);

  const itemIds = files.map((f) => f.entry.item.id);
  const sources = files.flatMap((f) => f.file.sources ?? []);
  const exp = await saveAsExport({
    projectId: project.id,
    format: "zip",
    body,
    fileName: zipFileName(project.title, now, REVIEW_BUNDLE_LABEL),
    title: `검수 · 전체 묶음 (${files.length}개)`,
    mediaId: null,
    options: { reviewItems: itemIds, files: names, skipped: skipped.map((s) => s.id), demo: files.some((f) => f.file.demo) },
    sources: sources.filter((s, i) => sources.findIndex((o) => o.transcriptId === s.transcriptId && o.version === s.version) === i),
    now,
  });
  logEvent({
    projectId: project.id,
    type: "export.created",
    level: "success",
    message: `검수·내보내기 전체 묶음을 저장했어요: ${exp.fileName} (${files.length}개)`,
    data: { exportId: exp.id, scope: "review", format: "zip", reviewItems: itemIds },
  });
  advanceGuestStage(project.id, "done", "검수·내보내기 전체 묶음을 저장했어요");
  return { export: exp, itemIds, skipped };
}
