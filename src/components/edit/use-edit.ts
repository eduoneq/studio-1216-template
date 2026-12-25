"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "@/lib/client/api";
import { invalidateProject, qk } from "@/lib/client/queries";
import { EDIT_AI_KINDS, EDIT_AI_LABEL, type ApprovalKey, type EditAiKind, type EditResponse, type EditScripts } from "@/lib/media/edit/model";
import type { JobDTO } from "@/lib/types";
import { reviewKey } from "@/components/review/use-review";
import { isJobActive } from "@/components/silence/use-silence";

export const editKey = (projectId: string, mediaId: string) => [...qk.media(projectId), mediaId, "edit"] as const;

/** 촬영본 편집 상태 — AI 작업이 도는 동안 1.5초마다 새로고침 */
export function useEditState(projectId: string, mediaId: string) {
  return useQuery({
    queryKey: editKey(projectId, mediaId),
    queryFn: () => api<EditResponse>(`/api/media/${mediaId}/edit`),
    refetchInterval: (q) => (EDIT_AI_KINDS.some((k) => isJobActive(q.state.data?.jobs[k])) ? 1500 : false),
  });
}

function useEditMutation<TVars>(projectId: string, mediaId: string, fn: (vars: TVars) => Promise<EditResponse>, opts: { scope?: string } = {}) {
  const qc = useQueryClient();
  const mutationKey = ["edit", mediaId, opts.scope ?? "once"];
  return useMutation({
    mutationKey,
    mutationFn: fn,
    // 줄 표시처럼 빠르게 이어지는 변경은 차례대로 보낸다(앞 변경이 끝난 뒤 다음)
    ...(opts.scope ? { scope: { id: `${mediaId}:${opts.scope}` } } : {}),
    onSuccess: (state) => {
      // 같은 탭 맨 위 검수·내보내기 목록의 승인 상태도 새로 읽는다
      void qc.invalidateQueries({ queryKey: reviewKey(projectId) });
      // 뒤에 기다리는 변경이 있으면 화면(낙관적 표시)을 그대로 두고 마지막 응답만 반영한다
      if (opts.scope && qc.isMutating({ mutationKey }) > 1) return;
      qc.setQueryData(editKey(projectId, mediaId), state);
    },
    onError: () => void qc.invalidateQueries({ queryKey: editKey(projectId, mediaId) }),
  });
}

export function useToggleLines(projectId: string, mediaId: string) {
  const qc = useQueryClient();
  const m = useEditMutation(projectId, mediaId, (changes: Array<{ id: string; cut: boolean }>) => api<EditResponse>(`/api/media/${mediaId}/edit/lines`, { method: "PATCH", json: { changes } }), {
    scope: "lines",
  });
  /** 화면을 먼저 바꾸고(낙관적) 서버에 보낸다 — 실패하면 다시 읽는다 */
  const toggle = React.useCallback(
    (id: string, cut: boolean) => {
      qc.setQueryData<EditResponse>(editKey(projectId, mediaId), (prev) =>
        prev ? { ...prev, edit: { ...prev.edit, lines: prev.edit.lines.map((l) => (l.id === id ? { ...l, cut, by: "user", reason: cut && l.cut ? l.reason : null } : l)), approvals: { ...prev.edit.approvals, cut: null } } } : prev,
      );
      m.mutate([{ id, cut }]);
    },
    [m, mediaId, projectId, qc],
  );
  return { toggle, error: m.error, isPending: m.isPending };
}

export function useClearMarks(projectId: string, mediaId: string) {
  return useEditMutation(projectId, mediaId, () => api<EditResponse>(`/api/media/${mediaId}/edit/lines`, { method: "PATCH", json: { clearAll: true } }), { scope: "lines" });
}

export function useImportEdit(projectId: string, mediaId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { from: "transcript" | "text"; text?: string; fileName?: string | null }) =>
      api<{ state: EditResponse; message: string }>(`/api/media/${mediaId}/edit/import`, { method: "POST", json: body }),
    onSuccess: (res) => {
      qc.setQueryData(editKey(projectId, mediaId), res.state);
      void qc.invalidateQueries({ queryKey: reviewKey(projectId) });
      toast.success(res.message);
    },
  });
}

export function useApprove(projectId: string, mediaId: string) {
  return useEditMutation(projectId, mediaId, (body: { key: ApprovalKey; approved: boolean; version: number }) => api<EditResponse>(`/api/media/${mediaId}/edit/approve`, { method: "POST", json: body }));
}

export function useSaveScripts(projectId: string, mediaId: string) {
  return useEditMutation(projectId, mediaId, (body: { baseVersion: number; scripts: Partial<EditScripts> }) => api<EditResponse>(`/api/media/${mediaId}/edit/scripts`, { method: "PATCH", json: body }), {
    scope: "scripts",
  });
}

export function useStartEditAi(projectId: string, mediaId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (kind: EditAiKind) => api<{ job: JobDTO; state: EditResponse }>(`/api/media/${mediaId}/edit/ai`, { method: "POST", json: { kind } }),
    onSuccess: (res) => qc.setQueryData(editKey(projectId, mediaId), res.state),
  });
}

export function useCreateClip(projectId: string, mediaId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { highlightId: string; output: "audio" | "video" }) => api<{ job: JobDTO }>(`/api/media/${mediaId}/edit/clip`, { method: "POST", json: body }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: [...qk.media(projectId), mediaId, "cut"] });
      invalidateProject(qc, projectId);
    },
  });
}

/** AI 작업이 이 화면에서 끝나는 순간을 한 번만 알린다 */
export function useEditJobWatcher(projectId: string, mediaId: string, jobs: EditResponse["jobs"] | undefined) {
  const qc = useQueryClient();
  const seen = React.useRef<Map<string, JobDTO["status"]>>(new Map());
  React.useEffect(() => {
    if (!jobs) return;
    for (const kind of EDIT_AI_KINDS) {
      const job = jobs[kind];
      if (!job) continue;
      const prev = seen.current.get(job.id);
      seen.current.set(job.id, job.status);
      if (prev === undefined || prev === job.status) continue;
      if (!isJobActive(job) && (prev === "queued" || prev === "processing")) {
        void qc.invalidateQueries({ queryKey: editKey(projectId, mediaId) });
        void qc.invalidateQueries({ queryKey: reviewKey(projectId) });
        if (job.status === "completed") toast.success(`${EDIT_AI_LABEL[kind].done}.`);
      }
    }
  }, [jobs, mediaId, projectId, qc]);
}
