import type { NormalizedSegment } from "@/lib/transcripts/repo";

/**
 * 데모 전사 — 실제 음성 인식이 아니다(구현 원칙: 화면에 '데모' 표시).
 * STT 계정·이용료가 정해지기 전에도 전사 이후 흐름(편집·AI 초안·근거 질의·보관)을 시연할 수 있게,
 * 파일 길이에 맞춰 예시 인터뷰 문장을 고르게 배치한다. 결과는 isDemo=true · source 'demo' 로 저장된다.
 */

export const DEMO_NOTICE = "※ 데모 결과예요 — 실제 받아쓰기가 아니에요.";

const LINES: Array<{ speaker: string; text: string }> = [
  { speaker: "인터뷰어", text: "오늘 시간 내 주셔서 감사합니다. 먼저 간단히 자기소개 부탁드립니다." },
  { speaker: "인터뷰이", text: "안녕하세요. 지역에서 작은 공방들과 함께 온라인 판매 플랫폼을 운영하고 있습니다." },
  { speaker: "인터뷰어", text: "이 일을 시작하게 된 계기가 궁금합니다." },
  { speaker: "인터뷰이", text: "오래된 공방들이 판로가 없어 문을 닫는 모습을 자주 봤어요. 그게 가장 큰 계기였습니다." },
  { speaker: "인터뷰어", text: "처음 1년 동안 가장 어려웠던 점은 무엇이었나요?" },
  { speaker: "인터뷰이", text: "자금보다 함께 일할 사람을 찾는 게 더 어려웠습니다. 결국 공방 사장님들의 추천으로 팀을 꾸렸어요." },
  { speaker: "인터뷰어", text: "운영하면서 가장 보람 있었던 순간은 언제였나요?" },
  { speaker: "인터뷰이", text: "폐업을 고민하던 공방이 다시 직원을 뽑았다는 소식을 들었을 때였습니다." },
  { speaker: "인터뷰어", text: "고객들은 어떤 점을 가장 좋아하나요?" },
  { speaker: "인터뷰이", text: "만든 사람의 이야기를 함께 볼 수 있다는 점을 좋아해 주세요. 재구매도 그래서 늘었습니다." },
  { speaker: "인터뷰어", text: "앞으로의 계획을 말씀해 주세요." },
  { speaker: "인터뷰이", text: "내년에는 해외 판매를 시작하려고 합니다. 일본과 대만의 편집숍과 이야기를 나누고 있어요." },
  { speaker: "인터뷰어", text: "비슷한 길을 준비하는 분들께 조언 한마디 부탁드립니다." },
  { speaker: "인터뷰이", text: "작게 시작해서 고객의 목소리를 자주 듣는 것, 그게 제일 중요하다고 생각합니다." },
  { speaker: "인터뷰어", text: "오늘 귀한 말씀 감사합니다." },
];

/** 파일 길이(ms)에 맞춘 데모 구간. 첫 문장은 항상 데모 안내문이다. */
export function buildDemoSegments(durationMs: number | null | undefined): NormalizedSegment[] {
  const total = durationMs && durationMs >= 1_000 ? durationMs : 30_000;
  const count = Math.max(2, Math.min(600, Math.round(total / 8_000)));
  const span = total / count;
  const gap = Math.min(250, span * 0.1);
  const out: NormalizedSegment[] = [];
  for (let i = 0; i < count; i += 1) {
    const startMs = Math.round(i * span);
    const endMs = Math.round(Math.min(total, (i + 1) * span - gap));
    if (i === 0) {
      out.push({ startMs, endMs, speaker: "안내", text: DEMO_NOTICE, confidence: null });
      continue;
    }
    const line = LINES[(i - 1) % LINES.length]!;
    out.push({ startMs, endMs, speaker: line.speaker, text: line.text, confidence: null });
  }
  return out;
}
