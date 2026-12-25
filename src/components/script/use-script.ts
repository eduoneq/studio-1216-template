"use client";

import { useSyncExternalStore } from "react";
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { api, ApiError } from "@/lib/client/api";
import { refreshProjectMeta } from "@/components/drafts/use-drafts";
import type { ExportDTO, ScriptPart, ScriptRecipients, ScriptResponse } from "@/lib/types";

/** 원고·전달 묶음 쿼리 키 — 인터뷰 키 아래라서 invalidateProject 로 함께 새로 고쳐진다 */
export const scriptKey = (projectId: string) => ["project", projectId, "script"] as const;

export function useScript(projectId: string) {
  const qc = useQueryClient();
  return useQuery({
    queryKey: scriptKey(projectId),
    queryFn: async () => {
      const prev = qc.getQueryData<ScriptResponse>(scriptKey(projectId));
      const next = await api<ScriptResponse>(`/api/projects/${projectId}/script`);
      if (prev?.script?.status === "generating" && next.script?.status !== "generating") refreshProjectMeta(qc, projectId);
      return next;
    },
    refetchInterval: (q) => (q.state.data?.script?.status === "generating" ? 1200 : false),
  });
}

/** 원고 만들기·다시 만들기 */
export function useGenerateScript(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api<ScriptResponse>(`/api/projects/${projectId}/script`, { method: "POST" }),
    onSuccess: (res) => {
      clearScriptEdits(projectId);
      qc.setQueryData(scriptKey(projectId), res);
      refreshProjectMeta(qc, projectId);
    },
  });
}

/** 피드백 반영해서 고치기 — 고치는 중인 글을 먼저 저장한 뒤 그 버전으로 보낸다 */
export function useScriptFeedback(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (feedback: string) => {
      const version = await flushScriptEdits(qc, projectId);
      const current = qc.getQueryData<ScriptResponse>(scriptKey(projectId));
      const baseVersion = version ?? current?.script?.version ?? 1;
      return api<ScriptResponse>(`/api/projects/${projectId}/script/feedback`, { method: "POST", json: { baseVersion, feedback } });
    },
    onSuccess: (res) => {
      clearScriptEdits(projectId);
      qc.setQueryData(scriptKey(projectId), res);
      refreshProjectMeta(qc, projectId);
    },
  });
}

/** 승인 체크 — 고치는 중인 글을 먼저 저장한 뒤 승인한다(지금 보이는 글을 승인) */
export function useApproveScript(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (approved: boolean) => {
      await flushScriptEdits(qc, projectId);
      return saveNow(qc, projectId, { approved });
    },
  });
}

export function useScriptExport(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { part: ScriptPart; format?: "docx" | "md" | "txt" }) =>
      api<{ export: ExportDTO }>(`/api/projects/${projectId}/script/export`, { method: "POST", json: { format: "docx", ...body } }).then((r) => r.export),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: scriptKey(projectId) });
      void qc.invalidateQueries({ queryKey: ["project", projectId, "exports"] });
    },
  });
}

// ───────────────────────── 자동 저장 (탭을 오가도 이어진다) ─────────────────────────

/** 담당자가 고치는 칸 — 원고 두 개와 피드백·덧붙일 말·받는 사람 */
export interface ScriptFields {
  shootingScript: string;
  article: string;
  feedback: string;
  deliveryNote: string;
  recipients: ScriptRecipients;
}

export type SaveState = "idle" | "pending" | "saving" | "error";

/**
 * 아직 서버에 저장되지 않은 수정. 작업공간 탭을 바꾸면 화면이 사라지므로(근거 칩 → 전사문 탭 등)
 * 컴포넌트 상태 대신 모듈 저장소에 둔다. 저장 타이머도 여기서 돌아 화면이 사라져도 저장이 이어진다.
 */
export interface LocalScriptEdits {
  scriptId: string;
  /** 수정을 시작한 서버 버전 (저장 시 baseVersion) */
  baseVersion: number;
  fields: Partial<ScriptFields>;
  state: SaveState;
  /** 다른 곳에서 먼저 저장해 버전이 맞지 않음 — 담당자가 고른다 */
  conflict: boolean;
  error: string | null;
}

export const AUTOSAVE_DELAY_MS = 900;

const store = new Map<string, LocalScriptEdits>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const inflight = new Map<string, Promise<number | null>>();
const listeners = new Set<() => void>();

function emit(): void {
  for (const l of listeners) l();
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

function setEdits(projectId: string, value: LocalScriptEdits | undefined): void {
  if (value) store.set(projectId, value);
  else store.delete(projectId);
  emit();
}

export function useLocalScriptEdits(projectId: string): LocalScriptEdits | undefined {
  return useSyncExternalStore(
    subscribe,
    () => store.get(projectId),
    () => undefined,
  );
}

export function clearScriptEdits(projectId: string): void {
  const t = timers.get(projectId);
  if (t) clearTimeout(t);
  timers.delete(projectId);
  setEdits(projectId, undefined);
}

/** 한 칸을 고친다 → 잠시 뒤 자동 저장 */
export function editScriptField<K extends keyof ScriptFields>(qc: QueryClient, projectId: string, script: { id: string; version: number }, key: K, value: ScriptFields[K]): void {
  const prev = store.get(projectId);
  const base: LocalScriptEdits =
    prev && prev.scriptId === script.id ? prev : { scriptId: script.id, baseVersion: script.version, fields: {}, state: "idle", conflict: false, error: null };
  setEdits(projectId, { ...base, fields: { ...base.fields, [key]: value }, state: base.conflict ? base.state : "pending" });
  if (!base.conflict) schedule(qc, projectId);
}

function schedule(qc: QueryClient, projectId: string): void {
  const t = timers.get(projectId);
  if (t) clearTimeout(t);
  timers.set(
    projectId,
    setTimeout(() => {
      timers.delete(projectId);
      void flushScriptEdits(qc, projectId);
    }, AUTOSAVE_DELAY_MS),
  );
}

function sameFieldValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * 고친 내용을 지금 저장한다. 저장 중이면 그 저장이 끝난 뒤 남은 수정을 이어서 저장한다.
 * 반환: 저장한 뒤의 서버 버전(저장할 것이 없으면 null).
 */
export async function flushScriptEdits(qc: QueryClient, projectId: string): Promise<number | null> {
  const t = timers.get(projectId);
  if (t) clearTimeout(t);
  timers.delete(projectId);
  const running = inflight.get(projectId);
  if (running) await running.catch(() => null);
  const cur = store.get(projectId);
  if (!cur || cur.conflict || !Object.keys(cur.fields).length) return null;
  const p = saveNow(qc, projectId, {}).then((res) => res.script?.version ?? null);
  inflight.set(projectId, p);
  try {
    return await p;
  } finally {
    if (inflight.get(projectId) === p) inflight.delete(projectId);
  }
}

/**
 * PATCH 한 번. extra(승인 등)와 함께 고친 칸을 모두 보낸다.
 * 성공하면 보낸 값과 같은 칸은 지우고(그 사이 더 고친 칸은 남김) 기준 버전을 새 버전으로 옮긴다.
 */
async function saveNow(qc: QueryClient, projectId: string, extra: { approved?: boolean; baseVersion?: number }): Promise<ScriptResponse> {
  const cur = store.get(projectId);
  const server = qc.getQueryData<ScriptResponse>(scriptKey(projectId))?.script ?? null;
  const sent: Partial<ScriptFields> = cur && !cur.conflict ? { ...cur.fields } : {};
  const baseVersion = extra.baseVersion ?? (cur && !cur.conflict ? cur.baseVersion : server?.version ?? 1);
  if (cur) setEdits(projectId, { ...cur, state: "saving", error: null });
  try {
    const res = await api<ScriptResponse>(`/api/projects/${projectId}/script`, {
      method: "PATCH",
      json: { baseVersion, ...sent, ...(extra.approved === undefined ? {} : { approved: extra.approved }) },
    });
    qc.setQueryData(scriptKey(projectId), res);
    const now = store.get(projectId);
    if (now) {
      const left: Partial<ScriptFields> = {};
      for (const [k, v] of Object.entries(now.fields) as Array<[keyof ScriptFields, unknown]>) {
        if (!(k in sent) || !sameFieldValue(sent[k], v)) (left as Record<string, unknown>)[k] = v;
      }
      if (Object.keys(left).length && res.script) {
        setEdits(projectId, { ...now, baseVersion: res.script.version, fields: left, state: "pending", conflict: false, error: null });
        schedule(qc, projectId);
      } else setEdits(projectId, undefined);
    }
    return res;
  } catch (err) {
    const now = store.get(projectId);
    if (err instanceof ApiError && err.code === "VERSION_CONFLICT") {
      void qc.invalidateQueries({ queryKey: scriptKey(projectId) });
      if (now) setEdits(projectId, { ...now, state: "error", conflict: true, error: err.message });
    } else if (now) setEdits(projectId, { ...now, state: "error", error: err instanceof Error ? err.message : "저장하지 못했어요." });
    throw err;
  }
}

/** 충돌: 내 수정으로 덮어쓰기 — 서버의 지금 버전을 기준으로 다시 저장 */
export async function overwriteScriptEdits(qc: QueryClient, projectId: string): Promise<void> {
  const cur = store.get(projectId);
  const server = qc.getQueryData<ScriptResponse>(scriptKey(projectId))?.script ?? null;
  if (!cur || !server) return;
  setEdits(projectId, { ...cur, baseVersion: server.version, conflict: false, state: "pending" });
  await flushScriptEdits(qc, projectId);
}

/** 저장에 실패한 뒤 '다시 저장' */
export function retryScriptSave(qc: QueryClient, projectId: string): void {
  const cur = store.get(projectId);
  if (!cur || cur.conflict) return;
  setEdits(projectId, { ...cur, state: "pending", error: null });
  void flushScriptEdits(qc, projectId);
}

/** 구글 문서 만들기 · 메일 보내기 — 연결 전에는 버튼이 꺼져 있고, 서버도 400 DELIVERY_NOT_CONNECTED */
export function useDeliverScript(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { action: "google_doc" } | { action: "mail"; mode: "draft" | "send" }) =>
      api<{ ok: true; docUrl?: string; via?: "gmail" | "smtp" }>(`/api/projects/${projectId}/script/deliver`, { method: "POST", json: body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: scriptKey(projectId) }),
  });
}
