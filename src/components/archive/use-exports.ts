"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api, errorMessage } from "@/lib/client/api";
import { invalidateProject, qk } from "@/lib/client/queries";
import type { CreateExportBody, ExportListResponse, ExportPreview } from "@/lib/exports/catalog";
import type { ExportDTO } from "@/lib/types";

/** 내보낸 파일 목록 + 내보낼 수 있는 데이터 (S12-F06) */
export function useExports(projectId: string) {
  return useQuery({
    queryKey: qk.exports(projectId),
    queryFn: () => api<ExportListResponse>(`/api/projects/${projectId}/exports`),
  });
}

/** 내보낸 파일 다시 열기 (텍스트 형식). 저장된 파일은 바뀌지 않으므로 한 번 받으면 다시 받지 않는다 */
export function useExportPreview(exp: ExportDTO | null) {
  return useQuery({
    queryKey: [...qk.exports(exp?.projectId ?? "none"), "preview", exp?.id ?? "none"],
    queryFn: () => api<ExportPreview>(`/api/exports/${exp!.id}/preview`),
    enabled: Boolean(exp?.previewable),
    staleTime: Infinity,
  });
}

export function useCreateExport(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateExportBody) => api<{ export: ExportDTO }>(`/api/projects/${projectId}/exports`, { method: "POST", json: body }).then((r) => r.export),
    onSuccess: () => invalidateProject(qc, projectId),
  });
}

/** 만들고 바로 내려받기 — 자주 쓰는 형식 버튼과 '다른 형식'이 같은 토스트를 쓴다 */
export function useRunExport(projectId: string) {
  const create = useCreateExport(projectId);
  const run = (body: CreateExportBody) =>
    create.mutate(body, {
      onSuccess: (exp) => {
        triggerDownload(exp.downloadUrl, exp.fileName);
        toast.success("파일을 내보냈어요.", { description: `${exp.fileName} 내려받기를 시작했어요.` });
      },
      onError: (err) => toast.error(errorMessage(err)),
    });
  return { create, run };
}

export function useDeleteExport(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (exportId: string) => api<{ ok: true }>(`/api/exports/${exportId}`, { method: "DELETE" }),
    onSuccess: () => invalidateProject(qc, projectId),
  });
}

/** 브라우저 내려받기 시작 (서버가 Content-Disposition: attachment 로 한글 파일명을 준다) */
export function triggerDownload(url: string, fileName: string): void {
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.rel = "noopener";
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
}
