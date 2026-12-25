"use client";

import { api } from "@/lib/client/api";
import { CONFIRM_STEP, estimateMinutes } from "@/lib/pre-interview/shared";
import type { PreChannel, PreItemDTO, PrePublicStateDTO } from "@/lib/types";

/** 출연자 화면이 서버와 주고받는 일 — 실제 링크(http)와 담당자의 '출연자 화면 미리보기'(memory)가 같은 화면을 쓴다 */
export interface PreAdapter {
  /** memory 면 저장하지 않는 미리보기 */
  kind: "http" | "memory";
  load(): Promise<PrePublicStateDTO>;
  join(input: { name?: string; consent: boolean }): Promise<PrePublicStateDTO>;
  save(input: { key?: string; text?: string; skipped?: boolean; step?: string }, opts?: { keepalive?: boolean }): Promise<{ savedAt: number }>;
  followup(questionId: string, signal?: AbortSignal): Promise<PreItemDTO | null>;
  speech(key: string, audio: Blob, signal?: AbortSignal): Promise<{ text: string }>;
  submit(email: string): Promise<PrePublicStateDTO>;
}

export function httpAdapter(token: string): PreAdapter {
  const base = `/api/i/${encodeURIComponent(token)}/pre`;
  return {
    kind: "http",
    load: () => api<PrePublicStateDTO>(base, { cache: "no-store" }),
    join: (input) => api<PrePublicStateDTO>(`${base}/join`, { method: "POST", json: input }),
    save: (input, opts) => api<{ savedAt: number }>(`${base}/answers`, { method: "PUT", json: input, keepalive: opts?.keepalive }),
    followup: (questionId, signal) => api<{ item: PreItemDTO | null }>(`${base}/followup`, { method: "POST", json: { questionId }, signal }).then((r) => r.item),
    speech: (key, audio, signal) =>
      api<{ text: string }>(`${base}/speech?key=${encodeURIComponent(key)}`, { method: "POST", headers: { "Content-Type": audio.type || "audio/webm" }, body: audio, signal }),
    submit: (email) => api<PrePublicStateDTO>(`${base}/submit`, { method: "POST", json: { email } }),
  };
}

/**
 * 담당자 미리보기 — 질문 목록만 받아 화면 안에서만 움직인다. 서버에 아무것도 쓰지 않고, AI·받아쓰기도 부르지 않는다.
 */
export function memoryAdapter(input: { channel: PreChannel | null; respondentName: string; email: string; items: PreItemDTO[] }): PreAdapter {
  let consented = false;
  let completed = false;
  let lastStep: string | null = null;
  let email = input.email;
  let name = input.respondentName;
  const items = input.items.filter((i) => i.kind === "script").map((i) => ({ ...i, answer: "", skipped: false, speech: null, updatedAt: null }));
  const state = (): PrePublicStateDTO => ({
    state: "open",
    channel: input.channel,
    respondentName: name,
    needsName: !name.trim(),
    items: items.map((i) => ({ ...i })),
    questionCount: items.length,
    minutes: estimateMinutes(items.length),
    run: consented ? { status: completed ? "completed" : "in_progress", consented: true, lastStep, email, completedAt: completed ? Date.now() : null } : null,
    followup: { enabled: false, max: 0, used: 0 },
    speechReady: false,
  });
  return {
    kind: "memory",
    load: async () => state(),
    join: async (v) => {
      if (v.name?.trim()) name = v.name.trim();
      consented = v.consent;
      return state();
    },
    save: async (v) => {
      const item = v.key ? items.find((i) => i.key === v.key) : undefined;
      if (item) {
        if (v.text !== undefined) item.answer = v.text;
        if (v.skipped !== undefined) item.skipped = v.skipped;
        else if (v.text !== undefined) item.skipped = false;
      }
      if (v.step !== undefined) lastStep = v.step === CONFIRM_STEP || items.some((i) => i.key === v.step) ? v.step : lastStep;
      return { savedAt: Date.now() };
    },
    followup: async () => null,
    speech: async () => ({ text: "" }),
    submit: async (v) => {
      email = v;
      completed = true;
      return state();
    },
  };
}
