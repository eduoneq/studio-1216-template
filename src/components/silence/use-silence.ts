"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "@/lib/client/api";
import { invalidateProject, qk } from "@/lib/client/queries";
import type { CutInfo, CutRequestBody, CutResponse, NoiseDb, SilenceAnalysis } from "@/lib/media/silence/options";
import type { JobDTO } from "@/lib/types";

const silenceKey = (mediaId: string, noiseDb: NoiseDb) => ["media", mediaId, "silence", noiseDb] as const;
const cutInfoKey = (projectId: string, mediaId: string) => [...qk.media(projectId), mediaId, "cut"] as const;

export const isJobActive = (job: JobDTO | null | undefined): boolean => job?.status === "queued" || job?.status === "processing";

/**
 * 무음 찾기 — 같은 녹음·민감도는 서버가 저장해 둔 결과를 다시 쓴다.
 * enabled: 사용자가 '무음 찾기'를 한 번 누른 뒤부터 (민감도를 바꾸면 그 민감도로 다시 찾는다)
 */
export function useSilenceAnalysis(mediaId: string | null, noiseDb: NoiseDb, enabled: boolean) {
  return useQuery({
    queryKey: silenceKey(mediaId ?? "none", noiseDb),
    queryFn: ({ signal }) => api<SilenceAnalysis>(`/api/media/${mediaId}/silence`, { method: "POST", json: { noiseDb }, signal }),
    enabled: Boolean(mediaId) && enabled,
    staleTime: Infinity,
    retry: false,
  });
}

/** 최근 무음 빼기 작업 + 서버 처리 한도. 작업이 도는 동안 1.5초마다 새로고침 */
export function useCutInfo(projectId: string, mediaId: string | null) {
  return useQuery({
    queryKey: cutInfoKey(projectId, mediaId ?? "none"),
    queryFn: () => api<CutInfo>(`/api/media/${mediaId}/cut`),
    enabled: Boolean(mediaId),
    refetchInterval: (q) => (isJobActive(q.state.data?.job) ? 1500 : false),
  });
}

export function useCreateCut(projectId: string, mediaId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CutRequestBody) => api<CutResponse>(`/api/media/${mediaId}/cut`, { method: "POST", json: body }),
    onSuccess: (res) => {
      if (mediaId) qc.setQueryData<CutInfo>(cutInfoKey(projectId, mediaId), (prev) => (prev ? { ...prev, job: res.job ?? prev.job } : prev));
      invalidateProject(qc, projectId);
    },
  });
}

/**
 * 작업이 이 화면에서 끝나는 순간을 한 번만 알린다 (완료 → 토스트 + 목록 새로고침).
 * 화면을 처음 열었을 때 이미 끝나 있던 작업은 알리지 않는다.
 */
export function useCutJobWatcher(projectId: string, job: JobDTO | null | undefined) {
  const qc = useQueryClient();
  const seen = React.useRef<Map<string, { status: JobDTO["status"]; stage: string | null }>>(new Map());
  React.useEffect(() => {
    if (!job) return;
    const prev = seen.current.get(job.id);
    // 끝나면 단계가 '완료'로 바뀌므로, 만드는 중일 때의 단계 문구(무음 뺀 · 컷 반영 · 숏폼)를 기억해 둔다
    seen.current.set(job.id, { status: job.status, stage: isJobActive(job) ? job.stage : (prev?.stage ?? null) });
    if (prev === undefined || prev.status === job.status) return;
    if (!isJobActive(job) && (prev.status === "queued" || prev.status === "processing")) {
      invalidateProject(qc, projectId);
      const stage = prev.stage ?? "";
      const title = stage.includes("숏폼") ? "숏폼 파일을 만들었어요." : stage.includes("컷 반영") ? "컷을 반영한 파일을 만들었어요." : "무음 뺀 파일을 만들었어요.";
      if (job.status === "completed") toast.success(title, { description: "아래 ‘내보낸 파일’에서 다시 열거나 내려받을 수 있어요." });
    }
  }, [job, projectId, qc]);
}
