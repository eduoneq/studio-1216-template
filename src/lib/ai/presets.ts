/**
 * S12-F05 버튼형 질의(프리셋) — "비용상 버튼형 가능". 화면 이름은 '추천 질문'.
 * 자주 묻는 질문을 버튼으로 제공해 질문 품질을 고르게 하고, 같은 전사문에 대한 반복 질문은 이전 답을 다시 쓴다.
 * question 문장은 화면 문구가 아니라 모델에 보내는 요청이라 '~해 주세요' 요청형을 그대로 둔다(바꾸면 모델 입력과 이전 답 재사용 기준이 달라진다).
 * label·description 은 질문하기 패널의 칩과 칩 설명(title)에 그대로 보인다. question 은 모델에 보내는 문장이다.
 * demoKeywords 는 데모 제공자(규칙 기반 검색)가 쓰는 단서 낱말이다.
 */

export type QaPresetIcon = "target" | "hash" | "rocket" | "alert" | "search" | "quote";

export interface QaPreset {
  key: string;
  label: string;
  description: string;
  /** 실제로 모델에 보내는 질문 */
  question: string;
  icon: QaPresetIcon;
  demoKeywords: string[];
}

export const QA_PRESETS: QaPreset[] = [
  {
    key: "claims",
    label: "핵심 주장과 근거",
    description: "인터뷰이가 강조한 주장과 그 주장을 받친 사례",
    question: "인터뷰이의 핵심 주장은 무엇이고, 각각 어떤 근거나 사례를 들었나요?",
    icon: "target",
    demoKeywords: ["생각", "중요", "핵심", "이유", "때문", "결국", "가장"],
  },
  {
    key: "numbers",
    label: "언급된 숫자·지표",
    description: "규모·비율·금액·기간 같은 수치와 그 뜻",
    question: "인터뷰에서 언급된 숫자와 지표(규모, 비율, 금액, 기간 등)를 모두 찾아 무엇에 대한 수치인지 정리해 주세요.",
    icon: "hash",
    demoKeywords: ["퍼센트", "%", "명", "곳", "원", "억", "만", "년", "개월", "배"],
  },
  {
    key: "plans",
    label: "앞으로의 계획·목표",
    description: "앞으로 하려는 일과 시점",
    question: "인터뷰이가 말한 앞으로의 계획과 목표는 무엇인가요? 시점이 언급되었다면 함께 알려 주세요.",
    icon: "rocket",
    demoKeywords: ["계획", "목표", "앞으로", "예정", "준비", "내년", "확장", "진출"],
  },
  {
    key: "challenges",
    label: "어려움·문제점",
    description: "겪은 어려움과 대응 방법",
    question: "인터뷰이가 겪었거나 겪고 있는 어려움과 문제점은 무엇이고, 어떻게 대응했나요?",
    icon: "alert",
    demoKeywords: ["어려", "문제", "힘들", "고민", "실패", "부족", "위기", "걱정"],
  },
  {
    key: "followups",
    label: "다시 확인할 발언",
    description: "근거 없는 수치, 모호한 표현, 앞뒤가 다른 말",
    question:
      "사실 확인이나 추가 설명이 필요해 보이는 발언(출처가 없는 수치, 모호한 표현, 앞뒤가 다른 내용)을 찾아 무엇을 확인해야 하는지 알려 주세요.",
    icon: "search",
    demoKeywords: ["정도", "아마", "것 같", "쯤", "대략", "거의", "약"],
  },
  {
    key: "anecdotes",
    label: "인상적인 일화",
    description: "기사·콘텐츠에 쓰기 좋은 생생한 장면과 말",
    question: "기사나 콘텐츠에 인용하기 좋은 인상적인 일화와 생생한 발언을 골라 주세요.",
    icon: "quote",
    demoKeywords: ["처음", "기억", "때", "순간", "그날", "직접", "예전"],
  },
];

const BY_KEY = new Map(QA_PRESETS.map((p) => [p.key, p]));

export function getPreset(key: string | null | undefined): QaPreset | undefined {
  return key ? BY_KEY.get(key) : undefined;
}

/** API 로 내보내는 형태(데모 단서 제외) */
export type QaPresetDTO = Omit<QaPreset, "demoKeywords">;

export function toPresetDTO(p: QaPreset): QaPresetDTO {
  const { demoKeywords: _k, ...rest } = p;
  return rest;
}
