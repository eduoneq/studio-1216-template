import { apiRoute } from "@/lib/server/http";
import { completeGoogleConnect } from "@/lib/google/service";
import { clearOauthCookie, isLoggedIn, loginRedirect, readOauthCookie, redirectTo } from "@/lib/google/http";

/**
 * 구글 동의 화면에서 돌아오는 주소(구글 클라우드의 '승인된 리디렉션 URI').
 * 결과는 설정 화면 주소의 사유 코드로만 알린다(구글이 준 글자를 화면에 그대로 보여 주지 않는다).
 */
export const GET = apiRoute(
  async (req) => {
    if (!isLoggedIn(req)) return loginRedirect(req);
    const url = new URL(req.url);
    const outcome = await completeGoogleConnect(url.searchParams, readOauthCookie(req));
    const clear = clearOauthCookie(req);
    if (outcome.ok) return redirectTo(req, `/settings?google=connected${outcome.missing.length ? "&partial=1" : ""}#google`, [clear]);
    if (outcome.reason !== "access_denied") console.warn("[google] connect failed", outcome.reason, outcome.detail ?? "");
    return redirectTo(req, `/settings?google=error&reason=${outcome.reason}#google`, [clear]);
  },
  { public: true },
);
