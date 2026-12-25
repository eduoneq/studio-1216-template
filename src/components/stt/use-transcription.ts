"use client";

import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api, errorMessage } from "@/lib/client/api";
import { invalidateProject, qk } from "@/lib/client/queries";
import { DEFAULT_BROWSER_MODEL } from "@/lib/stt/options";
import type { JobDTO, MediaDTO, SttProviderId } from "@/lib/types";
import { activeBrowserRun, cancelBrowserRun, startBrowserRun } from "./browser-runner";
import { saveChoice, type SttChoice } from "./prefs";

/** 받아쓰기 관련 캐시 무효화 (녹음 목록·인터뷰 통계·전사문·버전 기록) */
export function invalidateTranscription(qc: QueryClient, projectId: string, mediaId?: string): void {
  void qc.invalidateQueries({ queryKey: qk.media(projectId) });
  if (mediaId) {
    void qc.invalidateQueries({ queryKey: qk.mediaItem(mediaId) });
    void qc.invalidateQueries({ queryKey: qk.revisions(mediaId) });
  }
  invalidateProject(qc, projectId);
}

export interface StartInput {
  media: MediaDTO;
  provider: SttProviderId;
  language: string;
  model?: string | null;
  /** 브라우저 받아쓰기가 끝난 뒤(성공·실패·취소) 부르는 쪽이 따로 할 일 */
  onBrowserSettled?: (outcome: "done" | "failed" | "canceled") => void;
  /** 자동 받아쓰기에서 시작 — 자리가 이미 찼다는 알림은 띄우지 않는다(대기열이 다시 시도) */
  auto?: boolean;
}

/**
 * 브라우저 받아쓰기 자리 — 작업을 만들기(POST) 전에 잡는다. 자동 받아쓰기와 '받아쓰기 시작'이 거의 동시에
 * 눌려도 작업이 두 개 생겨 진 쪽이 '실패'로 남지 않고, 늦은 쪽은 작업을 만들기 전에 멈춘다.
 */
let browserSlotTaken = false;

export class BrowserBusyError extends Error {
  constructor() {
    super("브라우저 받아쓰기는 한 번에 하나만 할 수 있어요. 지금 받아쓰는 녹음이 끝난 뒤 시작해 주세요.");
    this.name = "BrowserBusyError";
  }
}

export function browserSlotBusy(): boolean {
  return browserSlotTaken || Boolean(activeBrowserRun());
}

async function postStart(input: StartInput): Promise<JobDTO> {
  const body: Record<string, unknown> = { provider: input.provider, language: input.language };
  if (input.provider === "browser") body.model = input.model || DEFAULT_BROWSER_MODEL;
  const r = await api<{ job: JobDTO; media: MediaDTO }>(`/api/media/${input.media.id}/transcribe`, { method: "POST", json: body });
  return r.job;
}

/** 받아쓰기 시작 (브라우저 제공자는 작업 생성 후 이 탭에서 바로 실행) */
export function useStartTranscription(projectId: string) {
  const qc = useQueryClient();

  /** 작업을 만들고, 브라우저 제공자면 이 탭에서 바로 실행한다 */
  async function startOne(input: StartInput): Promise<JobDTO> {
    const job = await postStart(input);
    const choice: SttChoice = { provider: input.provider, language: input.language, model: input.provider === "browser" ? (input.model ?? DEFAULT_BROWSER_MODEL) : null };
    // 자동 시작(올린 뒤·화상 답변)은 담당자가 고른 설정을 덮어쓰지 않는다
    if (!input.auto) {
      saveChoice(input.media.id, choice);
      saveChoice(`project:${projectId}`, choice);
    }
    if (input.provider === "browser") {
      try {
        startBrowserRun({
          job,
          mediaId: input.media.id,
          projectId,
          model: choice.model ?? DEFAULT_BROWSER_MODEL,
          language: input.language === "auto" ? null : input.language,
          onSettled: (outcome) => {
            invalidateTranscription(qc, projectId, input.media.id);
            void qc.invalidateQueries({ queryKey: qk.transcript(input.media.id) });
            if (outcome === "done") toast.success("받아쓰기 완료", { description: `${input.media.originalName} · 전사문을 확인해 주세요` });
            else if (outcome === "failed") toast.error("받아쓰지 못했어요", { description: input.media.originalName });
            input.onBrowserSettled?.(outcome);
          },
        });
      } catch (err) {
        // 실행하지 못했으면 만들어 둔 작업에 사유를 남긴다
        await api(`/api/jobs/${job.id}/client`, { method: "PATCH", json: { status: "failed", message: errorMessage(err) } }).catch(() => undefined);
        throw err;
      }
    }
    return job;
  }

  return useMutation({
    mutationFn: async (input: StartInput) => {
      const browser = input.provider === "browser";
      if (browser) {
        if (browserSlotBusy()) throw new BrowserBusyError();
        browserSlotTaken = true;
      }
      try {
        return await startOne(input);
      } finally {
        if (browser) browserSlotTaken = false;
      }
    },
    onSuccess: (_job, input) => {
      invalidateTranscription(qc, projectId, input.media.id);
      if (input.provider !== "browser") toast.success("받아쓰기를 시작했어요", { description: input.media.originalName });
    },
    onError: (err, input) => {
      invalidateTranscription(qc, projectId, input.media.id);
      if (input.auto && err instanceof BrowserBusyError) return;
      toast.error(errorMessage(err));
    },
  });
}

/** 받아쓰기 취소 (브라우저 실행 중이면 작업자도 멈춘다) */
export function useCancelTranscription(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ media, job, local }: { media: MediaDTO; job: JobDTO; local: boolean }) => {
      if (local) await cancelBrowserRun(media.id);
      else await api(`/api/jobs/${job.id}/cancel`, { method: "POST" });
    },
    onSuccess: (_r, { media }) => {
      invalidateTranscription(qc, projectId, media.id);
      toast.message("받아쓰기를 취소했어요", { description: media.originalName });
    },
    onError: (err, { media }) => {
      invalidateTranscription(qc, projectId, media.id);
      toast.error(errorMessage(err));
    },
  });
}

/** 여러 녹음의 서버 받아쓰기 일괄 시작 (순차 요청) */
export async function startMany(items: StartInput[]): Promise<{ ok: number; failed: Array<{ name: string; message: string }> }> {
  let ok = 0;
  const failed: Array<{ name: string; message: string }> = [];
  for (const it of items) {
    try {
      await postStart(it);
      saveChoice(it.media.id, { provider: it.provider, language: it.language, model: null });
      ok += 1;
    } catch (err) {
      failed.push({ name: it.media.originalName, message: errorMessage(err) });
    }
  }
  return { ok, failed };
}
