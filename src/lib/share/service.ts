import "server-only";
import crypto from "node:crypto";
import { and, desc, eq, gt, isNull, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { exportsTable, shareLinks, type ExportRow, type ShareLinkRow } from "@/lib/db/schema";
import { requireExportRow } from "@/lib/exports/repo";
import { AppError } from "@/lib/server/errors";
import { logEvent } from "@/lib/server/events";
import { newId } from "@/lib/server/ids";
import { SHARE_DEFAULT_DAYS, SHARE_TOKEN_RE, isShareDuration, shareUrl, type CreatedShareLinkDTO, type ShareLinkDTO } from "./catalog";

/**
 * 공유 링크 (결정 A7) — 로그인 없이 내보낸 파일 하나를 받는 주소.
 *  - 토큰: 32바이트 무작위 값(base64url 43자). DB 에는 sha256 만 저장하고 원문은 만들 때 한 번만 돌려준다
 *  - 만료(기본 7일, 1·7·30일 중 선택)·끊기(revoked_at)·지운 파일은 모두 같은 '없음'으로 다룬다
 *  - 내려받기 수는 첨부 내려받기(처음부터 받는 요청)만 센다 — 재생·이어 받기 Range 요청은 세지 않는다
 */

const DAY_MS = 86_400_000;

export function newShareToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}

export function hashShareToken(token: string): string {
  return crypto.createHash("sha256").update(token, "utf8").digest("base64url");
}

/** 공개 주소의 기준 — STUDIO_PUBLIC_URL 이 있으면 그것, 없으면 요청 주소 */
const HOST_HEADER_RE = /^(?:[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*|\[[0-9A-Fa-f:.]+\])(?::\d{1,5})?$/;

/**
 * 메일·공유 링크에 넣을 앱 주소. STUDIO_PUBLIC_URL > X-Forwarded-Host(Vercel 등) > Host > 요청 URL 순.
 * next start 는 req.url 의 호스트를 localhost 로 바꿔 두므로 브라우저가 연 주소(Host)를 먼저 본다.
 */
export function publicOrigin(req: Request): string {
  const fromEnv = process.env.STUDIO_PUBLIC_URL?.trim();
  if (fromEnv && /^https?:\/\//i.test(fromEnv)) return fromEnv.replace(/\/+$/, "");
  const reqUrl = new URL(req.url);
  const first = (v: string | null) => v?.split(",")[0]?.trim() || null;
  const host = first(req.headers.get("x-forwarded-host")) ?? first(req.headers.get("host"));
  if (!host || !HOST_HEADER_RE.test(host)) return reqUrl.origin;
  const proto = first(req.headers.get("x-forwarded-proto"));
  const scheme = proto === "https" || proto === "http" ? proto : reqUrl.protocol.replace(/:$/, "");
  return `${scheme}://${host}`;
}

export function toShareLinkDTO(row: ShareLinkRow): ShareLinkDTO {
  return {
    id: row.id,
    exportId: row.exportId,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    revokedAt: row.revokedAt,
    downloadCount: row.downloadCount,
    lastDownloadedAt: row.lastDownloadedAt,
  };
}

export function createShareLink(input: { exportId: string; days?: number; origin: string; now?: number }): CreatedShareLinkDTO {
  const exp = requireExportRow(input.exportId);
  const days: number = input.days ?? SHARE_DEFAULT_DAYS;
  if (!isShareDuration(days)) throw new AppError("BAD_DURATION", "링크 기간은 1일·7일·30일 중에서 골라 주세요.", { status: 400 });
  const now = input.now ?? Date.now();
  const token = newShareToken();
  const row: ShareLinkRow = {
    id: newId("sl"),
    tokenHash: hashShareToken(token),
    exportId: exp.id,
    projectId: exp.projectId,
    expiresAt: now + days * DAY_MS,
    revokedAt: null,
    downloadCount: 0,
    lastDownloadedAt: null,
    createdAt: now,
  };
  getDb().insert(shareLinks).values(row).run();
  return { ...toShareLinkDTO(row), token, url: shareUrl(input.origin, token) };
}

/** 이 파일의 살아 있는 링크(끊지 않았고 만료 전) — 최신순 */
export function listShareLinks(exportId: string, now = Date.now()): ShareLinkDTO[] {
  requireExportRow(exportId);
  return getDb()
    .select()
    .from(shareLinks)
    .where(and(eq(shareLinks.exportId, exportId), isNull(shareLinks.revokedAt), gt(shareLinks.expiresAt, now)))
    // Postgres 의 share_links 에는 rowid 열이 없다 — 같은 시각이면 id 로 순서를 고정한다
    .orderBy(desc(shareLinks.createdAt), desc(shareLinks.id))
    .all()
    .map(toShareLinkDTO);
}

/** 링크 끊기 — 이미 끊긴 링크를 다시 끊어도 같은 결과 */
export function revokeShareLink(exportId: string, linkId: string, now = Date.now()): ShareLinkDTO {
  const row = getDb().select().from(shareLinks).where(and(eq(shareLinks.id, linkId), eq(shareLinks.exportId, exportId))).get();
  if (!row) throw new AppError("NOT_FOUND", "공유 링크를 찾을 수 없어요.", { status: 404 });
  if (row.revokedAt) return toShareLinkDTO(row);
  getDb().update(shareLinks).set({ revokedAt: now }).where(eq(shareLinks.id, linkId)).run();
  logEvent({ projectId: row.projectId, type: "share.revoked", message: "공유 링크를 끊었어요" });
  return toShareLinkDTO({ ...row, revokedAt: now });
}

/** 여러 링크를 한 번에 끊는다 (메일 보내기가 실패했을 때 만든 링크 정리) */
export function revokeShareLinks(ids: string[], now = Date.now()): void {
  for (const id of ids) getDb().update(shareLinks).set({ revokedAt: now }).where(and(eq(shareLinks.id, id), isNull(shareLinks.revokedAt))).run();
}

export interface ResolvedShare {
  link: ShareLinkRow;
  exp: ExportRow;
}

/**
 * 토큰 → 살아 있는 링크와 파일. 모양이 틀리거나 없거나 만료·끊김이면 null (모두 같은 404).
 * 비교는 해시로 한다 — 받은 토큰을 sha256 한 값으로 유일 색인을 찾으므로 원문 비교 시간 차이가 생기지 않는다.
 */
export function resolveShareToken(token: string, now = Date.now()): ResolvedShare | null {
  if (typeof token !== "string" || !SHARE_TOKEN_RE.test(token)) return null;
  const hash = hashShareToken(token);
  const link = getDb().select().from(shareLinks).where(eq(shareLinks.tokenHash, hash)).get();
  if (!link) return null;
  const a = Buffer.from(link.tokenHash);
  const b = Buffer.from(hash);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  if (link.revokedAt || link.expiresAt <= now) return null;
  const exp = getDb().select().from(exportsTable).where(eq(exportsTable.id, link.exportId)).get();
  if (!exp) return null;
  return { link, exp };
}

export function recordShareDownload(linkId: string, now = Date.now()): void {
  getDb()
    .update(shareLinks)
    .set({ downloadCount: sql`${shareLinks.downloadCount} + 1`, lastDownloadedAt: now })
    .where(eq(shareLinks.id, linkId))
    .run();
}

export function getShareLinkRow(id: string): ShareLinkRow | undefined {
  return getDb().select().from(shareLinks).where(eq(shareLinks.id, id)).get();
}

/** 공개 화면에 보일 파일 종류 — 음성·영상이면 재생기를 보인다 */
export function shareMediaKind(mimeType: string): "audio" | "video" | null {
  if (mimeType.startsWith("audio/")) return "audio";
  if (mimeType.startsWith("video/")) return "video";
  return null;
}
