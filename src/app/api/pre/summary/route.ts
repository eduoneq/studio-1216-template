import { apiRoute, json } from "@/lib/server/http";
import { getGuestSummary } from "@/lib/guests/repo";

/** 홈 — 진행 현황과 성과 기록 요약 */
export const GET = apiRoute(async () => json({ summary: getGuestSummary() }));
