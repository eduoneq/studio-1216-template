"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/client/api";
import { invalidateProject, qk } from "@/lib/client/queries";
import type { MailConnectBody, MailSendBody, MailSendResult, MailStatusDTO } from "@/lib/mail/catalog";

/** 메일 연결 상태 (설정 · 메일 보내기 대화상자가 함께 쓴다) */
export const mailKey = ["settings", "mail"] as const;

export function useMailStatus(enabled = true) {
  return useQuery({
    queryKey: mailKey,
    queryFn: () => api<{ mail: MailStatusDTO }>("/api/settings/mail").then((r) => r.mail),
    enabled,
  });
}

function useMailMutation<TBody>(fn: (body: TBody) => Promise<{ mail: MailStatusDTO }>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: TBody) => fn(body).then((r) => r.mail),
    onSuccess: (mail) => {
      qc.setQueryData(mailKey, mail);
      void qc.invalidateQueries({ queryKey: qk.system });
    },
  });
}

/** 연결하고 시험 메일 보내기 — 성공해야 저장된다 */
export function useConnectMail() {
  return useMailMutation((body: MailConnectBody) => api<{ mail: MailStatusDTO }>("/api/settings/mail", { method: "POST", json: body }));
}

export function useTestMail() {
  return useMailMutation(() => api<{ mail: MailStatusDTO }>("/api/settings/mail/test", { method: "POST" }));
}

export function useDisconnectMail() {
  return useMailMutation(() => api<{ mail: MailStatusDTO }>("/api/settings/mail", { method: "DELETE" }));
}

export function useSendExports(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: MailSendBody) => api<{ result: MailSendResult }>(`/api/projects/${projectId}/send`, { method: "POST", json: body }).then((r) => r.result),
    onSuccess: () => invalidateProject(qc, projectId),
  });
}

// ── 최근 보낸 주소 (이 브라우저에만) ──

const RECENT_KEY = "studio1216.mail.recent";
const RECENT_MAX = 8;

export function readRecentAddresses(): string[] {
  try {
    const raw = window.localStorage.getItem(RECENT_KEY);
    const list = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(list) ? list.filter((v): v is string => typeof v === "string").slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}

export function rememberAddresses(addresses: string[]): void {
  try {
    const merged = [...addresses, ...readRecentAddresses()];
    const seen = new Set<string>();
    const out = merged.filter((a) => {
      const k = a.toLowerCase();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(out.slice(0, RECENT_MAX)));
  } catch {
    /* 저장소를 쓸 수 없는 브라우저 */
  }
}
