/**
 * 공개 링크(웹사이트·유튜브·인스타그램) 정리 — 한 줄에 하나.
 * 브라우저·서버 모두에서 쓴다(서버 전용 모듈을 가져오지 않는다).
 */

export const MAX_LINKS = 10;
export const MAX_LINK_LENGTH = 500;

export class LinkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LinkError";
  }
}

const DOMAIN_LIKE = /^(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}(?:[/?#]\S*)?$/i;

/** 한 줄을 https 주소로 맞춘다. 주소가 아니면 LinkError */
function normalizeOne(raw: string): string {
  const line = raw.trim();
  if (line.length > MAX_LINK_LENGTH) throw new LinkError(`링크 한 줄은 ${MAX_LINK_LENGTH}자까지 적을 수 있어요.`);
  let candidate = line;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(candidate)) {
    if (!DOMAIN_LIKE.test(candidate)) throw new LinkError("링크는 주소로 적어 주세요(예: https://instagram.com/아이디).");
    candidate = `https://${candidate}`;
  }
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    throw new LinkError("링크는 주소로 적어 주세요(예: https://instagram.com/아이디).");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new LinkError("링크는 http:// 또는 https:// 로 시작하는 주소만 적을 수 있어요.");
  if (!url.hostname.includes(".")) throw new LinkError("링크는 주소로 적어 주세요(예: https://instagram.com/아이디).");
  return url.toString();
}

/** 여러 줄 글 또는 배열 → 빈 줄·중복을 뺀 주소 목록 */
export function normalizeLinks(input: string | readonly string[] | null | undefined): string[] {
  if (input === null || input === undefined) return [];
  const lines = (typeof input === "string" ? input.split(/\r?\n/) : input.flatMap((v) => String(v).split(/\r?\n/))).map((l) => l.trim()).filter(Boolean);
  const out: string[] = [];
  for (const line of lines) {
    const url = normalizeOne(line);
    if (!out.includes(url)) out.push(url);
  }
  if (out.length > MAX_LINKS) throw new LinkError(`링크는 ${MAX_LINKS}개까지 적을 수 있어요.`);
  return out;
}

/** 화면에서 누를 수 있게 둘 주소인지(http·https 만) */
export function isSafeHref(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

/** 고칠 수 있는 칸에 넣을 여러 줄 글 */
export function linksToText(links: readonly string[]): string {
  return links.join("\n");
}
