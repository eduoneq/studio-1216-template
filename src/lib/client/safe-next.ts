/**
 * 로그인 후 돌아갈 주소(?next=) 검증 — 같은 출처의 경로만 허용한다 (login-open-redirect).
 *
 * URL 해석기(WHATWG)는 `\` 를 `/` 로 바꾸고 탭·줄바꿈을 지우므로 `/\evil.example`, `/\t/evil.example` 같은 값은
 * 다른 출처(`//evil.example`)로 해석된다. 그래서 문자 단위로 먼저 거르고, 실제로 해석한 결과의 출처도 다시 확인한다.
 *
 * @returns 안전한 경로(pathname + search + hash). 허용되지 않으면 "/".
 */
export function safeNextPath(next: string | null | undefined, origin: string): string {
  if (!next) return "/";
  // 반드시 "/" 하나로 시작 (상대 주소·스킴·프로토콜 상대 주소 "//host" 금지)
  if (!next.startsWith("/") || next.startsWith("//")) return "/";
  // 역슬래시·제어 문자(탭·줄바꿈 포함)·공백 문자 금지 — 해석기가 바꾸거나 지워 다른 출처로 바뀔 수 있다
  if (/[\\\u0000-\u001f\u007f\s]/.test(next)) return "/";
  let url: URL;
  let base: URL;
  try {
    base = new URL(origin);
    url = new URL(next, base);
  } catch {
    return "/";
  }
  if (url.origin !== base.origin) return "/";
  // 로그인 화면으로 다시 돌아가면 같은 화면이 반복된다
  if (url.pathname === "/login" || url.pathname.startsWith("/login/")) return "/";
  return `${url.pathname}${url.search}${url.hash}`;
}
