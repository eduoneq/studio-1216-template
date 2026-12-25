import { NextResponse, type NextRequest } from "next/server";
import { readSessionFromCookieHeader, verifySessionValue, isAuthEnabled } from "@/lib/server/auth";
import { SHARE_PATH_PREFIX } from "@/lib/public-paths";
import { SHARE_RESPONSE_HEADERS } from "@/lib/share/catalog";

/**
 * 화면(페이지) 접근 보호. 접근 비밀번호(STUDIO_PASSWORD)가 설정된 경우에만 동작한다.
 * API 는 matcher 에서 제외 — proxy 는 요청 본문을 10MB 까지만 버퍼링하므로(대용량 업로드 손상 방지)
 * API 인증은 각 라우트의 apiRoute() 에서 처리한다.
 */
export function proxy(request: NextRequest) {
  // 공유 링크 받기 화면: 로그인 없이 열고, 검색 노출·캐시·주소 넘기기를 막는다
  if (request.nextUrl.pathname.startsWith(SHARE_PATH_PREFIX)) {
    const res = NextResponse.next();
    for (const [k, v] of Object.entries(SHARE_RESPONSE_HEADERS)) res.headers.set(k, v);
    return res;
  }
  if (!isAuthEnabled()) return NextResponse.next();
  const { pathname, search } = request.nextUrl;
  if (
    pathname === "/login" ||
    pathname.startsWith("/i/") ||
    pathname === "/interview" ||
    pathname === "/pre" ||
    pathname.startsWith("/legal")
  ) {
    return NextResponse.next();
  }
  const session = readSessionFromCookieHeader(request.headers.get("cookie"));
  if (verifySessionValue(session)) return NextResponse.next();
  const url = request.nextUrl.clone();
  url.pathname = "/login";
  url.search = `?next=${encodeURIComponent(pathname + search)}`;
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|brand|favicon.ico|apple-touch-icon.png|icon-32.png|icon-192.png|icon-512.png|help|robots.txt).*)"],
};
