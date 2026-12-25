import "server-only";
import fsp from "node:fs/promises";
import { sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { exportsTable, type MediaRow, type ProjectRow } from "@/lib/db/schema";
import { EXPORT_FORMAT_INFO } from "@/lib/exports/catalog";
import { buildExportFileName } from "@/lib/exports/filename";
import { insertExportRow, toExportDTO } from "@/lib/exports/repo";
import { touchProject } from "@/lib/projects/repo";
import { AppError } from "@/lib/server/errors";
import { logEvent } from "@/lib/server/events";
import { newId } from "@/lib/server/ids";
import { blobEnabled, ensureDirFor, exportPath, publishFile, removeDataPath, resolveDataPath } from "@/lib/server/storage";
import type { ExportDTO, ExportFormat, SourceRef } from "@/lib/types";
import { CLIP_FILE_LABEL, CUT_MODE_INFO, SOURCE_SUBTITLE_NOTE, STT_QUALITY_LABEL, type CutVariant } from "./options";

/**
 * 무음 빼기 결과물을 '내보낸 파일'(exports 표, 범위 cut)로 남긴다 — 내보내기(S12-F06)와 같은 저장 방식:
 * DATA_DIR/exports/<projectId>/<exportId>.<ext> (임시 파일 → 이름 바꾸기) + Blob 반영 + exports 행 + 활동 기록.
 */

const KIND_TITLES: Partial<Record<ExportFormat, string>> = {
  xml: "무음 뺀 컷 목록",
  edl: "무음 뺀 컷 목록",
  csv: "무음 뺀 컷 리스트",
  srt: "무음 뺀 자막",
  vtt: "무음 뺀 자막",
  m4a: "무음 뺀 음성",
  mp4: "무음 뺀 영상",
};

/** 화면 제목: '무음 뺀 자막 · 녹음' / '컷 반영 자막 · 녹음' / '원본 시간 자막 · 녹음' / '숏폼 영상 · 1. 제목 · 녹음' */
export function cutExportTitle(
  format: ExportFormat,
  mediaName: string,
  opts: { lowQuality?: boolean; variant?: CutVariant; sourceSubtitle?: boolean; clip?: { index: number; title: string } | null } = {},
): string {
  const variant = opts.variant ?? "silence";
  let kind = KIND_TITLES[format] ?? "촬영본 편집";
  if (opts.sourceSubtitle) kind = "원본 시간 자막";
  else if (variant === "clip") kind = format === "mp4" ? "숏폼 영상" : "숏폼 음성";
  else if (variant !== "silence") kind = kind.replace(/^무음 뺀 /, "컷 반영 ");
  const clip = variant === "clip" && opts.clip ? `${opts.clip.index}. ${opts.clip.title}` : null;
  return [kind, clip, mediaName, opts.lowQuality ? STT_QUALITY_LABEL : null].filter(Boolean).join(" · ");
}

export interface SaveCutExportInput {
  project: ProjectRow;
  media: MediaRow;
  format: ExportFormat;
  /** 파일 내용 또는 이미 만든 파일(DATA_DIR 안 절대 경로 — 이름만 바꿔 옮긴다) */
  body?: Buffer;
  fromFile?: string;
  /** 정리된 옵션: { noiseDb, minSilenceMs, paddingMs, removedMs, keptMs, cutCount, … } */
  options: Record<string, unknown>;
  sources?: SourceRef[];
  demo?: boolean;
  lowQuality?: boolean;
  /** 이 내보낸 파일의 id (미리 정한 경우 — 작업이 출력 경로를 먼저 알아야 할 때) */
  id?: string;
  /** 컷 계획 종류 (없으면 무음만) */
  variant?: CutVariant;
  /** 원본 시간 자막 (컷 반영 전 시간) */
  sourceSubtitle?: boolean;
  /** 숏폼 후보 한 구간 */
  clip?: { index: number; title: string } | null;
}

/** 결과물 저장 경로(미리 정하기) */
export function cutExportPath(projectId: string, format: ExportFormat, id = newId("ex")): { id: string; rel: string } {
  return { id, rel: exportPath(projectId, id, EXPORT_FORMAT_INFO[format].ext) };
}

export async function saveCutExport(input: SaveCutExportInput): Promise<ExportDTO> {
  const { project, media, format } = input;
  const { id, rel } = cutExportPath(project.id, format, input.id);
  let size = 0;
  try {
    const abs = await ensureDirFor(rel);
    if (input.fromFile) {
      if (input.fromFile !== abs) await fsp.rename(input.fromFile, abs);
    } else {
      const tmp = `${abs}.tmp`;
      await fsp.writeFile(tmp, input.body ?? Buffer.alloc(0));
      await fsp.rename(tmp, abs);
    }
    size = (await fsp.stat(abs)).size;
    await publishFile(rel);
  } catch (err) {
    await removeDataPath(`${rel}.tmp`);
    await removeDataPath(rel);
    throw new AppError("EXPORT_WRITE_FAILED", "파일을 저장하지 못했어요. 저장 공간을 확인해 주세요.", { status: 500, detail: (err as Error).message });
  }
  const variant = input.variant ?? "silence";
  const clip = variant === "clip" && input.clip ? input.clip : null;
  const fileName = buildExportFileName({
    projectTitle: project.title,
    scope: "cut",
    format,
    mediaName: media.originalName,
    label: variant === "clip" ? CLIP_FILE_LABEL : CUT_MODE_INFO[variant].fileLabel,
    note: [clip ? `${clip.index}_${clip.title}` : null, input.sourceSubtitle ? SOURCE_SUBTITLE_NOTE : null, input.lowQuality ? STT_QUALITY_LABEL : null].filter(Boolean).join("_") || null,
    demo: Boolean(input.demo),
  });
  const row = {
    id,
    projectId: project.id,
    mediaId: media.id,
    format,
    scope: "cut" as const,
    title: cutExportTitle(format, media.originalName, { lowQuality: input.lowQuality, variant, sourceSubtitle: input.sourceSubtitle, clip }),
    fileName,
    storagePath: rel,
    mimeType: EXPORT_FORMAT_INFO[format].mimeType,
    sizeBytes: size,
    options: { ...input.options, variant, demo: Boolean(input.demo), ...(input.lowQuality ? { quality: "transcription" } : {}) },
    sources: input.sources ?? [],
    createdAt: Date.now(),
  };
  try {
    insertExportRow(row);
  } catch (err) {
    await removeDataPath(rel);
    throw err;
  }
  // 서버리스: 큰 음성·영상은 Blob 에 올렸으니 함수 임시 공간에서 지운다(내려받기는 Blob 에서 다시 받는다)
  if (blobEnabled() && (format === "m4a" || format === "mp4")) await fsp.rm(resolveDataPath(rel), { force: true });
  touchProject(project.id);
  logEvent({
    projectId: project.id,
    mediaId: media.id,
    type: "export.created",
    level: "success",
    message: `촬영본 편집 ${EXPORT_FORMAT_INFO[format].label} 파일을 만들었어요: ${fileName}`,
    data: { exportId: id, scope: "cut", format },
  });
  return toExportDTO(row);
}

/** 이 작업이 이미 만든 결과물 형식 (서버가 다시 시작돼 작업을 이어 할 때 같은 파일을 두 번 만들지 않게) */
export function formatsMadeByJob(projectId: string, jobId: string): Set<ExportFormat> {
  const rows = getDb()
    .select({ format: exportsTable.format, options: exportsTable.options })
    .from(exportsTable)
    .where(sql`${exportsTable.projectId} = ${projectId} AND ${exportsTable.scope} = 'cut'`)
    .all();
  return new Set(rows.filter((r) => (r.options as { jobId?: unknown } | null)?.jobId === jobId).map((r) => r.format));
}
