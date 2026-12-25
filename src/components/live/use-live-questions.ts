"use client";

import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/client/api";
import { useDraft } from "@/components/drafts/use-drafts";
import { useResearch } from "@/components/research/use-research";
import { adoptedQuestions } from "@/lib/research/shared";

/** 바로 녹음 옆에 띄우는 질문 하나 */
export interface LiveQuestion {
  /** 목록 안에서만 쓰는 키 */
  key: string;
  text: string;
  source: "research" | "script" | "draft" | "custom";
}

export interface LiveQuestionGroup {
  id: "research" | "script" | "draft" | "custom";
  title: string;
  questions: LiveQuestion[];
}

interface InterviewsPayload {
  sessions: Array<{ id: string; title: string; questions: Array<{ id: string; prompt: string }> }>;
}

const CUSTOM_PREFIX = "studio:live-questions:";
const MAX_CUSTOM = 50;

function readCustom(projectId: string): string[] {
  try {
    const raw = window.localStorage.getItem(CUSTOM_PREFIX + projectId);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((q): q is string => typeof q === "string" && q.trim().length > 0).slice(0, MAX_CUSTOM) : [];
  } catch {
    return [];
  }
}

function writeCustom(projectId: string, list: string[]): void {
  try {
    if (list.length) window.localStorage.setItem(CUSTOM_PREFIX + projectId, JSON.stringify(list.slice(0, MAX_CUSTOM)));
    else window.localStorage.removeItem(CUSTOM_PREFIX + projectId);
  } catch {
    /* 저장소 막힘 — 이번 화면에서만 */
  }
}

/**
 * 녹음하면서 볼 질문 — 사전 리서치 질문지, 화상 답변에 적어 둔 질문, 정리의 '다음 질문', 직접 추가한 질문.
 * 직접 추가한 질문은 이 브라우저에 프로젝트별로 기억한다(서버에 보내지 않는다).
 */
export function useLiveQuestions(projectId: string) {
  const interviews = useQuery({
    queryKey: ["interviews", projectId],
    queryFn: () => api<InterviewsPayload>(`/api/projects/${projectId}/interviews`),
    staleTime: 30_000,
  });
  // 정리 탭과 같은 쿼리(같은 키·같은 불러오기)를 쓴다
  const drafts = useDraft(projectId);
  // 준비 탭의 사전 리서치 질문지 (같은 쿼리)
  const research = useResearch(projectId);
  // 이 브라우저에 적어 둔 직접 추가 질문 — 고치면 그 프로젝트 것으로 덮어쓴다
  const stored = React.useMemo(() => readCustom(projectId), [projectId]);
  const [edited, setEdited] = React.useState<{ projectId: string; list: string[] } | null>(null);
  const custom = edited?.projectId === projectId ? edited.list : stored;

  const addCustom = React.useCallback(
    (text: string) => {
      const t = text.trim().slice(0, 500);
      if (!t || custom.includes(t)) return;
      const next = [...custom, t];
      writeCustom(projectId, next);
      setEdited({ projectId, list: next });
    },
    [projectId, custom],
  );

  const removeCustom = React.useCallback(
    (text: string) => {
      const next = custom.filter((q) => q !== text);
      writeCustom(projectId, next);
      setEdited({ projectId, list: next });
    },
    [projectId, custom],
  );

  const groups = React.useMemo<LiveQuestionGroup[]>(() => {
    const seen = new Set<string>();
    const take = (text: string) => {
      const t = text.trim();
      if (!t || seen.has(t)) return false;
      seen.add(t);
      return true;
    };
    // 사전 리서치 질문을 맨 앞에 (단계 순서: 도입 → 마무리)
    const prep: LiveQuestion[] = [];
    for (const q of adoptedQuestions(research.data?.research?.content.questions ?? [])) {
      if (take(q.question)) prep.push({ key: `r:${q.id}`, text: q.question.trim(), source: "research" });
    }
    const script: LiveQuestion[] = [];
    for (const s of interviews.data?.sessions ?? []) {
      for (const q of s.questions) if (take(q.prompt)) script.push({ key: `s:${q.id}`, text: q.prompt.trim(), source: "script" });
    }
    const draft: LiveQuestion[] = [];
    for (const q of drafts.data?.draft?.content.questionnaire ?? []) {
      if (take(q.question)) draft.push({ key: `d:${q.id}`, text: q.question.trim(), source: "draft" });
    }
    const mine: LiveQuestion[] = custom.filter(take).map((text, i) => ({ key: `c:${i}:${text}`, text, source: "custom" }));
    return [
      { id: "research" as const, title: "사전 리서치 질문", questions: prep },
      { id: "script" as const, title: "화상 답변 질문", questions: script },
      { id: "draft" as const, title: "정리의 다음 질문", questions: draft },
      { id: "custom" as const, title: "직접 추가", questions: mine },
    ].filter((g) => g.questions.length > 0);
  }, [interviews.data, drafts.data, research.data, custom]);

  return { groups, loading: interviews.isLoading || drafts.isLoading || research.isLoading, addCustom, removeCustom };
}
