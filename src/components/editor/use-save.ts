"use client";

import * as React from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api, ApiError, errorMessage } from "@/lib/client/api";
import { invalidateProject, qk } from "@/lib/client/queries";
import { findIssues, parseServerIssues, toSavePayload, type EditSegment } from "@/lib/transcripts/edit-ops";
import type { ErrorInfo, TranscriptDTO } from "@/lib/types";
import { draftFor, hasInputErrors, isDraftDirty, rebaseAfterSave } from "./draft-model";
import { draftStore } from "./draft-store";
import type { EditorController, RowField } from "./editor-controller";
import type { ConflictInfo } from "./editor-dialogs";

async function putTranscript(mediaId: string, baseVersion: number, segments: EditSegment[]): Promise<TranscriptDTO> {
  const r = await api<{ transcript: TranscriptDTO }>(`/api/media/${mediaId}/transcript`, { method: "PUT", json: { baseVersion, segments: toSavePayload(segments) } });
  return r.transcript;
}

async function fetchTranscript(mediaId: string): Promise<TranscriptDTO> {
  const r = await api<{ transcript: TranscriptDTO | null }>(`/api/media/${mediaId}/transcript`);
  if (!r.transcript) throw new ApiError(404, "NO_TRANSCRIPT", "아직 전사문이 없어요");
  return r.transcript;
}

/** 409 상세 "base=1 current=2" → 2 */
function latestFromDetail(detail: string | null | undefined): number | null {
  const m = /current=(\d+)/.exec(detail ?? "");
  return m ? Number(m[1]) : null;
}

function toErrorInfo(err: unknown): ErrorInfo {
  return err instanceof ApiError ? { code: err.code, message: err.message, detail: err.detail } : { code: "SAVE_FAILED", message: errorMessage(err) };
}

/**
 * 저장(PUT /api/media/:id/transcript) · 충돌(409) 처리 · 서버 검증 오류(400) 표시.
 * 저장에 성공하면 Query 캐시(qk.transcript)를 새 전사본으로 바꾸고, 초안을 새 기준 버전으로 옮긴다.
 */
export function useTranscriptSave({ controller, projectId, durationMs }: { controller: EditorController; projectId: string; durationMs: number | null }) {
  const qc = useQueryClient();
  const mediaId = controller.mediaId;
  const [conflict, setConflict] = React.useState<ConflictInfo | null>(null);
  const [resolving, setResolving] = React.useState<"load" | "overwrite" | null>(null);
  const [saveError, setSaveError] = React.useState<ErrorInfo | null>(null);
  const inFlight = React.useRef(false);

  const refreshRelated = () => {
    invalidateProject(qc, projectId);
    void qc.invalidateQueries({ queryKey: qk.revisions(mediaId) });
  };

  const applySaved = (saved: TranscriptDTO, sent: EditSegment[]) => {
    const cur = controller.resolve();
    qc.setQueryData(qk.transcript(mediaId), saved);
    draftStore.set(mediaId, cur ? rebaseAfterSave(cur, saved, sent) : draftFor(saved));
    setSaveError(null);
    refreshRelated();
  };

  /** 서버의 새 전사본을 그대로 받아들인다 (복원·최신 불러오기) — 저장하지 않은 초안은 버린다 */
  const adoptServer = (t: TranscriptDTO) => {
    qc.setQueryData(qk.transcript(mediaId), t);
    draftStore.set(mediaId, undefined);
    setSaveError(null);
    refreshRelated();
  };

  const handleFailure = (err: unknown, sent: EditSegment[]) => {
    if (err instanceof ApiError && err.code === "INVALID_SEGMENTS") {
      const issues: Record<string, string[]> = {};
      for (const [i, msgs] of parseServerIssues(err.detail, err.message)) {
        const s = sent[i];
        if (s) issues[s.key] = msgs;
      }
      controller.dispatch({ type: "serverIssues", issues });
    }
    const info = toErrorInfo(err);
    setSaveError(info);
    toast.error("저장하지 못했어요", { description: info.message });
  };

  const mutation = useMutation({
    mutationFn: (v: { baseVersion: number; sent: EditSegment[] }) => putTranscript(mediaId, v.baseVersion, v.sent),
    onSuccess: (saved, v) => {
      applySaved(saved, v.sent);
      toast.success(`저장했어요 · v${saved.version}`);
    },
    onError: (err, v) => {
      if (err instanceof ApiError && err.code === "VERSION_CONFLICT") {
        setConflict({ baseVersion: v.baseVersion, latestVersion: latestFromDetail(err.detail) });
        return;
      }
      handleFailure(err, v.sent);
    },
  });

  /** 저장 — 저장할 필요가 없거나 성공하면 true */
  const save = async (): Promise<boolean> => {
    if (inFlight.current || resolving) return false;
    const d = controller.resolve();
    if (!d) return false;
    if (hasInputErrors(d)) {
      const first = Object.keys(d.inputErrors)[0]!;
      const cut = first.lastIndexOf(":");
      toast.error("시간 형식이 맞지 않는 칸이 있어요. 고친 뒤 저장해 주세요");
      controller.focusRow(first.slice(0, cut), first.slice(cut + 1) as RowField);
      return false;
    }
    if (!isDraftDirty(d)) {
      toast.info("저장할 내용이 없어요");
      return true;
    }
    const report = findIssues(d.segments, { durationMs });
    if (report.errorCount) {
      toast.error(`저장하기 전에 고칠 곳이 ${report.errorCount}개 있어요`);
      const key = report.errorKeys[0];
      if (key) {
        const issue = report.byKey.get(key)?.find((i) => i.level === "error");
        controller.focusRow(key, issue?.field === "start" ? "startMs" : issue?.field === "end" ? "endMs" : "text");
      }
      return false;
    }
    inFlight.current = true;
    setSaveError(null);
    try {
      await mutation.mutateAsync({ baseVersion: d.baseVersion, sent: d.segments });
      return true;
    } catch {
      return false;
    } finally {
      inFlight.current = false;
    }
  };

  const loadLatest = async () => {
    setResolving("load");
    try {
      const latest = await fetchTranscript(mediaId);
      adoptServer(latest);
      setConflict(null);
      toast.success(`최신 내용을 불러왔어요 · v${latest.version}`);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setResolving(null);
    }
  };

  const overwrite = async () => {
    setResolving("overwrite");
    let sent: EditSegment[] = [];
    try {
      const latest = await fetchTranscript(mediaId);
      const d = controller.resolve();
      if (!d) return;
      sent = d.segments;
      const saved = await putTranscript(mediaId, latest.version, sent);
      applySaved(saved, sent);
      setConflict(null);
      toast.success(`내가 고친 내용으로 덮어썼어요 · v${saved.version}`);
    } catch (err) {
      if (err instanceof ApiError && err.code === "VERSION_CONFLICT") {
        setConflict((c) => (c ? { ...c, latestVersion: latestFromDetail(err.detail) } : c));
        toast.error("그 사이 또 저장된 내용이 있어요. 다시 골라 주세요");
      } else {
        setConflict(null);
        handleFailure(err, sent);
      }
    } finally {
      setResolving(null);
    }
  };

  return {
    save,
    saving: mutation.isPending || resolving !== null,
    saveError,
    clearSaveError: () => setSaveError(null),
    conflict,
    closeConflict: () => setConflict(null),
    resolving,
    loadLatest,
    overwrite,
    adoptServer,
  };
}
