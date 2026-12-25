import { drainForBudget } from "@/lib/jobs/worker";
import { errorResponse, json } from "@/lib/server/http";

export const maxDuration = 300;

/**
 * 끊긴 작업을 다시 집는 백업. 평소에는 업로드·API 의 after() 가 작업을 이어 간다.
 * Vercel 이 CRON_SECRET 을 Authorization: Bearer 로 붙여 호출한다.
 */
export async function GET(req: Request): Promise<Response> {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return errorResponse(503, "CRON_NOT_CONFIGURED", "연결 필요: 예약 작업이 아직 연결되지 않았어요.", "관리자: 예약 작업을 쓰려면 CRON_SECRET 설정");
  }
  if (req.headers.get("authorization") !== `Bearer ${secret}`) {
    return errorResponse(401, "UNAUTHORIZED", "예약 작업 인증이 필요해요.", "cron Authorization 헤더 확인");
  }
  await drainForBudget(240_000);
  return json({ ok: true });
}
