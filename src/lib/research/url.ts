/**
 * 참고 주소 규칙 (서버·화면 공통, 순수 모듈).
 *  - http/https 만, 사용자 정보(아이디:비밀번호@) 금지
 *  - localhost·사설 IP·링크 로컬·내부용 이름(.local·.internal 등)·점 없는 이름 거절
 * 웹 페이지는 Anthropic 서버가 읽지만, 내부 주소를 보내지 않도록 입력 단계에서 막는다.
 */

export const MAX_RESEARCH_URLS = 5;
export const MAX_URL_LENGTH = 500;

export type UrlRejectCode = "EMPTY" | "TOO_LONG" | "INVALID" | "PROTOCOL" | "CREDENTIALS" | "PRIVATE";

export const URL_REJECT_MESSAGE: Record<UrlRejectCode, string> = {
  EMPTY: "주소가 비어 있어요.",
  TOO_LONG: `주소는 ${MAX_URL_LENGTH}자까지 넣을 수 있어요.`,
  INVALID: "주소 형식이 올바르지 않아요. https:// 로 시작하는 주소를 넣어 주세요.",
  PROTOCOL: "http 또는 https 주소만 넣을 수 있어요.",
  CREDENTIALS: "아이디·비밀번호가 들어간 주소는 넣을 수 없어요.",
  PRIVATE: "내부망·이 컴퓨터 주소는 조사할 수 없어요. 공개된 웹 주소를 넣어 주세요.",
};

function ipv4Parts(host: string): number[] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  return parts.every((p) => p >= 0 && p <= 255) ? parts : null;
}

function isPrivateIpv4(p: number[]): boolean {
  const [a, b] = p as [number, number, number, number];
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a === 198 && (b === 18 || b === 19)) return true; // 벤치마크용
  if (a >= 224) return true; // 멀티캐스트·예약
  return false;
}

function isPrivateIpv6(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, "").toLowerCase();
  if (h === "::" || h === "::1") return true;
  if (/^f[cd][0-9a-f]{2}:/.test(h)) return true; // fc00::/7 고유 로컬
  if (/^fe[89ab][0-9a-f]:/.test(h)) return true; // fe80::/10 링크 로컬
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(h);
  if (mapped) {
    const p = ipv4Parts(mapped[1]!);
    return p ? isPrivateIpv4(p) : true;
  }
  const hexMapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(h);
  if (hexMapped) {
    const hi = parseInt(hexMapped[1]!, 16);
    const lo = parseInt(hexMapped[2]!, 16);
    return isPrivateIpv4([hi >> 8, hi & 255, lo >> 8, lo & 255]);
  }
  return false;
}

const INTERNAL_SUFFIX = /\.(localhost|local|internal|intranet|lan|home|corp|localdomain|home\.arpa)$/i;

/** 공개 웹 주소가 아닌 호스트인지 (URL 파서가 정규화한 hostname 기준) */
export function isNonPublicHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (!host) return true;
  if (host.startsWith("[") || host.includes(":")) return isPrivateIpv6(host);
  const v4 = ipv4Parts(host);
  if (v4) return isPrivateIpv4(v4);
  if (host === "localhost" || INTERNAL_SUFFIX.test(host)) return true;
  // 점 없는 이름(사내 호스트 이름)
  if (!host.includes(".")) return true;
  return false;
}

/** 주소 하나 검사 — 통과하면 정규화한 주소, 아니면 거절 사유 */
export function checkResearchUrl(raw: string): { ok: true; url: string } | { ok: false; code: UrlRejectCode; message: string } {
  const text = raw.trim();
  const reject = (code: UrlRejectCode) => ({ ok: false as const, code, message: URL_REJECT_MESSAGE[code] });
  if (!text) return reject("EMPTY");
  if (text.length > MAX_URL_LENGTH) return reject("TOO_LONG");
  // 'www.example.com' 처럼 프로토콜을 빼고 넣은 주소는 https 로 본다
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`;
  let u: URL;
  try {
    u = new URL(withScheme);
  } catch {
    return reject("INVALID");
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return reject("PROTOCOL");
  if (u.username || u.password) return reject("CREDENTIALS");
  if (isNonPublicHost(u.hostname)) return reject("PRIVATE");
  return { ok: true, url: u.toString() };
}

const TRACKING_PARAM = /^(utm_[a-z]+|fbclid|gclid|igshid|si|ref_src|mc_cid|mc_eid)$/i;

/**
 * 출처 중복 판단용 열쇠 — 호스트(www. 제외·소문자) + 경로(끝 / 제외) + 추적용이 아닌 검색어(정렬).
 * #조각·추적용 매개변수·http/https 차이는 같은 출처로 본다.
 */
export function sourceKey(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  const host = u.hostname.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
  const path = u.pathname.replace(/\/+$/, "") || "/";
  const params = [...u.searchParams.entries()].filter(([k]) => !TRACKING_PARAM.test(k)).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const query = params.length ? `?${params.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&")}` : "";
  return `${host}${path}${query}`;
}

/** 표시용 주소 — #조각·추적용 매개변수를 뺀다 */
export function displayUrl(raw: string): string {
  try {
    const u = new URL(raw.trim());
    u.hash = "";
    for (const k of [...u.searchParams.keys()]) if (TRACKING_PARAM.test(k)) u.searchParams.delete(k);
    return u.toString();
  } catch {
    return raw.trim();
  }
}

/** 표시용 도메인 (www. 제외) */
export function domainOf(raw: string): string {
  try {
    return new URL(raw.trim()).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}
