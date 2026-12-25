import "server-only";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { getConfig } from "@/lib/server/config";
import { AppError } from "@/lib/server/errors";
import { isValidId } from "@/lib/server/ids";

/** Vercel 함수가 요청 본문으로 받을 수 있는 대략적인 한도. 이보다 큰 파일은 Blob 직접 업로드가 필요하다. */
export const SERVERLESS_BODY_LIMIT = 4_500_000;

export function blobEnabled(): boolean {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN?.trim());
}

export function blobKey(relative: string): string {
  return `studio/${relative.replace(/^\/+/, "")}`;
}

/**
 * 파일 저장소 (로컬 디스크, DATA_DIR 아래).
 * DB 에는 항상 DATA_DIR 기준 상대 경로만 저장하고, 접근 시 resolveDataPath() 로 경로 탈출을 막는다.
 *
 *   media/<projectId>/<mediaId>/original.<ext> | audio.mp3 | peaks.json
 *   exports/<projectId>/<exportId>.<ext>
 *   visuals/<projectId>/<visualId>.<ext>
 *   tmp/
 */

function assertId(id: string, what: string): void {
  if (!isValidId(id)) throw new AppError("BAD_ID", `${what} 식별자가 올바르지 않아요.`, { status: 400 });
}

export function resolveDataPath(relative: string): string {
  const { dataDir } = getConfig();
  const abs = path.resolve(dataDir, relative);
  const root = path.resolve(dataDir) + path.sep;
  if (!abs.startsWith(root)) {
    throw new AppError("BAD_PATH", "허용되지 않은 파일 위치예요.", { status: 400 });
  }
  return abs;
}

export function toRelative(abs: string): string {
  const { dataDir } = getConfig();
  const rel = path.relative(path.resolve(dataDir), abs);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new AppError("BAD_PATH", "허용되지 않은 파일 위치예요.", { status: 400 });
  }
  return rel.split(path.sep).join("/");
}

export function mediaDir(projectId: string, mediaId: string): string {
  assertId(projectId, "인터뷰");
  assertId(mediaId, "녹음");
  return `media/${projectId}/${mediaId}`;
}

export function exportPath(projectId: string, exportId: string, ext: string): string {
  assertId(projectId, "인터뷰");
  assertId(exportId, "내보낸 파일");
  return `exports/${projectId}/${exportId}.${sanitizeExt(ext)}`;
}

export function visualPath(projectId: string, visualId: string, ext: string): string {
  assertId(projectId, "인터뷰");
  assertId(visualId, "비주얼");
  return `visuals/${projectId}/${visualId}.${sanitizeExt(ext)}`;
}

export function tmpDir(): string {
  const p = resolveDataPath("tmp");
  fs.mkdirSync(p, { recursive: true });
  return p;
}

export function sanitizeExt(ext: string): string {
  const e = ext.toLowerCase().replace(/^\./, "").replace(/[^a-z0-9]/g, "");
  return e.slice(0, 8) || "bin";
}

export async function ensureDirFor(relativeFile: string): Promise<string> {
  const abs = resolveDataPath(relativeFile);
  await fsp.mkdir(path.dirname(abs), { recursive: true });
  return abs;
}

/** 지울 경로를 다듬는다 — 앞뒤 '/' 를 걷어낸 뒤 비었거나 데이터 폴더 밖을 가리키면 null(저장소 전체를 지우지 않게) */
function deletableRelative(relative: string | null | undefined): string | null {
  const trimmed = (relative ?? "").replace(/^\/+|\/+$/g, "");
  if (!trimmed) return null;
  try {
    resolveDataPath(trimmed);
  } catch {
    return null;
  }
  return trimmed;
}

export async function removeDataPath(relative: string | null | undefined): Promise<void> {
  const target = deletableRelative(relative);
  if (!target) return;
  try {
    await fsp.rm(resolveDataPath(target), { recursive: true, force: true });
  } catch {
    // 이미 없는 파일은 무시
  }
  await deleteBlob(target);
  // Blob 에는 폴더가 없다. 폴더 경로(media/<projectId> 등)를 키 하나로만 지우면 그 아래 원본·음성·내보낸 파일이 남으므로
  // 끝에 '/' 를 붙인 접두사로 함께 지운다('/' 가 있어야 이름이 겹치는 다른 폴더를 건드리지 않는다).
  const prefix = `${target}/`;
  try {
    await deleteBlobPrefix(prefix);
  } catch (err) {
    console.error("[storage] Blob 접두사 삭제 실패", blobKey(prefix), err);
  }
}

/** 디렉터리(전사 구간 캐시 등)와 그 Blob 접두사('<경로>/')를 함께 지운다. */
export async function removeTree(relativeDir: string): Promise<void> {
  const target = deletableRelative(relativeDir);
  if (!target) return;
  try {
    await fsp.rm(resolveDataPath(target), { recursive: true, force: true });
  } catch {
    /* 없음 */
  }
  await deleteBlobPrefix(`${target}/`);
}

/** 접두사 아래 Blob 을 모두 지운다(쪽 나눔 끝까지). Blob 모드가 아니면 아무것도 하지 않는다. */
async function deleteBlobPrefix(relativePrefix: string): Promise<void> {
  if (!blobEnabled()) return;
  const { list, del } = await import("@vercel/blob");
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  let cursor: string | undefined;
  do {
    const page = await list({ prefix: blobKey(relativePrefix), cursor, token });
    if (page.blobs.length) await del(page.blobs.map((blob) => blob.url), { token });
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
}

export async function fileExists(relative: string | null | undefined): Promise<boolean> {
  if (!relative) return false;
  try {
    await fsp.access(resolveDataPath(relative));
    return true;
  } catch {
    /* 로컬에 없으면 Blob 을 본다 */
  }
  if (!blobEnabled()) return false;
  try {
    const { head } = await import("@vercel/blob");
    await head(blobKey(relative), { token: process.env.BLOB_READ_WRITE_TOKEN });
    return true;
  } catch {
    return false;
  }
}

/**
 * 읽기 전에 로컬 경로를 확보한다.
 * Blob 모드에서는 인스턴스 /tmp 에 없으면 내려받는다. FFmpeg·Range 응답은 로컬 파일이 필요하다.
 */
export async function localFile(relative: string): Promise<string> {
  const abs = resolveDataPath(relative);
  try {
    await fsp.access(abs);
    return abs;
  } catch {
    /* 내려받기 */
  }
  if (!blobEnabled()) {
    throw new AppError("FILE_MISSING", "저장된 파일을 찾을 수 없어요.", { status: 404 });
  }
  const { get } = await import("@vercel/blob");
  const result = await get(blobKey(relative), { access: "private", token: process.env.BLOB_READ_WRITE_TOKEN });
  if (!result || result.statusCode !== 200 || !result.stream) {
    throw new AppError("FILE_MISSING", "저장된 파일을 찾을 수 없어요.", { status: 404 });
  }
  await fsp.mkdir(path.dirname(abs), { recursive: true });
  const web = result.stream as import("node:stream/web").ReadableStream<Uint8Array>;
  await pipeline(Readable.fromWeb(web), fs.createWriteStream(abs));
  return abs;
}

/** 로컬에 쓴 파일을 Blob 에 반영한다. 토큰이 없으면 아무것도 하지 않는다. */
export async function publishFile(relative: string): Promise<void> {
  if (!blobEnabled()) return;
  const abs = resolveDataPath(relative);
  const stat = await fsp.stat(abs);
  const { put } = await import("@vercel/blob");
  await put(blobKey(relative), fs.createReadStream(abs), {
    access: "private",
    token: process.env.BLOB_READ_WRITE_TOKEN,
    addRandomSuffix: false,
    allowOverwrite: true,
    multipart: stat.size > 8 * 1024 * 1024,
    contentType: "application/octet-stream",
  });
}

async function deleteBlob(relative: string): Promise<void> {
  if (!blobEnabled()) return;
  try {
    const { del } = await import("@vercel/blob");
    await del(blobKey(relative), { token: process.env.BLOB_READ_WRITE_TOKEN });
  } catch {
    /* 이미 없는 객체 */
  }
}

/** 남은 디스크 공간 (bytes) — 업로드 전 사전 점검용 */
export async function freeDiskBytes(): Promise<number | null> {
  try {
    const { dataDir } = getConfig();
    await fsp.mkdir(dataDir, { recursive: true });
    const s = await fsp.statfs(dataDir);
    return Number(s.bavail) * Number(s.bsize);
  } catch {
    return null;
  }
}
