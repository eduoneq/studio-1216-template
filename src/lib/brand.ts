/**
 * 브랜드 비주얼 — Higgsfield 로 만든 인터뷰 스튜디오 사물 사진(public/brand/covers).
 * 연한 회색 스튜디오 배경에 사물 하나, 보라(#7A3BFF) 한 점. 글자·로고 없음.
 * scripts/build-brand-assets.mjs 가 원본을 웹용 WebP(md 720 · lg 1600)로 바꾸고 생성 프롬프트를 manifest.json 에 남긴다.
 */

export interface BrandCover {
  key: string;
  label: string;
  /** 생성 모델(Higgsfield 기록) */
  model: string;
}

export const BRAND_COVERS: BrandCover[] = [
  { key: "mic", label: "마이크와 원고", model: "GPT Image 2.6" },
  { key: "quotes", label: "따옴표", model: "GPT Image 2.6" },
  { key: "headphones", label: "헤드폰", model: "GPT Image 2.6" },
  { key: "script", label: "원고 묶음", model: "GPT Image 2.6" },
  { key: "recorder", label: "녹음기", model: "GPT Image 2.6" },
  { key: "chairs", label: "마주 앉은 의자", model: "GPT Image 2.6" },
  { key: "mugs", label: "두 잔", model: "GPT Image 2.6" },
  { key: "pencil", label: "교정 연필", model: "GPT Image 2.6" },
];

/**
 * 예전(코발트 블루) 커버 키 → 지금의 커버. 이미 저장된 프로젝트의 coverPreset 도 그대로 보이게 한다.
 */
const LEGACY_COVER_KEYS: Record<string, string> = {
  layers: "script",
  cards: "mugs",
  stamp: "pencil",
  keycap: "recorder",
  papers: "script",
  key: "headphones",
  servers: "recorder",
  blocks: "chairs",
  ring: "quotes",
  "ring-sky": "quotes",
  "desk-writing": "pencil",
  "desk-folder": "script",
  "desk-bright": "mic",
};

const COVER_KEYS = new Set(BRAND_COVERS.map((c) => c.key));

/** 지금 쓰는 커버 키로 (예전 키는 바꿔 준다) */
export function canonicalCoverKey(key: string): string {
  return LEGACY_COVER_KEYS[key] ?? key;
}

export function isBrandCoverKey(key: unknown): key is string {
  return typeof key === "string" && (COVER_KEYS.has(key) || key in LEGACY_COVER_KEYS);
}

export function brandCoverUrl(key: string, size: "md" | "lg" = "md"): string {
  return `/brand/covers/${canonicalCoverKey(key)}-${size}.webp`;
}

/** 기본 커버 후보 — 8장 모두 인터뷰 사물이라 전부 쓴다 */
export const DEFAULT_COVER_POOL = ["mic", "quotes", "headphones", "script", "recorder", "chairs", "mugs", "pencil"] as const;

/** 프로젝트 id 로 결정되는 기본 커버(같은 프로젝트는 항상 같은 이미지) */
export function defaultCoverKey(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return DEFAULT_COVER_POOL[h % DEFAULT_COVER_POOL.length]!;
}

/** 빈 화면·안내에 쓰는 사물 (녹음·전사문·정리·내보내기) */
export const EMPTY_ART = {
  recording: "/brand/covers/mic-md.webp",
  transcript: "/brand/covers/pencil-md.webp",
  summary: "/brand/covers/quotes-md.webp",
  export: "/brand/covers/script-md.webp",
  interviews: "/brand/covers/chairs-md.webp",
  intake: "/brand/covers/mugs-md.webp",
} as const;
