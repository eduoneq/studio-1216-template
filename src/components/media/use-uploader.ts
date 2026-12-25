"use client";

import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api, ApiError, uploadFile } from "@/lib/client/api";
import { invalidateProject, qk } from "@/lib/client/queries";
import { queueBrowserAuto } from "@/components/stt/browser-auto";
import type { LiveMarker, MediaDTO, MediaSource, SttProviderId } from "@/lib/types";

export interface UploadProgress {
  mediaId: string;
  name: string;
  loaded: number;
  total: number;
  state: "queued" | "uploading" | "done" | "error";
  error?: string;
}

export interface UploadOptions {
  autoTranscribe: boolean;
  provider?: SttProviderId;
  language?: string;
  /** 올리기가 성공하면 삭제할 이전(실패) 항목 — "다시 올리기" */
  replaceMediaId?: string;
  /** live: 녹음 탭 '바로 녹음' — 질문 표시(markers)와 함께 올린다 */
  source?: MediaSource;
  markers?: LiveMarker[];
  /** 파일 하나의 올리기가 끝났을 때(성공·실패·취소) — 바로 녹음이 이 브라우저에 둔 사본을 지울지 정한다 */
  onSettled?: (result: { ok: boolean; mediaId: string | null }) => void;
}

const CONCURRENCY = 2;
/**
 * 대기 중인 업로드 슬롯의 생존 신호 간격. 서버는 바이트가 30분 넘게 오지 않은 슬롯을 실패로 처리하므로
 * 앞선 큰 파일을 기다리는 동안에도 실패로 바뀌지 않게 주기적으로 알린다 (correctness-4).
 */
const KEEPALIVE_MS = 5 * 60_000;

interface QueueTask {
  mediaId: string;
  run: () => Promise<void>;
}

interface QueueState {
  tasks: QueueTask[];
  running: number;
}

/** 동시 업로드 수를 제한하며 대기열 실행 (이벤트 처리 시점에만 호출) */
function pumpQueue(q: QueueState): void {
  while (q.running < CONCURRENCY && q.tasks.length) {
    const task = q.tasks.shift()!;
    q.running += 1;
    void task.run().finally(() => {
      q.running -= 1;
      pumpQueue(q);
    });
  }
}

/**
 * 녹음 올리기 큐 (S12-F01).
 * 1) POST /api/projects/:id/media — 서버가 형식·크기 검증, 실패해도 레코드(사유 포함)를 남김
 * 2) PUT uploadUrl — XHR 로 진행률 표시
 * 3) 브라우저 쪽 실패(취소·네트워크)는 /api/media/:id/abort 로 사유 기록
 */
export function useUploader(projectId: string) {
  const qc = useQueryClient();
  const [progress, setProgress] = React.useState<Record<string, UploadProgress>>({});
  const controllers = React.useRef(new Map<string, AbortController>());
  const queue = React.useRef<QueueState>({ tasks: [], running: 0 });
  /** 대기열에서 취소한 항목 — 시작하려는 순간에도 다시 확인한다 */
  const canceled = React.useRef(new Set<string>());
  /** 아직 시작하지 않은(대기 중) 슬롯 — 생존 신호 대상 */
  const waiting = React.useRef(new Set<string>());
  /** 대기열에서 빼낸(시작 전 취소) 항목에도 끝났음을 알리기 위한 onSettled */
  const settlers = React.useRef(new Map<string, NonNullable<UploadOptions["onSettled"]>>());

  const refresh = React.useCallback(() => {
    void qc.invalidateQueries({ queryKey: qk.media(projectId) });
    invalidateProject(qc, projectId);
  }, [qc, projectId]);

  // 업로드 중 페이지 이탈 경고
  const active = Object.values(progress).some((p) => p.state === "uploading" || p.state === "queued");
  React.useEffect(() => {
    if (!active) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [active]);

  // 대기 중인 슬롯이 있는 동안 생존 신호 (탭이 열려 있으면 서버가 '업로드가 시작되지 않음'으로 바꾸지 않는다)
  const hasWaiting = Object.values(progress).some((p) => p.state === "queued");
  React.useEffect(() => {
    if (!hasWaiting) return;
    const timer = window.setInterval(() => {
      for (const id of waiting.current) {
        void api(`/api/media/${id}`, { method: "PATCH", json: { keepAlive: true } }).catch(() => undefined);
      }
    }, KEEPALIVE_MS);
    return () => window.clearInterval(timer);
  }, [hasWaiting]);

  const upload = React.useCallback(
    async (files: File[], opts: UploadOptions) => {
      for (const file of files) {
        let created: { media: MediaDTO; uploadUrl: string | null; uploadMode?: "put" | "blob" | null; blobPath?: string | null };
        try {
          created = await api<{ media: MediaDTO; uploadUrl: string | null; uploadMode?: "put" | "blob" | null; blobPath?: string | null }>(`/api/projects/${projectId}/media`, {
            method: "POST",
            json: {
              name: file.name,
              size: file.size,
              type: file.type,
              ...(opts.source === "live" ? { source: "live", markers: opts.markers ?? [] } : {}),
            },
          });
        } catch (err) {
          toast.error(`${file.name}: ${(err as Error).message}`);
          opts.onSettled?.({ ok: false, mediaId: null });
          continue;
        }
        refresh();
        const useBlob = created.uploadMode === "blob" && Boolean(created.blobPath);
        if (created.media.status === "failed" || (!useBlob && !created.uploadUrl)) {
          toast.error(`${file.name}: ${created.media.error?.message ?? "올릴 수 없는 파일이에요."}`);
          opts.onSettled?.({ ok: false, mediaId: created.media.id });
          continue;
        }
        const mediaId = created.media.id;
        const uploadUrl = created.uploadUrl;
        setProgress((p) => ({ ...p, [mediaId]: { mediaId, name: file.name, loaded: 0, total: file.size, state: "queued" } }));
        waiting.current.add(mediaId);
        if (opts.onSettled) settlers.current.set(mediaId, opts.onSettled);
        queue.current.tasks.push({ mediaId, run: async () => {
          waiting.current.delete(mediaId);
          // 대기 중에 취소했다면 올리지 않는다 (서버도 취소된 슬롯의 PUT 을 409 로 거절한다)
          if (canceled.current.delete(mediaId)) {
            settlers.current.delete(mediaId);
            opts.onSettled?.({ ok: false, mediaId });
            return;
          }
          const controller = new AbortController();
          controllers.current.set(mediaId, controller);
          setProgress((p) => ({ ...p, [mediaId]: { ...p[mediaId]!, state: "uploading" } }));
          const qs = new URLSearchParams();
          if (opts.autoTranscribe && opts.provider && opts.provider !== "browser") {
            qs.set("autoTranscribe", "1");
            qs.set("provider", opts.provider);
            if (opts.language) qs.set("language", opts.language);
          }
          try {
            const onProgress = (loaded: number, total: number) => setProgress((p) => (p[mediaId] ? { ...p, [mediaId]: { ...p[mediaId]!, loaded, total } } : p));
            if (useBlob && created.blobPath) {
              const { upload } = await import("@vercel/blob/client");
              await upload(created.blobPath, file, {
                access: "private",
                handleUploadUrl: "/api/blob/upload",
                clientPayload: JSON.stringify({ mediaId }),
                multipart: file.size > 8 * 1024 * 1024,
                abortSignal: controller.signal,
                onUploadProgress: ({ loaded, total }) => onProgress(loaded, total),
              });
              await api(`/api/media/${mediaId}/complete${qs.size ? `?${qs}` : ""}`, { method: "POST", json: { size: file.size } });
            } else if (uploadUrl) {
              await uploadFile(`${uploadUrl}${qs.size ? `?${qs}` : ""}`, file, { signal: controller.signal, onProgress });
            } else {
              throw new ApiError(400, "NO_UPLOAD", "올릴 주소를 받지 못했어요.");
            }
            setProgress((p) => ({ ...p, [mediaId]: { ...p[mediaId]!, state: "done", loaded: file.size } }));
            // 서버 받아쓰기가 없으면 준비가 끝나는 대로 이 탭의 브라우저 Whisper 가 받아쓴다 (browser-auto.ts)
            if (opts.autoTranscribe && opts.provider === "browser") queueBrowserAuto(mediaId, { projectId, language: opts.language ?? "ko" });
            if (opts.replaceMediaId) {
              await api(`/api/media/${opts.replaceMediaId}`, { method: "DELETE" }).catch(() => undefined);
            }
            toast.success("녹음을 올렸어요", { description: file.name });
            opts.onSettled?.({ ok: true, mediaId });
          } catch (err) {
            const e = err as ApiError;
            const reason = e.code === "ABORTED" ? "canceled" : e.status === 0 ? "network" : null;
            if (reason) {
              await api(`/api/media/${mediaId}/abort`, { method: "POST", json: { reason } }).catch(() => undefined);
            }
            setProgress((p) => ({ ...p, [mediaId]: { ...p[mediaId]!, state: "error", error: e.message } }));
            if (e.code !== "ABORTED") toast.error(`${file.name}: ${e.message}`);
            opts.onSettled?.({ ok: false, mediaId });
          } finally {
            controllers.current.delete(mediaId);
            settlers.current.delete(mediaId);
            refresh();
            // 완료 표시는 잠시 후 정리
            setTimeout(() => setProgress((p) => {
              const next = { ...p };
              if (next[mediaId]?.state === "done" || next[mediaId]?.state === "error") delete next[mediaId];
              return next;
            }), 4000);
          }
        } });
        pumpQueue(queue.current);
      }
    },
    [projectId, refresh],
  );

  const cancel = React.useCallback((mediaId: string) => {
    const c = controllers.current.get(mediaId);
    if (c) c.abort();
    else {
      // 아직 대기열에 있는 항목: 대기열에서 빼고(시작 직전에도 건너뛰도록 표시) 서버에 취소 사유를 남긴다
      const before = queue.current.tasks.length;
      queue.current.tasks = queue.current.tasks.filter((t) => t.mediaId !== mediaId);
      if (queue.current.tasks.length === before) canceled.current.add(mediaId);
      else {
        // 대기열에서 바로 뺐다 — 작업이 돌지 않으므로 여기서 끝났음을 알린다
        settlers.current.get(mediaId)?.({ ok: false, mediaId });
        settlers.current.delete(mediaId);
      }
      waiting.current.delete(mediaId);
      void api(`/api/media/${mediaId}/abort`, { method: "POST", json: { reason: "canceled" } }).finally(refresh);
      setProgress((p) => {
        const next = { ...p };
        delete next[mediaId];
        return next;
      });
    }
  }, [refresh]);

  return { upload, cancel, progress };
}
