"use client";

import * as React from "react";
import type { LiveMarker } from "@/lib/types";
import type { UploadPrefs } from "@/components/media/use-upload-prefs";
import type { UploadOptions } from "@/components/media/use-uploader";
import { takePending, useLiveSession } from "./live-session";
import * as store from "./recording-db";

type Upload = (files: File[], opts: UploadOptions) => Promise<void>;

/** 녹음 탭이 알고 있는 이 브라우저 안의 지난 녹음(올리지 못한 것) */
export interface RecoverableRecording extends store.StoredSession {
  /** 탭이 닫혀 녹음 도중에 끊겼다 */
  cutShort: boolean;
}

/**
 * 바로 녹음을 기존 올리기로 넘긴다.
 * - 마친 녹음(pending)을 이 프로젝트 녹음 탭이 받아 올린다. 올리기가 끝나면 이 브라우저에 둔 사본을 지우고,
 *   실패하면 '올리지 못한 녹음'으로 남겨 다시 올리기·내려받기를 할 수 있게 한다.
 * - 새로 고침·탭 닫힘으로 끊긴 녹음도 같은 목록에서 되살린다.
 */
export function useLiveUploads(projectId: string, upload: Upload, prefs: UploadPrefs) {
  const live = useLiveSession();
  const [recoverable, setRecoverable] = React.useState<RecoverableRecording[]>([]);
  const [busy, setBusy] = React.useState<string | null>(null);
  const mounted = React.useRef(true);
  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const refreshRecoverable = React.useCallback(async () => {
    const [all, locked] = await Promise.all([store.listSessions(), store.lockedSessionIds()]);
    if (!mounted.current) return;
    setRecoverable(
      all
        .filter((s) => s.projectId === projectId && !locked.has(s.id) && s.chunkCount > 0)
        .map((s) => ({ ...s, cutShort: s.state === "recording" })),
    );
  }, [projectId]);

  React.useEffect(() => {
    void refreshRecoverable();
  }, [refreshRecoverable]);

  const send = React.useCallback(
    (sessionId: string, file: File, markers: LiveMarker[]) => {
      store.lockSession(sessionId);
      void store.patchSession(sessionId, { state: "uploading" });
      void upload([file], {
        ...prefs.uploadOptions(),
        source: "live",
        markers,
        onSettled: ({ ok }) => {
          const after = ok ? store.deleteSession(sessionId) : store.patchSession(sessionId, { state: "upload-failed" });
          void after.finally(() => {
            store.unlockSession(sessionId);
            void refreshRecoverable();
          });
        },
      });
    },
    [upload, prefs, refreshRecoverable],
  );

  // 마친 녹음을 받아 올린다(녹음 탭이 열려 있는 이 프로젝트 것만)
  const pending = live.pending;
  React.useEffect(() => {
    if (!pending || pending.projectId !== projectId) return;
    const taken = takePending(pending.sessionId);
    if (taken) send(taken.sessionId, taken.file, taken.markers);
  }, [pending, projectId, send]);

  const reupload = React.useCallback(
    async (rec: RecoverableRecording) => {
      setBusy(rec.id);
      try {
        const type = rec.mime.split(";")[0]!.trim() || "audio/webm";
        const blob = await store.readSessionBlob(rec.id, type);
        if (!blob) {
          await store.deleteSession(rec.id);
          return;
        }
        send(rec.id, new File([blob], rec.name, { type }), rec.markers);
        setRecoverable((list) => list.filter((r) => r.id !== rec.id));
      } finally {
        if (mounted.current) setBusy(null);
      }
    },
    [send],
  );

  const download = React.useCallback(async (rec: RecoverableRecording) => {
    const type = rec.mime.split(";")[0]!.trim() || "audio/webm";
    const blob = await store.readSessionBlob(rec.id, type);
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = rec.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }, []);

  const discard = React.useCallback(
    async (rec: RecoverableRecording) => {
      await store.deleteSession(rec.id);
      await refreshRecoverable();
    },
    [refreshRecoverable],
  );

  return { recoverable, busy, reupload, download, discard };
}
