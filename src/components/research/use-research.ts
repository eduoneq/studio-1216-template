"use client";

import { useSyncExternalStore } from "react";
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { api, ApiError, errorMessage } from "@/lib/client/api";
import { refreshProjectMeta } from "@/components/drafts/use-drafts";
import { sameValue } from "@/lib/ai/shared";
import { emptyContent } from "@/lib/research/shared";
import { checkResearchUrl } from "@/lib/research/url";
import type { ResearchApprovalPart, ResearchContent, ResearchDTO, ResearchInput, ResearchSource, ResearchStateDTO, ResearchTarget } from "@/lib/types";

/** 사전 리서치 쿼리 키 — 프로젝트 캐시 무효화(invalidateProject)에 함께 걸린다 */
export const researchKey = (projectId: string) => ["project", projectId, "research"] as const;

export function useResearch(projectId: string) {
  const qc = useQueryClient();
  return useQuery({
    queryKey: researchKey(projectId),
    queryFn: async () => {
      const prev = qc.getQueryData<ResearchStateDTO>(researchKey(projectId));
      const next = await api<ResearchStateDTO>(`/api/projects/${projectId}/research`);
      // 만들기가 끝나면(만드는 중 → 완료/실패) 인터뷰 통계·활동 기록도 새로 고친다
      if (prev?.research?.status === "generating" && next.research?.status !== "generating") refreshProjectMeta(qc, projectId);
      return next;
    },
    refetchInterval: (q) => (q.state.data?.research?.status === "generating" ? 1500 : false),
  });
}

function setResearch(qc: QueryClient, projectId: string, research: ResearchDTO | null) {
  qc.setQueryData<ResearchStateDTO>(researchKey(projectId), (prev) => (prev ? { ...prev, research } : prev));
}

export function useStartResearch(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { target: ResearchTarget; input: ResearchInput }) =>
      api<{ research: ResearchDTO }>(`/api/projects/${projectId}/research`, { method: "POST", json: body }),
    onSuccess: (res) => {
      dropLocalResearch(projectId);
      setResearch(qc, projectId, res.research);
      refreshProjectMeta(qc, projectId);
    },
  });
}

export function useDeleteResearch(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api<{ ok: true }>(`/api/projects/${projectId}/research`, { method: "DELETE" }),
    onSuccess: () => {
      dropLocalResearch(projectId);
      setResearch(qc, projectId, null);
      refreshProjectMeta(qc, projectId);
    },
  });
}

// ───────────────────────── 자동 저장 (탭을 오가도 이어진다) ─────────────────────────

export type ApprovalFlags = Record<ResearchApprovalPart, boolean>;

/** 화면이 고치는 단위 — 출연자 정보 · 공개자료 · 리포트·질문지 · 승인 체크 */
export interface ResearchSnapshot {
  input: ResearchInput;
  sources: ResearchSource[];
  content: ResearchContent;
  approval: ApprovalFlags;
}

export type SaveStatus = "idle" | "saving" | "error" | "conflict";

/**
 * 담당자가 고치는 중인 상태. 작업공간 탭을 바꾸면 패널이 언마운트되므로 모듈 저장소(useSyncExternalStore)에 두고,
 * 저장 타이머도 여기서 돈다. 화면은 저장 뒤에도 이 로컬 상태를 그대로 보여 준다(입력 중인 공백·빈 줄이 서버 정리로 지워지지 않게).
 */
export interface LocalResearch {
  /** 아직 저장한 적이 없으면 null */
  researchId: string | null;
  /** 지금 버전 (아직 행이 없으면 0) */
  baseVersion: number;
  current: ResearchSnapshot;
  /** 마지막으로 서버와 맞춘 상태 — current 와 같으면 저장할 것이 없다 */
  saved: ResearchSnapshot;
  status: SaveStatus;
  error: string | null;
  savedAt: number | null;
}

const SAVE_DELAY_MS = 800;
const locals = new Map<string, LocalResearch>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const inflight = new Map<string, Promise<void>>();
const clients = new Map<string, QueryClient>();
const listeners = new Set<() => void>();

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

function emit() {
  for (const l of listeners) l();
}

export function snapshotOf(research: ResearchDTO | null, prefill: ResearchInput): ResearchSnapshot {
  return {
    input: research?.input ?? prefill,
    sources: research?.sources ?? [],
    content: research?.content ?? emptyContent(),
    approval: { report: research?.approval.report != null, questions: research?.approval.questions != null },
  };
}

export function useLocalResearch(projectId: string): LocalResearch | undefined {
  return useSyncExternalStore(
    subscribe,
    () => locals.get(projectId),
    () => undefined,
  );
}

export function isDirty(local: LocalResearch | undefined): boolean {
  return Boolean(local && !sameValue(local.current, local.saved));
}

function put(projectId: string, value: LocalResearch | undefined) {
  if (value) locals.set(projectId, value);
  else locals.delete(projectId);
  emit();
}

export function dropLocalResearch(projectId: string): void {
  const t = timers.get(projectId);
  if (t) clearTimeout(t);
  timers.delete(projectId);
  put(projectId, undefined);
}

/** 저장할 몸통 — 아직 형식이 맞지 않는 공개 링크(입력 중)는 빼고 보낸다 */
function bodyOf(local: LocalResearch) {
  const { input, sources, content, approval } = local.current;
  return {
    baseVersion: local.baseVersion,
    input: { ...input, urls: input.urls.filter((u) => checkResearchUrl(u).ok) },
    sources: sources.map((s) => (s.url && !checkResearchUrl(s.url).ok ? { ...s, url: "" } : s)),
    content,
    approval,
  };
}

async function runSave(projectId: string): Promise<void> {
  const local = locals.get(projectId);
  const qc = clients.get(projectId);
  if (!local || !qc || local.status === "conflict" || !isDirty(local)) return;
  const sent = local.current;
  put(projectId, { ...local, status: "saving", error: null });
  try {
    const res = await api<{ research: ResearchDTO }>(`/api/projects/${projectId}/research`, { method: "PUT", json: bodyOf(local) });
    const r = res.research;
    setResearch(qc, projectId, r);
    const now = locals.get(projectId);
    if (!now) return;
    // 서버가 정한 승인 상태(내용이 바뀌어 풀린 승인 포함)를 따른다 — 그사이 담당자가 다시 누르지 않았을 때만
    const serverApproval: ApprovalFlags = { report: r.approval.report != null, questions: r.approval.questions != null };
    const approval: ApprovalFlags = {
      report: sameValue(now.current.approval.report, sent.approval.report) ? serverApproval.report : now.current.approval.report,
      questions: sameValue(now.current.approval.questions, sent.approval.questions) ? serverApproval.questions : now.current.approval.questions,
    };
    const current = { ...now.current, approval };
    const saved = { ...sent, approval: serverApproval };
    put(projectId, { ...now, researchId: r.id, baseVersion: r.version, current, saved, status: "idle", error: null, savedAt: Date.now() });
    if (isDirty(locals.get(projectId))) schedule(projectId);
  } catch (e) {
    const now = locals.get(projectId);
    if (!now) return;
    if (e instanceof ApiError && e.code === "VERSION_CONFLICT") {
      void qc.invalidateQueries({ queryKey: researchKey(projectId) });
      put(projectId, { ...now, status: "conflict", error: errorMessage(e) });
    } else {
      put(projectId, { ...now, status: "error", error: errorMessage(e) });
    }
  }
}

function saveNow(projectId: string): Promise<void> {
  const t = timers.get(projectId);
  if (t) clearTimeout(t);
  timers.delete(projectId);
  const running = inflight.get(projectId);
  if (running) return running.then(() => saveNow(projectId));
  const p = runSave(projectId).finally(() => inflight.delete(projectId));
  inflight.set(projectId, p);
  return p;
}

function schedule(projectId: string) {
  const t = timers.get(projectId);
  if (t) clearTimeout(t);
  timers.set(
    projectId,
    setTimeout(() => {
      timers.delete(projectId);
      void saveNow(projectId);
    }, SAVE_DELAY_MS),
  );
}

/** 고치기 — 로컬 상태를 바꾸고 잠시 뒤 저장한다 */
export function editResearch(
  qc: QueryClient,
  projectId: string,
  base: { research: ResearchDTO | null; prefill: ResearchInput },
  update: (s: ResearchSnapshot) => ResearchSnapshot,
): void {
  clients.set(projectId, qc);
  let local = locals.get(projectId);
  const rid = base.research?.id ?? null;
  if (!local || (rid && local.researchId && local.researchId !== rid)) {
    const snap = snapshotOf(base.research, base.prefill);
    local = { researchId: rid, baseVersion: base.research?.version ?? 0, current: snap, saved: snap, status: "idle", error: null, savedAt: null };
  }
  const next = update(local.current);
  put(projectId, { ...local, current: next, status: local.status === "error" ? "idle" : local.status });
  if (locals.get(projectId)?.status !== "conflict") schedule(projectId);
}

/** 기다리지 않고 바로 저장 (만들기·옮기기·내보내기 전) — 실패하면 오류를 던진다 */
export async function flushResearch(projectId: string): Promise<void> {
  await saveNow(projectId);
  const local = locals.get(projectId);
  if (local?.status === "conflict") throw new Error("다른 곳에서 먼저 저장한 내용이 있어요. 위 안내에서 어떻게 할지 골라 주세요.");
  if (local?.status === "error") throw new Error(local.error ?? "저장하지 못했어요.");
}

/** 다시 시도 */
export function retrySave(projectId: string): void {
  const local = locals.get(projectId);
  if (!local) return;
  put(projectId, { ...local, status: "idle", error: null });
  void saveNow(projectId);
}

/** 충돌 — 내 수정으로 덮어쓰기 (서버 최신 버전 위에 저장) */
export function overwriteWithMine(projectId: string, serverVersion: number): void {
  const local = locals.get(projectId);
  if (!local) return;
  put(projectId, { ...local, baseVersion: serverVersion, status: "idle", error: null });
  void saveNow(projectId);
}
