"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/client/api";
import { qk } from "@/lib/client/queries";
import type { QaPresetDTO } from "@/lib/ai/presets";
import type { QaDTO } from "@/lib/types";
import { refreshProjectMeta } from "@/components/drafts/use-drafts";

export interface QaProviderInfo {
  id: string;
  label: string;
  model: string | null;
  isDemo: boolean;
  configured: boolean;
  notConfiguredReason: string | null;
}

export interface QaPresetsResponse {
  presets: QaPresetDTO[];
  freeformEnabled: boolean;
  provider: QaProviderInfo;
}

export interface AskBody {
  question?: string;
  presetKey?: string;
  mediaIds?: string[];
  force?: boolean;
  retryOf?: string;
}

export function isQaActive(e: Pick<QaDTO, "status">): boolean {
  return e.status === "queued" || e.status === "processing";
}

export function useQaPresets() {
  return useQuery({
    queryKey: ["qa-presets"],
    queryFn: () => api<QaPresetsResponse>("/api/qa/presets"),
    staleTime: 60_000,
  });
}

export function useQaEntries(projectId: string) {
  const qc = useQueryClient();
  return useQuery({
    queryKey: qk.qa(projectId),
    queryFn: async () => {
      const prev = qc.getQueryData<QaDTO[]>(qk.qa(projectId));
      const entries = await api<{ entries: QaDTO[] }>(`/api/projects/${projectId}/qa`).then((r) => r.entries);
      const wasActive = new Set((prev ?? []).filter(isQaActive).map((e) => e.id));
      if (entries.some((e) => wasActive.has(e.id) && !isQaActive(e))) refreshProjectMeta(qc, projectId);
      return entries;
    },
    refetchInterval: (q) => (q.state.data?.some(isQaActive) ? 1500 : false),
  });
}

export function useAskQuestion(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: AskBody) => api<{ entry: QaDTO; reused: boolean }>(`/api/projects/${projectId}/qa`, { method: "POST", json: body }),
    onSuccess: (res, body) => {
      qc.setQueryData<QaDTO[]>(qk.qa(projectId), (old) => {
        if (res.reused) return old;
        return [res.entry, ...(old ?? []).filter((e) => e.id !== res.entry.id && e.id !== body.retryOf)];
      });
      if (!res.reused) refreshProjectMeta(qc, projectId);
    },
  });
}

export function useDeleteQa(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<{ ok: true }>(`/api/qa/${id}`, { method: "DELETE" }),
    onSuccess: (_res, id) => {
      qc.setQueryData<QaDTO[]>(qk.qa(projectId), (old) => (old ?? []).filter((e) => e.id !== id));
      refreshProjectMeta(qc, projectId);
    },
  });
}
