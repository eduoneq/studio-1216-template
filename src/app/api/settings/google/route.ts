import { apiRoute, json } from "@/lib/server/http";
import { disconnectGoogle, getGoogleStatus } from "@/lib/google/service";
import { requestOrigin } from "@/lib/google/http";

/** 설정 > 구글 계정: 상태(GET) · 연결 끊기(DELETE — 구글에 토큰 폐기 요청 후 저장한 연결 삭제) */
export const GET = apiRoute(async (req) => json({ google: getGoogleStatus(requestOrigin(req)) }));

export const DELETE = apiRoute(async (req) => {
  const outcome = await disconnectGoogle();
  return json({ ok: true, revoked: outcome.revoked, google: getGoogleStatus(requestOrigin(req)) });
});
