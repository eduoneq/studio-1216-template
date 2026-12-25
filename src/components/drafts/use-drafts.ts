"use client";

import { useSyncExternalStore } from "react";
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { api, ApiError, errorMessage } from "@/lib/client/api";
import { qk } from "@/lib/client/queries";
import type { DraftContent, DraftDTO, DraftSection, ErrorInfo } from "@/lib/types";

/** GET/POST/PATCH 응답 */
export interface DraftResponse {
  draft: DraftDTO | null;
  /** 마지막 생성 요청(섹션·파일) — 실패 후 '다시 시도' */
  lastRequest: { sections: DraftSection[]; mediaIds: string[] } | null;
}

export interface SaveDraftBody {
  baseVersion: number;
  content?: DraftContent;
  review?: Partial<Record<DraftSection, { reviewed: boolean }>>;
}

/**
 * 인터뷰 통계·활동 기록만 새로 고친다.
 * (정리·질문하기 쿼리 자신은 건드리지 않아야 queryFn 안에서 불러도 무한 새로고침이 생기지 않는다)
 */
export function refreshProjectMeta(qc: QueryClient, projectId: string): void {
  setTimeout(() => {
    void qc.invalidateQueries({ queryKey: qk.project(projectId), exact: true });
    void qc.invalidateQueries({ queryKey: qk.events(projectId) });
    void qc.invalidateQueries({ queryKey: qk.projectsAll });
    void qc.invalidateQueries({ queryKey: qk.dashboard });
  }, 0);
}

export function toErrorInfo(err: unknown): ErrorInfo {
  if (err instanceof ApiError) return { code: err.code, message: err.message, detail: err.detail };
  return { code: "ERROR", message: errorMessage(err) };
}

export function useDraft(projectId: string) {
  const qc = useQueryClient();
  return useQuery({
    queryKey: qk.drafts(projectId),
    queryFn: async () => {
      const prev = qc.getQueryData<DraftResponse>(qk.drafts(projectId));
      const next = await api<DraftResponse>(`/api/projects/${projectId}/drafts`);
      // 생성이 끝나면(생성 중 → 준비/실패) 단계 표시(워크플로)도 갱신
      if (prev?.draft?.status === "generating" && next.draft?.status !== "generating") refreshProjectMeta(qc, projectId);
      return next;
    },
    refetchInterval: (q) => (q.state.data?.draft?.status === "generating" ? 1200 : false),
  });
}

export function useGenerateDraft(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { mediaIds?: string[]; sections?: DraftSection[] }) => api<DraftResponse>(`/api/projects/${projectId}/drafts`, { method: "POST", json: body }),
    onSuccess: (res) => {
      qc.setQueryData(qk.drafts(projectId), res);
      refreshProjectMeta(qc, projectId);
    },
  });
}

export function useSaveDraft(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ draftId, body }: { draftId: string; body: SaveDraftBody }) => api<DraftResponse>(`/api/drafts/${draftId}`, { method: "PATCH", json: body }),
    onSuccess: (res) => {
      qc.setQueryData(qk.drafts(projectId), res);
      refreshProjectMeta(qc, projectId);
    },
  });
}

// ───────────────────────── 저장 전 수정 내용 (탭을 오가도 유지) ─────────────────────────

/**
 * 담당자가 고치는 중인 내용. 작업공간 탭을 바꾸면 패널이 언마운트되므로(예: 근거 칩 → 전사문 탭)
 * 컴포넌트 상태 대신 모듈 저장소(useSyncExternalStore)에 둔다. 새로고침하면 사라진다(저장 전 경고 표시).
 */
export interface LocalDraftEdits {
  draftId: string;
  /** 수정을 시작한 서버 버전 (저장 시 baseVersion) */
  baseVersion: number;
  /** 수정을 시작할 때의 서버 내용 — 바뀐 것이 있는지(dirty) 판단 기준 */
  baseContent: DraftContent;
  baseReview: Record<DraftSection, boolean>;
  content: DraftContent;
  review: Record<DraftSection, boolean>;
}

const edits = new Map<string, LocalDraftEdits>();
const listeners = new Set<() => void>();

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function useLocalDraftEdits(projectId: string): LocalDraftEdits | undefined {
  return useSyncExternalStore(
    subscribe,
    () => edits.get(projectId),
    () => undefined,
  );
}

export function setLocalDraftEdits(projectId: string, value: LocalDraftEdits | undefined): void {
  if (value) edits.set(projectId, value);
  else edits.delete(projectId);
  for (const l of listeners) l();
}

// ───────────────────────── 펼친 섹션 (탭을 오가도 유지) ─────────────────────────

/**
 * 정리 섹션은 기본으로 접혀 있다. 담당자가 펼친 섹션은 근거 칩으로 전사문에 다녀와도 그대로 펼쳐져 있도록
 * 수정 내용과 같은 모듈 저장소에 둔다(새로고침하면 다시 접힌다).
 */
const NO_SECTIONS: ReadonlySet<DraftSection> = new Set();
const opened = new Map<string, ReadonlySet<DraftSection>>();

export function useOpenSections(projectId: string): ReadonlySet<DraftSection> {
  return useSyncExternalStore(
    subscribe,
    () => opened.get(projectId) ?? NO_SECTIONS,
    () => NO_SECTIONS,
  );
}

export function setSectionOpen(projectId: string, section: DraftSection, open: boolean): void {
  const next = new Set(opened.get(projectId) ?? NO_SECTIONS);
  if (open) next.add(section);
  else next.delete(section);
  opened.set(projectId, next);
  for (const l of listeners) l();
}
