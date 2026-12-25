"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/client/api";
import type { PreRequestDTO } from "@/lib/types";

/** 출연 신청 한 건 — GET /api/pre (이 앱 신청 화면·출연 안내 페이지·담당자 등록) */
export type PreRequestRow = PreRequestDTO;

export const PRE_REQUESTS_KEY = ["pre-interview"] as const;

/** 신청함과 홈 '확인할 일'이 같은 캐시를 쓴다 */
export function usePreRequests() {
  return useQuery({
    queryKey: PRE_REQUESTS_KEY,
    queryFn: () => api<{ requests: PreRequestRow[] }>("/api/pre").then((r) => r.requests),
  });
}
