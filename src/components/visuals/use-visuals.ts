"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api, ApiError, errorMessage } from "@/lib/client/api";
import { invalidateProject, qk } from "@/lib/client/queries";
import * as React from "react";
import type { CreateVisualBody, EstimateVisualBody, VisualEstimateResponse, VisualModelsResponse, VisualSourcesResponse, VisualSuggestResponse } from "@/lib/higgsfield/api-types";
import type { ErrorInfo, ProjectDTO, VisualDTO, VisualKind } from "@/lib/types";

/** Higgsfield 비주얼 화면의 서버 상태 (TanStack Query) */

export const visualKeys = {
  models: ["visuals", "models"] as const,
  suggest: (projectId: string, kind: VisualKind, quoteId: string | null) => [...qk.visuals(projectId), "suggest", kind, quoteId ?? ""] as const,
  suggestWith: (projectId: string, kind: VisualKind, opts: SuggestParams) => [...qk.visuals(projectId), "suggest-with", kind, JSON.stringify(opts)] as const,
  sources: (projectId: string) => [...qk.visuals(projectId), "sources"] as const,
};

/** 추천 프롬프트 질의 (출처·직접 적은 문구·채널) — 값이 없는 칸은 보내지 않는다 */
export type SuggestParams = Partial<Record<"quoteId" | "sourceKind" | "sourceId" | "title" | "reason" | "subtitle" | "channel" | "aspectRatio" | "sourceVisualId", string | null>>;

/** 입력이 멈춘 뒤에만 바뀌는 값 (추천 프롬프트를 글자마다 다시 부르지 않게) */
export function useDebounced<T>(value: T, ms = 400): T {
  const [v, setV] = React.useState(value);
  React.useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function isVisualActive(v: VisualDTO): boolean {
  return v.status === "queued" || v.status === "processing";
}

export function toErrorInfo(err: unknown): ErrorInfo {
  if (err instanceof ApiError) return { code: err.code, message: err.message, detail: err.detail };
  return { code: "UNKNOWN", message: errorMessage(err) };
}

export function useVisualModels() {
  return useQuery({
    queryKey: visualKeys.models,
    queryFn: () => api<VisualModelsResponse>("/api/visuals/models"),
    staleTime: 60_000,
  });
}

/** 목록 — 진행 중인 생성이 있으면 2초마다 새로고침 */
export function useVisuals(projectId: string) {
  return useQuery({
    queryKey: qk.visuals(projectId),
    queryFn: () => api<{ visuals: VisualDTO[] }>(`/api/projects/${projectId}/visuals`).then((r) => r.visuals),
    refetchInterval: (q) => (q.state.data?.some(isVisualActive) ? 2000 : false),
  });
}

/** 추천 프롬프트 — 사용자가 고쳐 쓰는 중에 바뀌지 않도록 자동 새로고침하지 않는다 */
export function useVisualSuggestion(projectId: string, kind: VisualKind, quoteId: string | null = null, enabled = true) {
  return useQuery({
    queryKey: visualKeys.suggest(projectId, kind, quoteId),
    queryFn: () => {
      const sp = new URLSearchParams({ kind });
      if (quoteId) sp.set("quoteId", quoteId);
      return api<VisualSuggestResponse>(`/api/projects/${projectId}/visuals/suggest?${sp.toString()}`);
    },
    enabled,
    staleTime: Number.POSITIVE_INFINITY,
    refetchOnWindowFocus: false,
  });
}

/** 출처·직접 적은 문구로 만든 추천 프롬프트 (숏폼 표지·기사 대표 이미지·세로 카드·모션) */
export function useVisualSuggestionWith(projectId: string, kind: VisualKind, opts: SuggestParams, enabled = true) {
  const clean: SuggestParams = {};
  for (const [k, v] of Object.entries(opts)) if (v) clean[k as keyof SuggestParams] = v;
  return useQuery({
    queryKey: visualKeys.suggestWith(projectId, kind, clean),
    queryFn: () => {
      const sp = new URLSearchParams({ kind });
      for (const [k, v] of Object.entries(clean)) if (v) sp.set(k, v);
      return api<VisualSuggestResponse>(`/api/projects/${projectId}/visuals/suggest?${sp.toString()}`);
    },
    enabled,
    staleTime: Number.POSITIVE_INFINITY,
    refetchOnWindowFocus: false,
    placeholderData: (prev) => prev,
  });
}

/** 비주얼 출처(핵심 발언·사전 인터뷰·숏폼 후보·기사) + 영상 녹음 + 채널 */
export function useVisualSources(projectId: string) {
  return useQuery({
    queryKey: visualKeys.sources(projectId),
    queryFn: () => api<VisualSourcesResponse>(`/api/projects/${projectId}/visuals/sources`),
    staleTime: 30_000,
  });
}

export function useCreateVisual(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateVisualBody) => api<{ visual: VisualDTO }>(`/api/projects/${projectId}/visuals`, { method: "POST", json: body }).then((r) => r.visual),
    onSuccess: (visual) => {
      // 목록에 바로 보이게 한 뒤 다시 읽는다
      qc.setQueryData<VisualDTO[]>(qk.visuals(projectId), (cur) => (cur ? [visual, ...cur.filter((v) => v.id !== visual.id)] : [visual]));
      void qc.invalidateQueries({ queryKey: qk.visuals(projectId), exact: true });
      void qc.invalidateQueries({ queryKey: qk.events(projectId) });
      toast.success("만들기 시작했어요. 아래 생성 기록에서 진행 상황을 볼 수 있어요.");
    },
  });
}

export function useEstimateVisual() {
  return useMutation({
    mutationFn: (body: EstimateVisualBody) => api<VisualEstimateResponse>("/api/visuals/estimate", { method: "POST", json: body }),
  });
}

export function useDeleteVisual(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (visualId: string) => api<{ ok: true; coverCleared: boolean }>(`/api/visuals/${visualId}`, { method: "DELETE" }),
    onSuccess: (r) => {
      toast.success(r.coverCleared ? "삭제했어요. 인터뷰 커버는 기본 이미지로 돌아가요." : "삭제했어요.");
      invalidateProject(qc, projectId);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
}

/** 인터뷰 커버 지정 — 생성 이미지(coverVisualId) 또는 브랜드 사진(coverPreset) */
export function useSetProjectCover(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { coverVisualId: string } | { coverPreset: string }) => api<{ project: ProjectDTO }>(`/api/projects/${projectId}`, { method: "PATCH", json: body }).then((r) => r.project),
    onSuccess: (project) => {
      qc.setQueryData(qk.project(projectId), project);
      invalidateProject(qc, projectId);
      toast.success("인터뷰 커버를 바꿨어요.");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
}
