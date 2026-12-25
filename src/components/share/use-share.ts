"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, api } from "@/lib/client/api";
import { qk } from "@/lib/client/queries";
import type { CreatedShareLinkDTO, ShareDurationDays, ShareLinkDTO, ShareListResponse } from "@/lib/share/catalog";
import { shareUrl } from "@/lib/share/catalog";

const shareKey = (projectId: string, exportId: string) => [...qk.exports(projectId), "share", exportId] as const;

/** 이 파일의 살아 있는 공유 링크 */
export function useShareLinks(projectId: string, exportId: string | null) {
  return useQuery({
    queryKey: shareKey(projectId, exportId ?? "none"),
    queryFn: () => api<ShareListResponse>(`/api/exports/${exportId}/share`).then((r) => r.links),
    enabled: Boolean(exportId),
    // 대화상자를 열 때마다 새로 받아 내려받기 수가 바로 맞게
    staleTime: 0,
  });
}

export function useCreateShareLink(projectId: string, exportId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (days: ShareDurationDays) => api<{ link: CreatedShareLinkDTO }>(`/api/exports/${exportId}/share`, { method: "POST", json: { days } }).then((r) => r.link),
    onSuccess: (link) => {
      rememberShareToken(link.id, link.token);
      qc.setQueryData<ShareLinkDTO[]>(shareKey(projectId, link.exportId), (prev) => [link, ...(prev ?? [])]);
    },
  });
}

export function useRevokeShareLink(projectId: string, exportId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (linkId: string) => api<{ link: ShareLinkDTO }>(`/api/exports/${exportId}/share/${linkId}`, { method: "DELETE" }).then((r) => r.link),
    onSuccess: (link) => {
      forgetShareToken(link.id);
      qc.setQueryData<ShareLinkDTO[]>(shareKey(projectId, link.exportId), (prev) => (prev ?? []).filter((l) => l.id !== link.id));
    },
  });
}

// ── 이 브라우저에서 만든 링크의 주소 ──
// 서버는 토큰 원문을 저장하지 않는다(해시만). 만든 브라우저만 주소를 기억해 다시 복사할 수 있게 한다.

const TOKENS_KEY = "studio1216.share.tokens";

function readTokens(): Record<string, string> {
  try {
    const raw = window.localStorage.getItem(TOKENS_KEY);
    const v = raw ? (JSON.parse(raw) as unknown) : {};
    return v && typeof v === "object" ? (v as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function writeTokens(map: Record<string, string>): void {
  try {
    window.localStorage.setItem(TOKENS_KEY, JSON.stringify(map));
  } catch {
    /* 저장소를 쓸 수 없는 브라우저 */
  }
}

export function rememberShareToken(linkId: string, token: string): void {
  writeTokens({ ...readTokens(), [linkId]: token });
}

export function forgetShareToken(linkId: string): void {
  const map = readTokens();
  delete map[linkId];
  writeTokens(map);
}

/** 이 브라우저가 주소를 아는 링크면 그 주소 */
export function knownShareUrl(linkId: string): string | null {
  const token = readTokens()[linkId];
  return token ? shareUrl(window.location.origin, token) : null;
}

// ── 클립보드 ──

export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* 아래 대체 방법 */
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

// ── 묶어 받기(ZIP) ──

function fileNameFromDisposition(header: string | null, fallback: string): string {
  if (!header) return fallback;
  const star = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (star) {
    try {
      return decodeURIComponent(star[1]!);
    } catch {
      /* 아래 */
    }
  }
  const plain = /filename="([^"]+)"/i.exec(header);
  return plain ? plain[1]! : fallback;
}

/** 고른 파일을 ZIP 으로 받아 내려받기를 시작한다. 파일 이름(한글)은 서버가 정한다 */
export async function downloadExportsZip(projectId: string, exportIds: string[]): Promise<{ fileName: string; bytes: number }> {
  let res: Response;
  try {
    res = await fetch(`/api/projects/${projectId}/exports/zip`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ exportIds }),
      credentials: "same-origin",
    });
  } catch (err) {
    throw new ApiError(0, "NETWORK", "서버에 연결하지 못했어요. 네트워크 상태를 확인해 주세요.", (err as Error).message);
  }
  if (!res.ok) {
    let body: { error?: { code?: string; message?: string; detail?: string } } | null = null;
    try {
      body = await res.json();
    } catch {
      /* 본문 없음 */
    }
    throw new ApiError(res.status, body?.error?.code ?? `HTTP_${res.status}`, body?.error?.message ?? "파일을 묶지 못했어요.", body?.error?.detail ?? null);
  }
  const blob = await res.blob();
  const fileName = fileNameFromDisposition(res.headers.get("content-disposition"), "결과물.zip");
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return { fileName, bytes: blob.size };
}
