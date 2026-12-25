import "server-only";
import fs from "node:fs";
import fsp from "node:fs/promises";
import { Zip, ZipDeflate, ZipPassThrough } from "fflate";
import { AppError } from "@/lib/server/errors";
import { logEvent } from "@/lib/server/events";
import { isValidId } from "@/lib/server/ids";
import { localFile } from "@/lib/server/storage";
import { requireProject } from "@/lib/projects/repo";
import { getExportRow } from "@/lib/exports/repo";
import { sanitizeFileNamePart } from "@/lib/exports/filename";
import { resolveTimeZone } from "@/lib/exports/time";
import type { ExportRow } from "@/lib/db/schema";
import { ZIP_MAX_FILES, ZIP_MAX_TOTAL_BYTES } from "./catalog";

/**
 * 묶어 받기 (결정 A8) — 고른 내보낸 파일을 ZIP 하나로.
 *  - 항목 이름은 NFC 로 맞추고 UTF-8 표시(일반 목적 플래그 0x800)를 붙인다 — fflate 는 ASCII 밖 글자가 있는 이름에 이 표시를 켠다.
 *    macOS 의 풀어쓴 한글(NFD)이나 표시 없는 UTF-8 이름은 Windows 탐색기에서 깨져 보인다
 *  - 같은 이름은 ' (2)' · ' (3)' 을 붙인다(대소문자만 다른 이름도 같은 이름으로 본다 — Windows 파일 시스템 기준)
 *  - 스트리밍: 소비자가 읽는 만큼만 파일을 읽어 압축한다(메모리에 ZIP 전체를 올리지 않음). Vercel 은 스트리밍 응답에 4.5MB 한도가 없다
 *  - 텍스트 계열은 압축(deflate), 이미 압축된 형식(DOCX·음성·영상)은 그대로 담는다(stored)
 */

export interface ZipEntrySource {
  name: string;
  /** 디스크의 파일 (스트리밍으로 읽는다) */
  absPath?: string;
  /** 메모리에 있는 내용 (검수·내보내기처럼 그 자리에서 만든 작은 파일) — absPath 대신 */
  data?: Uint8Array;
  mtime: number;
  compress: boolean;
}

function splitExt(name: string): [string, string] {
  const i = name.lastIndexOf(".");
  return i > 0 ? [name.slice(0, i), name.slice(i)] : [name, ""];
}

/** 이름 목록 → ZIP 안 이름 (NFC · 같은 이름에 번호) */
export function uniqueZipNames(names: string[]): string[] {
  const used = new Set<string>();
  return names.map((raw) => {
    const clean = (sanitizeFileNamePart(raw, 120) || "파일").normalize("NFC");
    const [base, ext] = splitExt(clean);
    let candidate = clean;
    for (let n = 2; used.has(candidate.toLowerCase()); n++) candidate = `${base} (${n})${ext}`;
    used.add(candidate.toLowerCase());
    return candidate;
  });
}

function yymmdd(ms: number, timeZone: string): string {
  const fmt = new Intl.DateTimeFormat("en-US", { timeZone, year: "2-digit", month: "2-digit", day: "2-digit" });
  const p: Record<string, string> = {};
  for (const part of fmt.formatToParts(new Date(ms))) p[part.type] = part.value;
  return `${p.year}${p.month}${p.day}`;
}

/** `인터뷰이름_결과물_YYMMDD.zip` (STUDIO_TIMEZONE 기준 날짜). 검수·내보내기의 전체 묶음은 label 을 '전체묶음'으로 */
export function zipFileName(projectTitle: string, now = Date.now(), label = "결과물"): string {
  const title = sanitizeFileNamePart(projectTitle) || "인터뷰";
  return `${title}_${label}_${yymmdd(now, resolveTimeZone(process.env.STUDIO_TIMEZONE))}.zip`.normalize("NFC");
}

/** 텍스트 계열만 압축한다. DOCX(application/vnd.openxmlformats-…)는 이미 ZIP 이라 'xml' 을 품고 있어도 그대로 담는다 */
export function compressible(mime: string): boolean {
  const base = (mime.split(";")[0] ?? "").trim().toLowerCase();
  return (
    base.startsWith("text/") ||
    base === "application/json" ||
    base.endsWith("+json") ||
    base === "application/xml" ||
    base.endsWith("+xml") ||
    base === "application/x-subrip"
  );
}

/** ZIP 바이트를 조금씩 만드는 비동기 생성기 — 다음 조각을 달라고 할 때만 파일을 더 읽는다 */
export async function* zipChunks(entries: ZipEntrySource[]): AsyncGenerator<Uint8Array> {
  const queue: Uint8Array[] = [];
  let failure: unknown = null;
  const zip = new Zip((err, data) => {
    if (err) failure = err;
    else if (data.length) queue.push(data);
  });
  for (const entry of entries) {
    const file = entry.compress ? new ZipDeflate(entry.name, { level: 6 }) : new ZipPassThrough(entry.name);
    file.mtime = new Date(entry.mtime);
    zip.add(file);
    if (entry.data) {
      file.push(entry.data, true);
      if (failure) throw failure;
      while (queue.length) yield queue.shift()!;
      continue;
    }
    if (!entry.absPath) throw new Error(`zip entry without content: ${entry.name}`);
    for await (const chunk of fs.createReadStream(entry.absPath, { highWaterMark: 256 * 1024 })) {
      file.push(chunk as Buffer);
      if (failure) throw failure;
      while (queue.length) yield queue.shift()!;
    }
    file.push(new Uint8Array(0), true);
    if (failure) throw failure;
    while (queue.length) yield queue.shift()!;
  }
  zip.end();
  if (failure) throw failure;
  while (queue.length) yield queue.shift()!;
}

export function zipStream(entries: ZipEntrySource[]): ReadableStream<Uint8Array> {
  const it = zipChunks(entries);
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const next = await it.next();
        if (next.done) controller.close();
        else controller.enqueue(next.value);
      } catch (err) {
        controller.error(err);
      }
    },
    async cancel() {
      await it.return(undefined);
    },
  });
}

/** 고른 파일 검사 → 로컬 경로 확보(Blob 이면 /tmp 로 받기) → ZIP 스트림. 문제는 스트림 시작 전에 사유와 함께 실패한다 */
export async function prepareExportsZip(projectId: string, exportIds: string[], now = Date.now()): Promise<{ fileName: string; stream: ReadableStream<Uint8Array>; count: number; totalBytes: number }> {
  const project = requireProject(projectId);
  const ids = [...new Set(exportIds)];
  if (!ids.length) throw new AppError("NO_FILES", "묶을 파일을 하나 이상 골라 주세요.", { status: 400 });
  if (ids.length > ZIP_MAX_FILES) throw new AppError("TOO_MANY_FILES", `한 번에 ${ZIP_MAX_FILES}개까지 묶을 수 있어요.`, { status: 400 });
  const rows: ExportRow[] = ids.map((id) => {
    const row = isValidId(id) ? getExportRow(id) : undefined;
    if (!row || row.projectId !== project.id) throw new AppError("NOT_FOUND", "이 인터뷰에서 내보낸 파일을 찾을 수 없어요. 이미 지웠을 수 있어요.", { status: 404 });
    return row;
  });
  const totalBytes = rows.reduce((sum, r) => sum + (r.sizeBytes || 0), 0);
  if (totalBytes > ZIP_MAX_TOTAL_BYTES) {
    throw new AppError("ZIP_TOO_LARGE", `고른 파일이 모두 ${Math.round(totalBytes / 1024 / 1024)}MB 예요. 한 번에 ${Math.round(ZIP_MAX_TOTAL_BYTES / 1024 / 1024)}MB 까지 묶을 수 있어요. 나눠서 받아 주세요.`, { status: 400 });
  }
  const names = uniqueZipNames(rows.map((r) => r.fileName));
  const entries: ZipEntrySource[] = [];
  for (const [i, row] of rows.entries()) {
    const absPath = await localFile(row.storagePath);
    await fsp.access(absPath).catch(() => {
      throw new AppError("FILE_MISSING", "저장된 파일을 찾을 수 없어요.", { status: 404 });
    });
    entries.push({ name: names[i]!, absPath, mtime: row.createdAt, compress: compressible(row.mimeType) });
  }
  logEvent({ projectId: project.id, type: "export.zip", message: `내보낸 파일 ${rows.length}개를 묶어 받았어요` });
  return { fileName: zipFileName(project.title, now), stream: zipStream(entries), count: rows.length, totalBytes };
}
