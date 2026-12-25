"use client";

import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api, errorMessage } from "@/lib/client/api";
import type { PreSheetDTO } from "@/lib/types";

export const preSheetKey = (projectId: string) => ["pre-interview", projectId] as const;

/** 출연자가 답하는 동안·노트를 만드는 동안만 주기적으로 다시 읽는다(답이 오면 화면이 저절로 바뀐다) */
function pollInterval(data: PreSheetDTO | undefined): number | false {
  if (!data) return false;
  if (data.note.status === "generating") return 2000;
  if (data.invite && data.run?.status !== "completed") return 5000;
  return false;
}

export function usePreSheet(projectId: string) {
  return useQuery({
    queryKey: preSheetKey(projectId),
    queryFn: () => api<PreSheetDTO>(`/api/projects/${projectId}/pre-interview`),
    refetchInterval: (q) => pollInterval(q.state.data),
  });
}

/** 묶음(PreSheetDTO)을 돌려주는 요청 — 받은 묶음으로 화면을 바로 바꾼다. 실패는 알림으로 보이고 null */
export function useSheetAction(projectId: string) {
  const qc = useQueryClient();
  return React.useCallback(
    async (path: string, init: { method: string; json?: unknown }): Promise<PreSheetDTO | null> => {
      try {
        const res = await api<PreSheetDTO>(`/api/projects/${projectId}/pre-interview${path}`, init);
        qc.setQueryData(preSheetKey(projectId), res);
        return res;
      } catch (err) {
        toast.error(errorMessage(err));
        return null;
      }
    },
    [projectId, qc],
  );
}

/** 묶음이 아닌 것을 돌려주는 요청(노트 등) — 끝나면 묶음을 다시 읽는다 */
export function usePreRequest(projectId: string) {
  const qc = useQueryClient();
  return React.useCallback(
    async <T>(path: string, init: { method: string; json?: unknown }): Promise<T | null> => {
      try {
        return await api<T>(`/api/projects/${projectId}/pre-interview${path}`, init);
      } catch (err) {
        toast.error(errorMessage(err));
        return null;
      } finally {
        void qc.invalidateQueries({ queryKey: preSheetKey(projectId) });
      }
    },
    [projectId, qc],
  );
}

export async function copyText(text: string, done: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(done);
    return true;
  } catch {
    toast.error("복사하지 못했어요. 글을 길게 눌러 직접 복사해 주세요.");
    return false;
  }
}
