import "server-only";
import { and, asc, eq, gte, lt, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { mediaFiles, type MediaRow } from "@/lib/db/schema";
import { latestJobFor, toJobDTO } from "@/lib/jobs/queue";
import { AppError } from "@/lib/server/errors";
import { logEvent } from "@/lib/server/events";
import { newId } from "@/lib/server/ids";
import { mediaDir, removeDataPath } from "@/lib/server/storage";
import { getTranscriptSummaryByMedia } from "@/lib/transcripts/repo";
import type { LiveMarker, MediaDTO, MediaKind, MediaSource, MediaStatus, TranscriptionState } from "@/lib/types";
import { extOf, guessKind, mediaMimeForExt } from "./formats";

export function transcriptionStateFor(mediaId: string): TranscriptionState {
  const job = latestJobFor({ mediaId, type: "transcribe" });
  const transcript = getTranscriptSummaryByMedia(mediaId);
  let status: TranscriptionState["status"] = "none";
  if (job && (job.status === "queued" || job.status === "processing")) status = job.status;
  else if (job && (job.status === "failed" || job.status === "canceled") && (!transcript || job.createdAt > transcript.updatedAt)) status = job.status;
  else if (transcript) status = "completed";
  else if (job) status = job.status === "completed" ? "completed" : job.status;
  return { status, job: job ? toJobDTO(job) : null, transcript };
}

export function toMediaDTO(row: MediaRow): MediaDTO {
  return {
    id: row.id,
    projectId: row.projectId,
    originalName: row.originalName,
    ext: row.ext,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    uploadedBytes: row.uploadedBytes,
    kind: row.kind,
    status: row.status,
    error: row.errorCode ? { code: row.errorCode, message: row.errorMessage ?? "", detail: row.errorDetail } : null,
    durationMs: row.durationMs,
    audioCodec: row.audioCodec,
    videoCodec: row.videoCodec,
    width: row.width,
    height: row.height,
    hasAudio: Boolean(row.audioPath),
    hasPeaks: Boolean(row.peaksPath),
    position: row.position,
    source: row.source === "live" ? "live" : "upload",
    markerCount: row.liveMarkers?.length ?? 0,
    frameRate: row.frameRate ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    processingJob: (() => {
      const j = latestJobFor({ mediaId: row.id, type: "media_process" });
      return j ? toJobDTO(j) : null;
    })(),
    transcription: transcriptionStateFor(row.id),
  };
}

export function getMedia(id: string): MediaRow | undefined {
  return getDb().select().from(mediaFiles).where(eq(mediaFiles.id, id)).get();
}

export function requireMedia(id: string): MediaRow {
  const m = getMedia(id);
  if (!m) throw new AppError("NOT_FOUND", "녹음을 찾을 수 없어요.", { status: 404 });
  return m;
}

export function listMedia(projectId: string): MediaRow[] {
  return getDb().select().from(mediaFiles).where(eq(mediaFiles.projectId, projectId)).orderBy(asc(mediaFiles.position), asc(mediaFiles.createdAt)).all();
}

export function createMediaSlot(input: {
  projectId: string;
  originalName: string;
  sizeBytes: number;
  /** 클라이언트가 보낸 MIME — 저장·응답에 쓰지 않는다(위조 가능). 확장자에서 정한 MIME 만 저장한다 (SEC-2) */
  mimeType?: string | null;
  failure?: { code: string; message: string; detail?: string | null } | null;
  /** 바로 녹음이면 'live' 와 질문 표시 */
  source?: MediaSource;
  liveMarkers?: LiveMarker[] | null;
}): MediaRow {
  const db = getDb();
  const now = Date.now();
  const id = newId("md");
  const ext = extOf(input.originalName);
  const kind: MediaKind = guessKind(input.originalName);
  const pos = db
    .select({ max: sql<number>`COALESCE(MAX(${mediaFiles.position}), -1)` })
    .from(mediaFiles)
    .where(eq(mediaFiles.projectId, input.projectId))
    .get();
  const row: MediaRow = {
    id,
    projectId: input.projectId,
    originalName: input.originalName.slice(0, 255),
    ext,
    mimeType: mediaMimeForExt(ext),
    sizeBytes: Math.max(0, Math.round(input.sizeBytes)),
    uploadedBytes: 0,
    kind,
    status: input.failure ? "failed" : "pending",
    errorCode: input.failure?.code ?? null,
    errorMessage: input.failure?.message ?? null,
    errorDetail: input.failure?.detail ?? null,
    storagePath: null,
    audioPath: null,
    peaksPath: null,
    durationMs: null,
    audioCodec: null,
    videoCodec: null,
    width: null,
    height: null,
    sampleRate: null,
    channels: null,
    position: (pos?.max ?? -1) + 1,
    source: input.source ?? "upload",
    liveMarkers: input.source === "live" && input.liveMarkers?.length ? input.liveMarkers : null,
    frameRate: null,
    silenceCache: null,
    createdAt: now,
    updatedAt: now,
  };
  db.insert(mediaFiles).values(row).run();
  if (input.failure) {
    logEvent({ projectId: input.projectId, mediaId: id, type: "media.rejected", level: "error", message: `${row.originalName}: ${input.failure.message}` });
  }
  return row;
}

export function updateMedia(id: string, patch: Partial<Omit<MediaRow, "id" | "projectId" | "createdAt">>): MediaRow {
  getDb()
    .update(mediaFiles)
    .set({ ...patch, updatedAt: Date.now() })
    .where(eq(mediaFiles.id, id))
    .run();
  return requireMedia(id);
}

export function setMediaStatus(id: string, status: MediaStatus, error?: { code: string; message: string; detail?: string | null } | null): MediaRow {
  return updateMedia(id, {
    status,
    errorCode: error?.code ?? null,
    errorMessage: error?.message ?? null,
    errorDetail: error?.detail ?? null,
  });
}

export function markMediaFailed(id: string, error: { code: string; message: string; detail?: string | null }): MediaRow {
  const m = setMediaStatus(id, "failed", error);
  logEvent({ projectId: m.projectId, mediaId: id, type: "media.failed", level: "error", message: `${m.originalName}: ${error.message}` });
  return m;
}

/**
 * 브라우저 대기열에 있는 업로드 슬롯의 생존 신호 — pending 슬롯의 갱신 시각만 늘린다(다른 상태는 그대로).
 * @returns 갱신했는지
 */
export function keepPendingUploadAlive(id: string): boolean {
  const m = requireMedia(id);
  if (m.status !== "pending") return false;
  getDb()
    .update(mediaFiles)
    .set({ updatedAt: Date.now() })
    .where(and(eq(mediaFiles.id, id), eq(mediaFiles.status, "pending")))
    .run();
  return true;
}

export async function deleteMedia(id: string): Promise<void> {
  const m = requireMedia(id);
  getDb().delete(mediaFiles).where(eq(mediaFiles.id, id)).run();
  await removeDataPath(mediaDir(m.projectId, m.id));
  logEvent({ projectId: m.projectId, type: "media.deleted", message: `녹음을 지웠어요: ${m.originalName}` });
}

/** 업로드 슬롯만 만들고 이 시간 넘게 바이트가 오지 않으면(브라우저가 닫힘) 실패로 기록 */
export const PENDING_UPLOAD_TIMEOUT_MS = 30 * 60_000;
/** 같은 프로젝트에서 이 시간 안에 바이트를 받은 업로드가 있으면 "대기열이 줄어드는 중"으로 본다 */
export const ACTIVE_UPLOAD_WINDOW_MS = 5 * 60_000;

/**
 * 업로드 슬롯만 만들고 30분 넘게 바이트가 오지 않은 항목 → 실패 사유 기록.
 * 브라우저는 파일마다 슬롯을 먼저 만들고 2개씩 차례로 올리므로, 큰 파일 앞에서 기다리는 슬롯은 30분을 넘길 수 있다.
 * 그래서 (1) 열린 탭이 대기 중인 슬롯에 주기적으로 keepAlive 를 보내고(use-uploader.ts → PATCH /api/media/:id),
 * (2) 같은 프로젝트에 최근 바이트를 받은 업로드(uploading)가 있으면 대기 슬롯을 실패로 만들지 않는다 (correctness-4).
 */
export function failStalePendingUploads(now = Date.now()): number {
  const db = getDb();
  const candidates = db
    .select()
    .from(mediaFiles)
    .where(and(eq(mediaFiles.status, "pending"), lt(mediaFiles.updatedAt, now - PENDING_UPLOAD_TIMEOUT_MS)))
    .all();
  const draining = new Set(
    db
      .select({ projectId: mediaFiles.projectId })
      .from(mediaFiles)
      .where(and(eq(mediaFiles.status, "uploading"), gte(mediaFiles.updatedAt, now - ACTIVE_UPLOAD_WINDOW_MS)))
      .all()
      .map((r) => r.projectId),
  );
  const stale = candidates.filter((m) => !draining.has(m.projectId));
  for (const m of stale) {
    markMediaFailed(m.id, { code: "UPLOAD_NOT_STARTED", message: "올리기가 시작되지 않았어요(브라우저가 닫혔을 수 있어요). 다시 올려 주세요." });
  }
  // 업로드 중(uploading) 상태로 1시간 이상 갱신이 없으면 중단으로 간주
  const stuck = db
    .select()
    .from(mediaFiles)
    .where(and(eq(mediaFiles.status, "uploading"), lt(mediaFiles.updatedAt, now - 60 * 60_000)))
    .all();
  for (const m of stuck) {
    markMediaFailed(m.id, { code: "UPLOAD_INTERRUPTED", message: "올리기가 중간에 멈췄어요. 다시 올려 주세요." });
  }
  return stale.length + stuck.length;
}
