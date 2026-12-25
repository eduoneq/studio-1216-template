"use client";

import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { api } from "./api";
import type { DashboardDTO, EventDTO, JobDTO, MediaDTO, ProjectDTO, SystemStatusDTO, TranscriptDTO } from "@/lib/types";

/** TanStack Query 키 — 기능 모듈도 이 키를 사용해 캐시를 무효화한다 */
export const qk = {
  system: ["system"] as const,
  dashboard: ["dashboard"] as const,
  projects: (q?: string) => ["projects", q ?? ""] as const,
  projectsAll: ["projects"] as const,
  project: (id: string) => ["project", id] as const,
  media: (projectId: string) => ["project", projectId, "media"] as const,
  mediaItem: (mediaId: string) => ["media", mediaId] as const,
  transcript: (mediaId: string) => ["media", mediaId, "transcript"] as const,
  revisions: (mediaId: string) => ["media", mediaId, "revisions"] as const,
  jobs: (projectId: string) => ["project", projectId, "jobs"] as const,
  events: (projectId: string) => ["project", projectId, "events"] as const,
  drafts: (projectId: string) => ["project", projectId, "drafts"] as const,
  qa: (projectId: string) => ["project", projectId, "qa"] as const,
  exports: (projectId: string) => ["project", projectId, "exports"] as const,
  visuals: (projectId: string) => ["project", projectId, "visuals"] as const,
};

export function useSystemStatus() {
  return useQuery({
    queryKey: qk.system,
    queryFn: () => api<{ status: SystemStatusDTO }>("/api/system/status").then((r) => r.status),
    staleTime: 30_000,
  });
}

export function useDashboard() {
  return useQuery({
    queryKey: qk.dashboard,
    queryFn: () => api<DashboardDTO>("/api/dashboard"),
    refetchInterval: (q) => ((q.state.data?.totals.activeJobs ?? 0) > 0 ? 2500 : 15_000),
  });
}

export function useProjects(q?: string) {
  return useQuery({
    queryKey: qk.projects(q),
    queryFn: () => api<{ projects: ProjectDTO[] }>(`/api/projects${q ? `?q=${encodeURIComponent(q)}` : ""}`).then((r) => r.projects),
  });
}

export function useProject(id: string) {
  return useQuery({
    queryKey: qk.project(id),
    queryFn: () => api<{ project: ProjectDTO }>(`/api/projects/${id}`).then((r) => r.project),
    refetchInterval: (q) => {
      const stats = q.state.data?.stats;
      return stats && stats.processingCount + stats.transcribingCount > 0 ? 3000 : false;
    },
  });
}

/** 진행 중(업로드·처리·전사) 항목이 있으면 1.5초마다 새로고침 */
export function isMediaActive(m: MediaDTO): boolean {
  return (
    m.status === "pending" ||
    m.status === "uploading" ||
    m.status === "processing" ||
    m.transcription.status === "queued" ||
    m.transcription.status === "processing"
  );
}

export function useMediaList(projectId: string) {
  return useQuery({
    queryKey: qk.media(projectId),
    queryFn: () => api<{ media: MediaDTO[] }>(`/api/projects/${projectId}/media`).then((r) => r.media),
    refetchInterval: (q) => (q.state.data?.some(isMediaActive) ? 1500 : false),
  });
}

export function useTranscript(mediaId: string | null | undefined) {
  return useQuery({
    queryKey: qk.transcript(mediaId ?? "none"),
    queryFn: () => api<{ transcript: TranscriptDTO | null }>(`/api/media/${mediaId}/transcript`).then((r) => r.transcript),
    enabled: Boolean(mediaId),
  });
}

export function useProjectJobs(projectId: string, activeOnly = false) {
  return useQuery({
    queryKey: [...qk.jobs(projectId), activeOnly],
    queryFn: () => api<{ jobs: JobDTO[] }>(`/api/projects/${projectId}/jobs${activeOnly ? "?active=1" : ""}`).then((r) => r.jobs),
    refetchInterval: (q) => (q.state.data?.some((j) => j.status === "queued" || j.status === "processing") ? 2000 : 10_000),
  });
}

export function useProjectEvents(projectId: string) {
  return useQuery({
    queryKey: qk.events(projectId),
    queryFn: () => api<{ events: EventDTO[] }>(`/api/projects/${projectId}/events`).then((r) => r.events),
    refetchInterval: 10_000,
  });
}

export function useCancelJob() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (jobId: string) => api<{ job: JobDTO }>(`/api/jobs/${jobId}/cancel`, { method: "POST" }).then((r) => r.job),
    onSuccess: (job) => invalidateProject(qc, job.projectId),
  });
}

/** 프로젝트 관련 캐시 전체 무효화 (작업 완료·삭제 후) */
export function invalidateProject(qc: QueryClient, projectId: string | null | undefined): void {
  if (!projectId) return;
  void qc.invalidateQueries({ queryKey: ["project", projectId] });
  void qc.invalidateQueries({ queryKey: qk.projectsAll });
  void qc.invalidateQueries({ queryKey: qk.dashboard });
}
