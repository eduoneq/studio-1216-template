import { apiRoute } from "@/lib/server/http";
import { AppError } from "@/lib/server/errors";
import { googleEnv } from "@/lib/google/env";
import { beginGoogleConnect } from "@/lib/google/service";
import { isLoggedIn, loginRedirect, oauthCookie, redirectTo, requestOrigin } from "@/lib/google/http";

/** `구글 계정 연결` — 로그인한 담당자만. state·PKCE 를 암호화 쿠키에 두고 구글 동의 화면으로 보낸다 */
export const GET = apiRoute(
  async (req) => {
    if (!isLoggedIn(req)) return loginRedirect(req);
    if (!googleEnv().configured) return redirectTo(req, "/settings?google=error&reason=config#google");
    try {
      const { url, cookieValue } = beginGoogleConnect(requestOrigin(req));
      const res = new Response(null, { status: 302, headers: { location: url, "cache-control": "no-store" } });
      res.headers.append("set-cookie", oauthCookie(req, cookieValue));
      return res;
    } catch (err) {
      if (err instanceof AppError && err.code === "GOOGLE_KEY_MISSING") return redirectTo(req, "/settings?google=error&reason=key#google");
      throw err;
    }
  },
  { public: true },
);
