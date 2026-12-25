"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/client/api";
import { invalidateProject } from "@/lib/client/queries";
import type { ReviewCopyResponse, ReviewListResponse, ReviewSaveResponse, ReviewZipResponse } from "@/lib/review/catalog";

/** 프로젝트 키 아래에 둔다 — 정리 검토·내보내기 등 프로젝트가 바뀌면 같이 새로 읽는다 */
export const reviewKey = (projectId: string) => ["project", projectId, "review"] as const;

/** ⑥ 검수·내보내기 목록. 다른 탭에서 승인하고 돌아오면 바로 새 상태가 보이도록 늘 새로 읽는다 */
export function useReview(projectId: string) {
  return useQuery({
    queryKey: reviewKey(projectId),
    queryFn: () => api<ReviewListResponse>(`/api/projects/${projectId}/review`),
    staleTime: 0,
  });
}

export function useSaveReviewItem(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (itemId: string) => api<ReviewSaveResponse>(`/api/projects/${projectId}/review/export`, { method: "POST", json: { itemId, mode: "save" } }).then((r) => r.export),
    onSuccess: () => invalidateProject(qc, projectId),
  });
}

export function useCopyReviewItem(projectId: string) {
  return useMutation({
    mutationFn: (itemId: string) => api<ReviewCopyResponse>(`/api/projects/${projectId}/review/export`, { method: "POST", json: { itemId, mode: "copy" } }),
  });
}

export function useSaveReviewBundle(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api<ReviewZipResponse>(`/api/projects/${projectId}/review/zip`, { method: "POST" }),
    onSuccess: () => invalidateProject(qc, projectId),
  });
}
