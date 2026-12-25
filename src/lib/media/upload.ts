import "server-only";
import fs from "node:fs";
import fsp from "node:fs/promises";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { enqueueJob } from "@/lib/jobs/queue";
import { getConfig } from "@/lib/server/config";
import { AppError } from "@/lib/server/errors";
import { logEvent } from "@/lib/server/events";
import { redactServerPaths } from "@/lib/server/redact";
import { ensureDirFor, fileExists, freeDiskBytes, mediaDir, publishFile, sanitizeExt } from "@/lib/server/storage";
import { touchProject } from "@/lib/projects/repo";
import { formatBytes, isMediaExt } from "./formats";
import { markMediaFailed, requireMedia, updateMedia } from "./repo";
import type { MediaRow } from "@/lib/db/schema";
import type { SttProviderId } from "@/lib/types";

/**
 * 원본 파일 수신 (PUT 스트리밍 — 메모리에 전체를 올리지 않는다).
 * 어떤 단계에서 실패해도 media_files 에 사유를 남긴다(S12-F01 검수 기준).
 */
export async function receiveUpload(
  mediaId: string,
  body: ReadableStream<Uint8Array> | null,
  opts: { contentLength: number | null; autoTranscribe: boolean; provider?: SttProviderId; language?: string },
): Promise<MediaRow> {
  const media = requireMedia(mediaId);
  // 바이트는 막 만든(pending) 슬롯에만 받는다. 실패한 슬롯(형식 거절·취소·중단)은 '다시 올리기'가 새 슬롯을 만든다.
  //  - 취소한 업로드가 대기열에서 뒤늦게 올라오는 것을 막고(upload-queued-cancel-ignored)
  //  - 검증에 실패한 슬롯(.m3u8 등)에 직접 PUT 해 원본을 저장하는 우회를 막는다(SEC-1)
  if (media.status === "failed") {
    if (media.errorCode === "UPLOAD_CANCELED") {
      throw new AppError("UPLOAD_CANCELED", "올리기를 취소한 녹음이에요. 다시 올리기로 새로 올려 주세요.", { status: 409 });
    }
    if (media.storagePath) {
      throw new AppError("UPLOAD_STATE", "이미 받은 녹음이에요. 준비를 다시 하려면 '다시 시도'를 눌러 주세요.", { status: 409 });
    }
    throw new AppError("UPLOAD_STATE", "올리지 못한 녹음이에요. 다시 올리기로 새로 올려 주세요.", { status: 409 });
  }
  if (media.status !== "pending") {
    throw new AppError("UPLOAD_STATE", "이미 올렸거나 준비 중인 녹음이에요.", { status: 409 });
  }
  if (!isMediaExt(media.ext)) {
    const msg = `지원하지 않는 파일 형식이에요${media.ext ? ` (.${media.ext})` : ""}.`;
    markMediaFailed(mediaId, { code: "UNSUPPORTED_TYPE", message: msg });
    throw new AppError("UNSUPPORTED_TYPE", msg, { status: 415 });
  }
  if (!body) {
    throw new AppError("NO_BODY", "올릴 내용이 비어 있어요.", { status: 400 });
  }

  const { maxUploadBytes } = getConfig();
  const declared = media.sizeBytes;
  if (opts.contentLength !== null && declared > 0 && opts.contentLength !== declared) {
    markMediaFailed(mediaId, { code: "SIZE_MISMATCH", message: "받은 크기가 원본 파일 크기와 달라요. 다시 올려 주세요." });
    throw new AppError("SIZE_MISMATCH", "받은 크기가 원본 파일 크기와 달라요.", { status: 400 });
  }
  const free = await freeDiskBytes();
  if (free !== null && free < declared + 200 * 1024 * 1024) {
    const msg = `서버 저장 공간이 모자라요(남은 공간 ${formatBytes(free)}). 관리자에게 알려 주세요.`;
    markMediaFailed(mediaId, { code: "DISK_FULL", message: msg });
    throw new AppError("DISK_FULL", msg, { status: 507 });
  }

  // 저장 확장자는 검증된 허용 확장자만 (위에서 확인)
  const rel = `${mediaDir(media.projectId, media.id)}/original.${sanitizeExt(media.ext)}`;
  const abs = await ensureDirFor(rel);
  const part = `${abs}.part`;
  updateMedia(mediaId, { status: "uploading", uploadedBytes: 0, errorCode: null, errorMessage: null, errorDetail: null });

  let received = 0;
  let lastWrite = Date.now();
  const counter = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      received += chunk.length;
      if (received > maxUploadBytes || (declared > 0 && received > declared)) {
        cb(new AppError("TOO_LARGE", `파일이 올리기 한도(${formatBytes(maxUploadBytes)})나 알려 준 크기를 넘었어요.`, { status: 413 }));
        return;
      }
      const now = Date.now();
      if (now - lastWrite > 1000) {
        lastWrite = now;
        try {
          updateMedia(mediaId, { uploadedBytes: received });
        } catch {
          /* 진행률 기록 실패는 무시 */
        }
      }
      cb(null, chunk);
    },
  });

  try {
    await pipeline(Readable.fromWeb(body as import("node:stream/web").ReadableStream<Uint8Array>), counter, fs.createWriteStream(part));
  } catch (err) {
    await fsp.rm(part, { force: true });
    const e = err as NodeJS.ErrnoException & { code?: string };
    let failure: { code: string; message: string; detail?: string };
    if (err instanceof AppError) failure = { code: err.code, message: err.message };
    else if (e.code === "ENOSPC") failure = { code: "DISK_FULL", message: "서버 저장 공간이 모자라 다 올리지 못했어요." };
    else failure = { code: "UPLOAD_INTERRUPTED", message: "올리는 중에 끊겼어요(네트워크 끊김 또는 취소). 다시 올려 주세요.", detail: redactServerPaths(e.message, [part, abs]) };
    markMediaFailed(mediaId, failure);
    throw new AppError(failure.code, failure.message, { status: err instanceof AppError ? err.status : 400 });
  }

  if (declared > 0 && received !== declared) {
    await fsp.rm(part, { force: true });
    const failure = { code: "UPLOAD_INCOMPLETE", message: `다 올리지 못했어요(${formatBytes(received)} / ${formatBytes(declared)}). 다시 올려 주세요.` };
    markMediaFailed(mediaId, failure);
    throw new AppError(failure.code, failure.message, { status: 400 });
  }
  if (received === 0) {
    await fsp.rm(part, { force: true });
    markMediaFailed(mediaId, { code: "EMPTY_FILE", message: "빈 파일이에요(0바이트)." });
    throw new AppError("EMPTY_FILE", "빈 파일이에요(0바이트).", { status: 400 });
  }

  await fsp.rename(part, abs);
  await publishFile(rel);
  const updated = updateMedia(mediaId, { storagePath: rel, uploadedBytes: received, sizeBytes: received, status: "processing" });
  enqueueJob({
    type: "media_process",
    projectId: media.projectId,
    mediaId,
    maxAttempts: 2,
    payload: { autoTranscribe: opts.autoTranscribe, provider: opts.provider, language: opts.language },
  });
  touchProject(media.projectId);
  logEvent({ projectId: media.projectId, mediaId, type: "media.uploaded", message: `${media.originalName} 녹음을 올렸어요 (${formatBytes(received)})` });
  return updated;
}

/**
 * Vercel Blob 직접 업로드가 끝난 뒤 호출한다.
 * 바이트는 이미 Blob 에 있고, 여기서는 경로를 기록하고 분석 작업을 넣는다.
 */
export async function acceptRemoteUpload(
  mediaId: string,
  opts: { bytes: number; autoTranscribe: boolean; provider?: SttProviderId; language?: string },
): Promise<MediaRow> {
  const media = requireMedia(mediaId);
  if (media.status === "failed") {
    throw new AppError("UPLOAD_STATE", "올리지 못한 녹음이에요. 다시 올리기로 새로 올려 주세요.", { status: 409 });
  }
  if (media.status !== "pending" && media.status !== "uploading") {
    throw new AppError("UPLOAD_STATE", "이미 올렸거나 준비 중인 녹음이에요.", { status: 409 });
  }
  const rel = `${mediaDir(media.projectId, media.id)}/original.${sanitizeExt(media.ext)}`;
  if (!(await fileExists(rel))) {
    throw new AppError("NO_BODY", "저장소에서 올린 파일을 찾지 못했어요. 다시 올려 주세요.", { status: 400 });
  }
  const received = opts.bytes > 0 ? opts.bytes : media.sizeBytes;
  if (media.sizeBytes > 0 && received !== media.sizeBytes) {
    const message = `받은 크기가 원본 파일 크기와 달라요(${received} / ${media.sizeBytes}).`;
    markMediaFailed(mediaId, { code: "SIZE_MISMATCH", message });
    throw new AppError("SIZE_MISMATCH", message, { status: 400 });
  }
  const updated = updateMedia(mediaId, {
    storagePath: rel,
    uploadedBytes: received,
    sizeBytes: received,
    status: "processing",
    errorCode: null,
    errorMessage: null,
    errorDetail: null,
  });
  enqueueJob({
    type: "media_process",
    projectId: media.projectId,
    mediaId,
    maxAttempts: 2,
    payload: { autoTranscribe: opts.autoTranscribe, provider: opts.provider, language: opts.language },
  });
  touchProject(media.projectId);
  logEvent({ projectId: media.projectId, mediaId, type: "media.uploaded", message: `${media.originalName} 녹음을 올렸어요 (${formatBytes(received)})` });
  return updated;
}

/** 처리(분석·오디오 추출) 실패 항목 다시 처리 */
export function retryProcessing(mediaId: string): MediaRow {
  const media = requireMedia(mediaId);
  if (media.status !== "failed") throw new AppError("NOT_FAILED", "준비에 실패한 녹음만 다시 시도할 수 있어요.", { status: 409 });
  if (!media.storagePath) {
    throw new AppError("NEED_REUPLOAD", "원본이 서버에 없어요. 파일을 다시 올려 주세요.", { status: 409 });
  }
  const m = updateMedia(mediaId, { status: "processing", errorCode: null, errorMessage: null, errorDetail: null });
  enqueueJob({ type: "media_process", projectId: media.projectId, mediaId, maxAttempts: 2, payload: {} });
  return m;
}
