/**
 * 공유 링크 · 묶어 받기 — 화면·서버 공용 상수와 API 타입 (서버 전용 코드 없음).
 * 공유 링크는 로그인 없이 내보낸 파일 하나를 받는 주소다(결정 A7: 기본 7일 만료, 언제든 끊기).
 */

import { SHARE_PATH_PREFIX } from "@/lib/public-paths";

/** 공개 화면 경로 접두사 — proxy 가 로그인 없이 통과시킨다 (정본: src/lib/public-paths.ts) */
export const SHARE_PAGE_PREFIX = SHARE_PATH_PREFIX;
export const SHARE_API_PREFIX = "/api/s/";

export const SHARE_DURATION_DAYS = [1, 7, 30] as const;
export type ShareDurationDays = (typeof SHARE_DURATION_DAYS)[number];
export const SHARE_DEFAULT_DAYS: ShareDurationDays = 7;

export function isShareDuration(v: unknown): v is ShareDurationDays {
  return typeof v === "number" && (SHARE_DURATION_DAYS as readonly number[]).includes(v);
}

/** 토큰: 32바이트 무작위 값의 base64url (43자) */
export const SHARE_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

export function shareUrl(origin: string, token: string): string {
  return `${origin.replace(/\/+$/, "")}${SHARE_PAGE_PREFIX}${token}`;
}

/** 공개 응답에 붙이는 헤더 — 검색 노출 금지, 캐시 금지, 주소를 다른 사이트로 넘기지 않음 */
export const SHARE_RESPONSE_HEADERS: Record<string, string> = {
  "X-Robots-Tag": "noindex, nofollow",
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
};

export interface ShareLinkDTO {
  id: string;
  exportId: string;
  createdAt: number;
  expiresAt: number;
  revokedAt: number | null;
  downloadCount: number;
  lastDownloadedAt: number | null;
}

/** 만들 때만 토큰(주소)을 돌려준다 — 서버는 토큰 원문을 저장하지 않는다 */
export interface CreatedShareLinkDTO extends ShareLinkDTO {
  token: string;
  url: string;
}

export interface ShareListResponse {
  links: ShareLinkDTO[];
}

/** 묶어 받기 한 번에 넣을 수 있는 파일 수·합계 크기 (Vercel /tmp 는 수백 MB) */
export const ZIP_MAX_FILES = 50;
export const ZIP_MAX_TOTAL_BYTES = 200 * 1024 * 1024;
