/**
 * Higgsfield 프롬프트 추천 (순수 함수 — DB 조회는 service.ts).
 *
 * - 이미지 모델은 영어 프롬프트를 가장 잘 따르므로 영어로 쓴다.
 * - 이미지 안에 글자가 생기지 않도록 한국어 원문(제목·발언)을 프롬프트에 넣지 않고,
 *   한국어 키워드(주제·태그·발언)를 상징 오브젝트(영어 묘사)로 바꾼다.
 * - 브랜드 스타일: 연한 회색 스튜디오 정물 + 보라 사물 하나(public/brand 커버와 같은 세계).
 */

export const BRAND_STYLE = "calm cinematic still life photograph, matte real materials, one violet accent in the exact color #7A3BFF, soft overcast daylight from the left, plain very light warm-grey studio background (#F5F5F5), gentle contact shadows, true colors, no glow, editorial, no text";
export const NO_TEXT = "no letters, no words, no numbers, no logos, no watermark";
export const MOTION_CORE = "slow cinematic push-in, subtle object motion, seamless loop";

export interface Motif {
  key: string;
  /** 추천 근거 표시용 한국어 이름 */
  label: string;
  keywords: string[];
  /** 영어 오브젝트 묘사 (관사 포함, 소문자 시작) */
  object: string;
}

export const MOTIFS: Motif[] = [
  {
    key: "global",
    label: "해외·글로벌",
    keywords: ["해외", "글로벌", "수출", "세계", "국제", "외국", "일본", "대만", "미국", "중국", "유럽", "동남아", "global"],
    object: "a small desk globe with a matte violet stand beside a folded paper map",
  },
  {
    key: "startup",
    label: "창업·도전",
    keywords: ["창업", "스타트업", "창립", "설립", "사업", "도전", "startup", "founder"],
    object: "a single violet paper boat resting on a small stack of plain notebooks",
  },
  {
    key: "growth",
    label: "성장·성과",
    keywords: ["성장", "매출", "성과", "확장", "재구매", "증가", "도약", "실적", "규모", "growth"],
    object: "three wooden blocks of rising height, the tallest one painted matte violet",
  },
  {
    key: "people",
    label: "사람·팀",
    keywords: ["사람", "채용", "동료", "인재", "직원", "구성원", "조직", "추천", "팀", "team"],
    object: "a few wooden chess pawns standing together, one of them matte violet",
  },
  {
    key: "craft",
    label: "공방·제작",
    keywords: ["공방", "수공예", "장인", "제작", "핸드메이드", "도자", "공예", "craft"],
    object: "a hand-thrown white ceramic vase beside a few wooden craft tools with violet handles",
  },
  {
    key: "tech",
    label: "기술·플랫폼",
    keywords: ["기술", "플랫폼", "온라인", "디지털", "데이터", "소프트웨어", "인공지능", "앱", "ai", "platform"],
    object: "a closed slim laptop with a single violet sticky note on its lid",
  },
  {
    key: "customer",
    label: "고객·판로",
    keywords: ["고객", "소비자", "판로", "판매", "구매", "쇼핑", "커머스", "입점", "편집숍", "customer"],
    object: "a white paper shopping bag tied with a violet ribbon",
  },
  { key: "finance", label: "자금·투자", keywords: ["자금", "투자", "금융", "펀딩", "예산", "수익", "비용", "돈", "funding"], object: "a small ceramic piggy bank glazed matte violet beside a short stack of coins" },
  { key: "education", label: "교육·배움", keywords: ["교육", "학교", "학생", "배움", "강의", "수업", "연구", "공부", "대학", "education"], object: "an open book with a violet ribbon bookmark" },
  { key: "health", label: "건강·돌봄", keywords: ["건강", "의료", "병원", "돌봄", "치료", "복지", "health"], object: "a white enamel mug and a folded violet wool blanket" },
  { key: "nature", label: "환경·지속가능", keywords: ["환경", "기후", "지속가능", "친환경", "자연", "에너지", "탄소", "climate"], object: "a small potted green plant in a matte violet ceramic pot" },
  { key: "culture", label: "문화·예술", keywords: ["문화", "예술", "음악", "디자인", "공연", "전시", "작가", "art"], object: "a small framed print leaning against the wall beside a violet paintbrush" },
  { key: "local", label: "지역·도시", keywords: ["지역", "마을", "도시", "로컬", "동네", "골목", "시장", "local"], object: "a miniature white paper house with a violet door" },
  { key: "future", label: "목표·미래", keywords: ["목표", "미래", "비전", "계획", "앞으로", "방향", "전략", "꿈", "vision"], object: "a brass compass resting on a violet notebook" },
  { key: "challenge", label: "어려움·극복", keywords: ["어려", "위기", "고민", "실패", "극복", "버티", "균형", "문제"], object: "a small stack of balanced smooth stones, the top one painted matte violet" },
  { key: "partnership", label: "협업·연결", keywords: ["협업", "파트너", "협력", "연결", "함께", "제휴", "네트워크", "소통", "partner"], object: "two ceramic mugs side by side, one matte violet and one white" },
];

/** 아무 주제도 찾지 못했을 때 — 인터뷰 자체를 상징 */
export const DEFAULT_MOTIF: Motif = {
  key: "interview",
  label: "인터뷰",
  keywords: [],
  object: "a studio podcast microphone with a violet foam windscreen beside a neat stack of printed interview notes",
};

export interface WeightedText {
  text: string | null | undefined;
  weight: number;
}

function keywordHits(text: string, keyword: string): number {
  if (/^[a-z]+$/i.test(keyword)) {
    const m = text.match(new RegExp(`\\b${keyword}\\b`, "gi"));
    return m ? m.length : 0;
  }
  let n = 0;
  let i = text.indexOf(keyword);
  while (i !== -1) {
    n += 1;
    i = text.indexOf(keyword, i + keyword.length);
  }
  return n;
}

/** 키워드가 한 번이라도 나온 오브젝트를 점수 높은 순으로 (동점이면 사전 순서 = 더 구체적인 주제 먼저) */
function scoreMotifs(sources: WeightedText[]): Motif[] {
  const texts = sources.filter((s) => s.text && s.text.trim()).map((s) => ({ text: s.text!.toLowerCase(), weight: s.weight }));
  return MOTIFS.map((m, order) => {
    let score = 0;
    for (const { text, weight } of texts) for (const k of m.keywords) score += keywordHits(text, k.toLowerCase()) * weight;
    return { m, score, order };
  })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .map((x) => x.m);
}

/** 가중치를 준 한국어 텍스트들에서 상징 오브젝트를 고른다 — 하나도 없으면 인터뷰 기본 오브젝트 */
export function pickMotifs(sources: WeightedText[], max = 2): Motif[] {
  const picked = scoreMotifs(sources).slice(0, Math.max(1, max));
  return picked.length ? picked : [DEFAULT_MOTIF];
}

/**
 * 단계별 선택: 앞 단계(예: 발언 문구)에서 찾으면 그것만 쓰고, 없을 때만 다음 단계(맥락 → 프로젝트 정보)로 넘어간다.
 * 프로젝트 전체 주제가 발언 자체의 주제를 덮지 않도록 한다 (예: "해외 판매…" → 지구본).
 */
export function pickMotifTiered(tiers: WeightedText[][]): Motif {
  for (const tier of tiers) {
    const found = scoreMotifs(tier)[0];
    if (found) return found;
  }
  return DEFAULT_MOTIF;
}

function sentence(s: string): string {
  const t = s.trim();
  return t ? t[0]!.toUpperCase() + t.slice(1) : t;
}

export interface PromptContext {
  title?: string | null;
  description?: string | null;
  interviewee?: string | null;
  tags?: string[];
  /** AI 초안 한 줄 요약 */
  headline?: string | null;
  /** AI 초안 주제 */
  topics?: string[];
}

export interface PromptSuggestion {
  prompt: string;
  motifs: string[];
  /** 한국어 추천 근거 */
  basedOn: string[];
}

function contextSources(ctx: PromptContext): { sources: WeightedText[]; basedOn: string[] } {
  const basedOn: string[] = [];
  const topics = (ctx.topics ?? []).map((t) => t.trim()).filter(Boolean);
  const tags = (ctx.tags ?? []).map((t) => t.trim()).filter(Boolean);
  if (topics.length) basedOn.push(`정리 주제: ${topics.slice(0, 5).join(" · ")}`);
  else if (ctx.headline?.trim()) basedOn.push("정리 한 줄 요약");
  if (tags.length) basedOn.push(`인터뷰 태그: ${tags.slice(0, 5).join(" · ")}`);
  if (ctx.title?.trim()) basedOn.push(`인터뷰 이름: ${ctx.title.trim()}`);
  return {
    basedOn,
    sources: [
      { text: topics.join(" "), weight: 3 },
      { text: tags.join(" "), weight: 3 },
      { text: ctx.headline, weight: 2 },
      { text: ctx.title, weight: 2 },
      { text: ctx.description, weight: 1 },
    ],
  };
}

/** 프로젝트 커버 (16:9) */
export function suggestCoverPrompt(ctx: PromptContext): PromptSuggestion {
  const { sources, basedOn } = contextSources(ctx);
  const motifs = pickMotifs(sources, 2);
  const subject = motifs.length > 1 ? `${sentence(motifs[0]!.object)}, next to ${motifs[1]!.object}` : sentence(motifs[0]!.object);
  const prompt = [
    "Editorial cover artwork for an interview story.",
    `${subject}.`,
    "Calm, thoughtful and optimistic mood, asymmetric composition with generous negative space.",
    `${BRAND_STYLE}, ${NO_TEXT}.`,
  ].join(" ");
  return { prompt, motifs: motifs.map((m) => m.key), basedOn: [...basedOn, `상징 오브젝트: ${motifs.map((m) => m.label).join(", ")}`] };
}

/** 핵심 발언 카드 배경 (4:5) — 발언 주제의 상징 오브젝트 + 위쪽에 글자를 올릴 넉넉한 여백 */
export function suggestQuoteCardPrompt(quote: { quote: string; context?: string | null } | null, ctx: PromptContext = {}): PromptSuggestion {
  const { sources } = contextSources(ctx);
  const motif = quote ? pickMotifTiered([[{ text: quote.quote, weight: 1 }], [{ text: quote.context, weight: 1 }], sources]) : pickMotifTiered([sources]);
  const prompt = [
    "Background image for an interview quote card.",
    `${sentence(motif.object)}, placed small in the lower right corner.`,
    "The upper two thirds of the frame is calm, empty, softly lit negative space reserved for overlay text.",
    "Minimal and quiet.",
    `${BRAND_STYLE}, ${NO_TEXT}.`,
  ].join(" ");
  return {
    prompt,
    motifs: [motif.key],
    basedOn: [quote ? "선택한 핵심 발언과 맥락" : "인터뷰 정보", `상징 오브젝트: ${motif.label}`, "위쪽 여백에 발언 문구를 올려요"],
  };
}

/** 채널 분위기 (channel-style.ts 의 소품 문장) — 없으면 꼬리를 붙이지 않는다 */
export interface ChannelTail {
  name: string;
  moodLabel: string;
  props: string;
}

function channelSentence(channel: ChannelTail | null | undefined): string | null {
  return channel ? `${sentence(channel.props)}.` : null;
}

function channelBasedOn(channel: ChannelTail | null | undefined): string[] {
  return channel ? [`채널: ${channel.name} (${channel.moodLabel})`] : [];
}

/** 핵심 발언 카드 세로판 배경 (9:16 — 스토리·숏폼 표지) */
export function suggestQuoteStoryPrompt(quote: { quote: string; context?: string | null } | null, ctx: PromptContext = {}, channel?: ChannelTail | null): PromptSuggestion {
  const { sources } = contextSources(ctx);
  const motif = quote ? pickMotifTiered([[{ text: quote.quote, weight: 1 }], [{ text: quote.context, weight: 1 }], sources]) : pickMotifTiered([sources]);
  const prompt = [
    "Vertical 9:16 background image for an interview quote story.",
    `${sentence(motif.object)}, placed small in the lower third of the frame.`,
    channelSentence(channel),
    "The upper two thirds of the frame is calm, empty, softly lit negative space reserved for overlay text.",
    "Minimal and quiet.",
    `${BRAND_STYLE}, ${NO_TEXT}.`,
  ]
    .filter(Boolean)
    .join(" ");
  return {
    prompt,
    motifs: [motif.key],
    basedOn: [quote ? "선택한 핵심 발언과 맥락" : "인터뷰 정보", `상징 오브젝트: ${motif.label}`, ...channelBasedOn(channel), "위쪽 여백에 발언 문구를 올려요"],
  };
}

/**
 * 숏폼 표지 (9:16) — 숏폼 제목·이유를 상징 오브젝트로 (한국어 원문은 넣지 않는다).
 * 제목 → 이유 → 인터뷰 정보 순서로 주제를 찾고, 위쪽은 제목·채널 이름을 올릴 여백으로 비운다.
 */
export function suggestShortformCoverPrompt(source: { title: string; reason?: string | null }, ctx: PromptContext = {}, channel?: ChannelTail | null): PromptSuggestion {
  const { sources } = contextSources(ctx);
  const motif = pickMotifTiered([[{ text: source.title, weight: 1 }], [{ text: source.reason, weight: 1 }], sources]);
  const prompt = [
    "Vertical 9:16 cover image for a short-form interview video.",
    `${sentence(motif.object)}, placed in the lower third of the frame, slightly right of center.`,
    channelSentence(channel),
    "The upper half of the frame is calm, empty, softly lit negative space reserved for an overlay title.",
    "Bold but quiet, one clear subject.",
    `${BRAND_STYLE}, ${NO_TEXT}.`,
  ]
    .filter(Boolean)
    .join(" ");
  return {
    prompt,
    motifs: [motif.key],
    basedOn: ["숏폼 제목과 이유", `상징 오브젝트: ${motif.label}`, ...channelBasedOn(channel), "위쪽 여백에 제목·채널 이름을 올려요"],
  };
}

/**
 * 인터뷰 기사 대표 이미지 (16:9 · 1:1) — 기사 제목·부제의 상징 오브젝트, 글자를 얹지 않는 깨끗한 사진.
 * 가운데 구도로 만들어 두 크기 모두 자연스럽게 잘린다.
 */
export function suggestArticleHeroPrompt(source: { title: string; subtitle?: string | null }, ctx: PromptContext = {}, channel?: ChannelTail | null): PromptSuggestion {
  const { sources } = contextSources(ctx);
  const motif = pickMotifTiered([[{ text: source.title, weight: 1 }], [{ text: source.subtitle, weight: 1 }], sources]);
  const prompt = [
    "Editorial hero image for an interview article.",
    `${sentence(motif.object)}, near the center of the frame with generous space on every side so it crops well to both wide and square formats.`,
    channelSentence(channel),
    "Calm, thoughtful and optimistic mood, clean composition with generous negative space, no overlay.",
    `${BRAND_STYLE}, ${NO_TEXT}.`,
  ]
    .filter(Boolean)
    .join(" ");
  return {
    prompt,
    motifs: [motif.key],
    basedOn: ["기사 제목과 부제", `상징 오브젝트: ${motif.label}`, ...channelBasedOn(channel), "글자를 얹지 않는 대표 이미지"],
  };
}

/** 모션 클립 (이미지 → 영상). 세로(9:16) 원본이면 세로 클립이 된다 */
export function suggestMotionPrompt(opts: { vertical?: boolean } = {}): PromptSuggestion {
  const prompt = `${sentence(MOTION_CORE)}. Gentle shifting soft light. Keep the composition, colors and background unchanged${opts.vertical ? ", keep the vertical 9:16 frame" : ""}. No text, no new objects, no camera shake.`;
  return { prompt, motifs: [], basedOn: ["원본 이미지의 구도·색을 유지하는 느린 카메라 이동", ...(opts.vertical ? ["세로(9:16) 원본 — 세로 클립"] : [])] };
}

/** 한글이 섞였는지 (프롬프트 품질 점검용) */
export function containsHangul(s: string): boolean {
  return /[ᄀ-ᇿ㄰-㆏가-힯]/.test(s);
}
