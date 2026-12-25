"use client";

import { useQuery, type QueryClient } from "@tanstack/react-query";
import { api, ApiError } from "@/lib/client/api";
import type { Baselines } from "@/lib/guests/metrics";
import type { ChannelDTO, ConfirmedGuestDTO, GuestDTO, GuestSummaryDTO, MetricKind } from "@/lib/types";

/** 출연 신청·출연자 정보·채널·성과 기록 캐시 키. 신청 목록 키(["pre-interview"])로 시작하는 것은 함께 무효화된다 */
export const guestKeys = {
  channels: ["channels"] as const,
  confirmed: ["pre-interview", "confirmed"] as const,
  summary: ["guest-summary"] as const,
  baselines: ["metric-baselines"] as const,
  guest: (projectId: string) => ["project", projectId, "guest"] as const,
  metrics: (projectId: string) => ["project", projectId, "metrics"] as const,
  /** 마지막으로 보낸 출연 확정 안내 메일 — ["project", id] 무효화에 함께 걸린다 */
  confirmMail: (projectId: string) => ["project", projectId, "guest-confirm-mail"] as const,
};

export interface ConfirmMailRecord {
  sentAt: number;
  to: string;
}

export function useConfirmMailRecord(projectId: string) {
  return useQuery({
    queryKey: guestKeys.confirmMail(projectId),
    queryFn: () => api<{ last: ConfirmMailRecord | null }>(`/api/projects/${projectId}/guest/confirm-mail`).then((r) => r.last),
  });
}

export type ProjectMetrics = Record<MetricKind, { minutes: number; updatedAt: number } | null>;

export function useChannels() {
  return useQuery({
    queryKey: guestKeys.channels,
    queryFn: () => api<{ channels: ChannelDTO[] }>("/api/channels").then((r) => r.channels),
    staleTime: 30_000,
  });
}

export function useConfirmedGuests() {
  return useQuery({
    queryKey: guestKeys.confirmed,
    queryFn: () => api<{ guests: ConfirmedGuestDTO[] }>("/api/pre/confirmed").then((r) => r.guests),
  });
}

export function useGuest(projectId: string) {
  return useQuery({
    queryKey: guestKeys.guest(projectId),
    queryFn: () => api<{ guest: GuestDTO | null }>(`/api/projects/${projectId}/guest`).then((r) => r.guest),
  });
}

export function useProjectMetrics(projectId: string) {
  return useQuery({
    queryKey: guestKeys.metrics(projectId),
    queryFn: () => api<{ metrics: ProjectMetrics }>(`/api/projects/${projectId}/metrics`).then((r) => r.metrics),
  });
}

export function useGuestSummary() {
  return useQuery({
    queryKey: guestKeys.summary,
    queryFn: () => api<{ summary: GuestSummaryDTO }>("/api/pre/summary").then((r) => r.summary),
  });
}

export function useBaselines() {
  return useQuery({
    queryKey: guestKeys.baselines,
    queryFn: () => api<{ baselines: Baselines; defaults: Baselines }>("/api/pre/baselines"),
  });
}

/** 확정·추가·단계 변경 뒤 함께 다시 읽을 것 */
export function invalidateGuestLists(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: ["pre-interview"] });
  void qc.invalidateQueries({ queryKey: guestKeys.summary });
  void qc.invalidateQueries({ queryKey: ["projects"] });
  void qc.invalidateQueries({ queryKey: ["dashboard"] });
}

/** 서버 검증 오류의 칸 이름(issues[0].path[0]) */
export function errorFieldOf(err: unknown): string | null {
  if (!(err instanceof ApiError)) return null;
  const issues = err.issues as Array<{ path?: unknown[] }> | undefined;
  const f = issues?.[0]?.path?.[0];
  return typeof f === "string" ? f : null;
}
