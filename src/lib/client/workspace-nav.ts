"use client";

import { useCallback } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

/**
 * 인터뷰 작업공간의 탭·딥링크 상태 (URL 검색 파라미터).
 *   ?tab=prep|files|editor|drafts|archive     작업 순서 5탭: 준비 · 녹음 · 전사문 · 정리 · 내보내기 (tab 이 없으면 녹음)
 *        qa|visuals|interview|overview      예전 주소 호환: 정리+질문하기 · 내보내기(비주얼) · 녹음(화상 답변) · 녹음+정보 시트
 *   &media=<mediaId>    전사 편집기에 열 파일
 *   &seg=<segmentId>    강조·스크롤할 문장 (근거 질의 출처, 핵심 발언 이동)
 *   &segEnd=<segmentId> (선택) 여러 문장 출처의 마지막 문장 — seg~segEnd 를 모두 강조
 *   &t=<ms>             재생 위치
 */
export type WorkspaceTab = "overview" | "files" | "editor" | "drafts" | "qa" | "archive" | "visuals" | "interview" | "prep";

export const WORKSPACE_TABS: WorkspaceTab[] = ["overview", "files", "editor", "drafts", "qa", "archive", "visuals", "interview", "prep"];

/** 화면에 보이는 탭 5개 (준비는 맨 앞, 기본 탭은 녹음) */
export type PrimaryTab = "prep" | "files" | "editor" | "drafts" | "archive";
export const PRIMARY_TABS: PrimaryTab[] = ["prep", "files", "editor", "drafts", "archive"];

/** 예전 탭 주소를 지금의 5탭 중 하나로 */
export function primaryTabOf(tab: WorkspaceTab): PrimaryTab {
  switch (tab) {
    case "prep":
      return "prep";
    case "editor":
      return "editor";
    case "drafts":
    case "qa":
      return "drafts";
    case "archive":
    case "visuals":
      return "archive";
    default:
      return "files";
  }
}

export interface WorkspaceTarget {
  tab?: WorkspaceTab;
  media?: string | null;
  seg?: string | null;
  /** 여러 문장 출처의 마지막 문장 id. seg 를 바꾸면서 주지 않으면 지운다 */
  segEnd?: string | null;
  t?: number | null;
}

const DEEP_LINK_KEYS = ["media", "seg", "segEnd", "t"] as const;

export function useWorkspaceNav() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();

  const rawTab = params.get("tab");
  const tab: WorkspaceTab = (WORKSPACE_TABS as string[]).includes(rawTab ?? "") ? (rawTab as WorkspaceTab) : "files";
  const media = params.get("media");
  const seg = params.get("seg");
  // segEnd 는 seg 와 함께일 때만 의미가 있다
  const segEnd = seg ? params.get("segEnd") : null;
  const tRaw = params.get("t");
  const t = tRaw !== null && /^\d+$/.test(tRaw) ? Number(tRaw) : null;

  const goTo = useCallback(
    (target: WorkspaceTarget, opts: { replace?: boolean } = {}) => {
      const next = new URLSearchParams(params.toString());
      if (target.tab) next.set("tab", target.tab);
      for (const key of DEEP_LINK_KEYS) {
        if (!(key in target)) continue;
        const v = target[key];
        if (v === null || v === undefined || v === "") next.delete(key);
        else next.set(key, String(v));
      }
      // 다른 문장으로 이동하면서 끝 문장을 주지 않았으면 이전 범위를 남기지 않는다
      if ("seg" in target && !("segEnd" in target)) next.delete("segEnd");
      // 탭 이동 시 편집기 전용 파라미터 정리
      if (target.tab && target.tab !== "editor" && !("media" in target)) {
        next.delete("seg");
        next.delete("segEnd");
        next.delete("t");
      }
      const url = `${pathname}?${next.toString()}`;
      if (opts.replace) router.replace(url, { scroll: false });
      else router.push(url, { scroll: false });
    },
    [params, pathname, router],
  );

  return { tab, media, seg, segEnd, t, goTo };
}
