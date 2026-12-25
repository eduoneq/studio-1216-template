/**
 * 채널(인터뷰 시리즈)별 비주얼 스타일 — 서버·클라이언트 공용 순수 모듈.
 *
 * 채널마다 (1) 프롬프트 꼬리(분위기·소품) 와 (2) 기본 브랜드 사진을 둔다.
 * 소품 문장은 public/brand/manifest.json 레시피와 같은 구조(사물 → 보라 한 점 → 연회색 스튜디오)를 따르고,
 * 색·조명·배경은 prompts.ts 의 BRAND_STYLE 이 붙인다(여기서는 소품만 고른다).
 *
 * 채널 표(channels — 이름·slug·문의 메일, 설정 › 채널)가 정본이다. 여기 CHANNEL_STYLES 는 slug 로 맞추는 비주얼 레시피(소품·사진)일 뿐이고,
 * 화면·카드에 쓰는 이름은 styleForChannel 이 표의 이름으로 바꿔 돌려준다. 레시피가 없는 채널(설정에서 새로 더한 채널)은 이름만 쓴다.
 * 서버에서 표를 읽는 쪽은 channels.ts(server-only).
 */

export type ChannelSlug = "hagojob" | "booktalk" | "woorijip";

export interface ChannelStyle {
  slug: ChannelSlug;
  /** 화면·카드에 쓰는 채널 이름 (글자로만 — 로고를 만들지 않는다) */
  name: string;
  /** 이름 별칭 (띄어쓰기·영문 표기) */
  aliases: string[];
  /** 추천 근거에 보여 줄 한국어 설명 */
  moodLabel: string;
  /** 프롬프트 꼬리 — 채널 분위기의 소품 (영어, 관사 포함) */
  props: string;
  /** 기본 브랜드 사진: public/brand/channels/<photoKey>-{md,lg}.webp */
  photoKey: string;
  /** 채널 사진 파일이 없을 때 대신 쓸 기존 브랜드 사진(public/brand/covers 8장 중 하나) */
  fallbackCoverKey: string;
}

export const CHANNEL_STYLES: ChannelStyle[] = [
  {
    slug: "hagojob",
    name: "하고잡",
    aliases: ["하고 잡", "hagojob", "hago-job"],
    moodLabel: "일·창업 소품",
    props: "small-business work props nearby: a neatly folded canvas work apron, a small plain wooden crate and a brass counter bell, with only one of them in matte violet",
    photoKey: "hagojob",
    fallbackCoverKey: "chairs",
  },
  {
    slug: "booktalk",
    name: "북톡",
    aliases: ["북 톡", "booktalk", "book-talk", "book talk"],
    moodLabel: "책·책갈피",
    props: "quiet reading props nearby: a short stack of plain cloth-bound books with blank spines and a ribbon bookmark, with only the bookmark in matte violet",
    photoKey: "booktalk",
    fallbackCoverKey: "script",
  },
  {
    slug: "woorijip",
    name: "우리집인테리어",
    aliases: ["우리집 인테리어", "우리 집 인테리어", "woorijip", "woorijip-interior"],
    moodLabel: "집·가구 소품",
    props: "calm home interior props nearby: a low light-oak stool, a folded natural linen throw and a small ceramic vase with one green branch, with only the vase in matte violet",
    photoKey: "woorijip",
    fallbackCoverKey: "mugs",
  },
];

/**
 * 이 저장소에 실제로 들어 있는 채널 사진 (public/brand/channels).
 * 파일을 더하거나 뺄 때 이 목록도 함께 고친다 — 없는 채널은 fallbackCoverKey 의 기존 브랜드 사진을 쓴다.
 */
export const CHANNEL_PHOTO_KEYS: ReadonlySet<string> = new Set(["hagojob", "booktalk", "woorijip"]);

function normalize(v: string): string {
  return v.normalize("NFC").trim().toLowerCase().replace(/[\s_]+/g, "");
}

/** 채널 슬러그 또는 이름(레시피의 이름·별칭) → 레시피. 모르는 채널·빈 값이면 null. 화면·카드의 이름은 styleForChannel 로 표의 이름을 쓴다 */
export function channelStyleFor(channelSlugOrName: string | null | undefined): ChannelStyle | null {
  if (!channelSlugOrName) return null;
  const key = normalize(channelSlugOrName);
  if (!key) return null;
  return CHANNEL_STYLES.find((c) => normalize(c.slug) === key || normalize(c.name) === key || c.aliases.some((a) => normalize(a) === key)) ?? null;
}

/** 채널 표의 한 줄(slug·이름) → 레시피. 이름은 표의 이름으로 바꾼다. 레시피가 없으면 null */
export function styleForChannel(channel: { slug: string; name: string } | null | undefined): ChannelStyle | null {
  if (!channel) return null;
  const recipe = CHANNEL_STYLES.find((c) => c.slug === channel.slug.trim().toLowerCase()) ?? null;
  return recipe ? { ...recipe, name: channel.name.trim() || recipe.name } : null;
}

/** 이름·slug·레시피 별칭으로 채널 표에서 찾는다 (예전 생성 기록의 채널 값·직접 적은 이름을 표의 채널로 맞출 때) */
export function matchChannel<T extends { slug: string; name: string }>(channels: readonly T[], slugOrName: string | null | undefined): T | null {
  if (!slugOrName) return null;
  const key = normalize(slugOrName);
  if (!key) return null;
  const recipe = channelStyleFor(slugOrName);
  return channels.find((c) => normalize(c.slug) === key || normalize(c.name) === key) ?? (recipe ? channels.find((c) => c.slug === recipe.slug) : undefined) ?? null;
}

export interface ChannelPhoto {
  url: string;
  /** 채널 사진을 불러오지 못하면 쓸 기존 브랜드 사진 */
  fallbackUrl: string;
  /** 채널 사진 파일이 없어 기존 브랜드 사진으로 대신했는지 */
  fallback: boolean;
  label: string;
}

/**
 * 채널의 기본 브랜드 사진. 채널 사진이 없으면(목록에 없음) 기존 8장 중 지정한 사진으로 대신한다.
 * 화면에서는 이미지 onError 때 fallbackUrl 로 한 번 더 바꾼다(배포에서 파일이 빠졌을 때).
 */
export function channelPhoto(style: ChannelStyle, size: "md" | "lg" = "md", available: ReadonlySet<string> = CHANNEL_PHOTO_KEYS): ChannelPhoto {
  const fallbackUrl = `/brand/covers/${style.fallbackCoverKey}-${size}.webp`;
  if (!available.has(style.photoKey)) return { url: fallbackUrl, fallbackUrl, fallback: true, label: `${style.name} 기본 사진` };
  return { url: `/brand/channels/${style.photoKey}-${size}.webp`, fallbackUrl, fallback: false, label: `${style.name} 채널 사진` };
}
