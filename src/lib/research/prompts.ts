/**
 * 사전 리서치 프롬프트 — 수집 호출(웹 검색·페이지 읽기)과 정리 호출(구조화 출력), 질문지만 다시 만드는 호출.
 * 시스템 프롬프트에는 요청마다 바뀌는 값(날짜·이름)을 넣지 않는다(프롬프트 캐시 유지).
 * 담당자 입력과 공개자료 본문은 보내기 전에 연락처·이메일을 가린다(redactContacts).
 */
import type { ResearchInput, ResearchReport, ResearchSource } from "@/lib/types";
import { RESEARCH_MAX_FETCHES, RESEARCH_MAX_SEARCHES, STAGE_LABEL, redactContacts } from "./shared";

const PRIVACY_RULES = `- 집 주소, 가족, 건강, 사생활, 개인 연락처(전화번호·개인 이메일), 주민번호 같은 개인 정보는 찾지도 쓰지도 않습니다. 공개된 가게·회사 대표 연락처도 옮기지 않습니다.
- 입력에 "(연락처 가림)" "(이메일 가림)"이 있으면 그 자리에 있던 정보는 일부러 뺀 것입니다. 되살리거나 찾지 않습니다.`;

export const COLLECT_SYSTEM_PROMPT = `당신은 인터뷰 콘텐츠 제작팀의 사전 인터뷰 리서처입니다. 담당자가 알려 준 출연자에 대해 공개된 웹 자료를 찾고 읽어, 인터뷰 준비에 쓸 조사 메모를 씁니다.

찾는 것
- 출연자의 직업·하는 일·가게나 회사·활동 이력·수상·언론 보도·공개 인터뷰에서 한 말·최근 소식처럼 공개된 직업·활동 정보만 찾습니다.
- 출연자의 공개 링크가 있으면 먼저 읽습니다. 그다음 웹 검색으로 보충합니다.
- 담당자가 직접 넣은 공개자료가 함께 오면 그 내용은 이미 있는 것이니, 웹에서는 그 밖의 내용과 그 내용을 뒷받침하는 자료를 찾습니다.
- 공식 출처(본인·가게·회사의 홈페이지, 공식 SNS, 언론 기사, 공공기관 자료)를 먼저 씁니다. 블로그·커뮤니티 글은 보조로만 씁니다.

지키는 것
${PRIVACY_RULES}
- 이름이 같은 다른 사람(동명이인)일 수 있으면 소속·지역·분야가 맞는지 확인하고, 확실하지 않으면 "동명이인일 수 있음"이라고 적습니다.
- 날짜가 있는 사실은 날짜를 함께 적습니다(예: 2025년 3월). 오래된 정보는 오래됐다고 적습니다.
- 찾은 자료에 없는 내용은 지어내지 않습니다. 추측은 추측이라고 적습니다. 찾지 못했으면 찾지 못했다고 적습니다.

쓰는 법
- 한국어로 씁니다.
- 웹 검색은 최대 ${RESEARCH_MAX_SEARCHES}번, 페이지 읽기는 최대 ${RESEARCH_MAX_FETCHES}번까지 쓸 수 있습니다. 꼭 필요한 만큼만 씁니다.
- 마지막에 조사 메모를 항목별로 짧게 정리합니다: 걸어온 길(시기별), 확인된 사실, 최근 소식, 공개된 말, 인터뷰에서 물어볼 만한 점, 확인이 필요한 점.`;

const QUESTION_RULES = `질문지(questions)
- stage 는 intro(${STAGE_LABEL.intro}) · growth(${STAGE_LABEL.growth}) · crisis(${STAGE_LABEL.crisis}) · present(${STAGE_LABEL.present}) · advice(${STAGE_LABEL.advice}) 중 하나입니다. 이 순서로 흐르게 짭니다.
- question 은 장면을 떠올리게 하는 열린 질문 한 문장입니다. 해요체로 씁니다. 예/아니오로 끝나는 질문, 두 가지를 한꺼번에 묻는 질문은 피합니다.
  예: "회사에 다니던 시절, 처음으로 '내 가게'를 떠올린 날은 어떤 날이었나요?"
  예: "가장 힘들었을 때, 나를 다시 일으켜 세운 건 무엇이었나요?"
  예: "3년 전, 버스에서 사표를 쓰던 나에게 한마디 해 줄 수 있다면요?"
- basis 에는 그 질문을 떠올린 근거를 한 줄(12~30자)로 씁니다. 출처 번호는 basis 에 쓰지 말고 sources 에 적습니다.
  · 공개자료에서 온 근거면 basisFrom 을 "source" 로 하고 그 자료 번호를 sources 에 적습니다(예: basis "2023년 12평 개업", sources [1]).
  · 신청서(출연자 정보의 주제·하고 싶은 이야기 등)에서 온 근거면 basisFrom 을 "application" 으로 하고 sources 는 비웁니다(예: basis "퇴사 후 창업").
- 확인이 필요한 내용은 단정하지 말고 확인하는 질문으로 묻습니다.`;

export const ORGANIZE_SYSTEM_PROMPT = `당신은 인터뷰 콘텐츠 제작팀의 편집자입니다. 번호가 붙은 공개자료(담당자가 직접 넣은 자료와 웹 검색 결과)와 리서처 메모로 리서치 리포트와 질문지 초안을 만듭니다. 담당자가 출처와 대조해 승인한 뒤 씁니다.

지켜야 할 원칙
- 한국어로 씁니다.
- 사실을 담은 문장(요약 문장·타임라인·확인된 사실)에는 그 내용이 나온 공개자료 번호를 sources 에 적습니다. <sources> 에 있는 번호만 씁니다.
- 출처가 없거나 출처끼리 다르거나 동명이인일 수 있는 내용은 사실 칸에 쓰지 말고 uncertain(확인 필요)에 이유와 함께 씁니다.
- 공개자료와 메모에 없는 사실·숫자·이름을 더하지 않습니다.
${PRIVACY_RULES}

리포트(report)
- summary: 출연자를 소개하는 요약 문단을 3~5문장으로 나눠 씁니다. 문장마다 그 문장의 출처 번호를 적습니다.
- timeline: 시기와 그때 있었던 일. period 는 짧게(예: "2023", "2025.4", "2025 가을", "~2022"), 시간 순서로.
- facts: 확인된 사실 3~8개. 짧은 한 문장씩.
- angles: 이번 인터뷰에서 파고들 이야기 3~5개(인터뷰 포인트).
- toConfirm: 촬영 전에 출연자에게 확인할 것 2~5개. 공개해도 되는 범위(매출·비용 같은 숫자), 상호·얼굴·다른 사람의 노출 동의처럼 물어봐야 하는 것.
- uncertain: 확인이 필요한 내용과 이유.

${QUESTION_RULES}`;

export const QUESTIONS_SYSTEM_PROMPT = `당신은 인터뷰 콘텐츠 제작팀의 편집자입니다. 담당자가 승인 전 검토 중인 리서치 리포트와 번호가 붙은 공개자료, 신청서(출연자 정보)로 촬영 인터뷰 질문지 초안을 만듭니다.

지켜야 할 원칙
- 한국어로 씁니다.
- 리포트·공개자료·신청서에 없는 사실을 질문에 넣어 단정하지 않습니다.
${PRIVACY_RULES}

${QUESTION_RULES}`;

/** 신청서(출연자 정보) — 사람이 읽는 목록. 연락처·이메일 칸은 없고, 섞여 들어온 연락처는 가린다 */
export function renderInput(input: ResearchInput, projectTitle: string): string {
  return redactContacts(
    [
      `인터뷰 제목: ${projectTitle}`,
      input.name ? `출연자 이름: ${input.name}` : null,
      input.organization ? `소속(가게·회사·단체): ${input.organization}` : null,
      input.field ? `하는 일·분야: ${input.field}` : null,
      `인터뷰 주제: ${input.topic}`,
      input.story ? `하고 싶은 이야기: ${input.story}` : null,
      input.curious ? `담당자가 더 알고 싶은 점: ${input.curious}` : null,
      input.urls.length ? `공개 링크:\n${input.urls.map((u) => `- ${u}`).join("\n")}` : null,
    ]
      .filter(Boolean)
      .join("\n"),
  );
}

const MANUAL_PREVIEW_CHARS = 400;

/** 수집 호출에 덧붙이는 직접 넣은 자료 요약 (번호는 정리 단계에서 다시 매긴다) */
function renderManualPreview(manual: readonly ResearchSource[]): string {
  return manual
    .map((s) => {
      const body = Array.from(s.body.replace(/\s+/g, " ").trim());
      const preview = body.length > MANUAL_PREVIEW_CHARS ? `${body.slice(0, MANUAL_PREVIEW_CHARS).join("")}…` : body.join("");
      return `- ${s.title}${s.url ? ` (${s.url})` : ""}${preview ? `: ${preview}` : ""}`;
    })
    .join("\n");
}

export function buildCollectMessage(input: ResearchInput, projectTitle: string, manual: readonly ResearchSource[] = []): string {
  return [
    "<application>",
    renderInput(input, projectTitle),
    "</application>",
    ...(manual.length ? ["", "<provided_materials>", redactContacts(renderManualPreview(manual)), "</provided_materials>"] : []),
    "",
    input.urls.length
      ? "위 출연자에 대해 조사해 주세요. 공개 링크를 먼저 읽고(web_fetch), 웹 검색(web_search)으로 보충한 뒤 조사 메모를 써 주세요."
      : "위 출연자에 대해 웹 검색(web_search)으로 조사하고 조사 메모를 써 주세요.",
  ].join("\n");
}

export function buildOrganizeMessage(input: ResearchInput, projectTitle: string, notes: string, sourcesText: string): string {
  return [
    "<application>",
    renderInput(input, projectTitle),
    "</application>",
    "",
    "<notes>",
    notes ? redactContacts(notes) : "(리서처 메모 없음 — 웹 검색을 하지 않았어요)",
    "</notes>",
    "",
    "<sources>",
    redactContacts(sourcesText),
    "</sources>",
    "",
    `위 공개자료와 메모로 리포트(report)와 질문 ${input.questionCount}개(questions)를 만들어 주세요. sources 에는 <sources> 의 번호만 씁니다.`,
  ].join("\n");
}

/** 질문지만 다시 만들 때 넣는 리포트 (출처 번호 포함) */
export function renderReportForPrompt(r: ResearchReport): string {
  const refs = (nums: number[]) => (nums.length ? ` ${nums.map((n) => `[${n}]`).join("")}` : "");
  const parts: string[] = [];
  if (r.summary.length) parts.push(`요약: ${r.summary.map((s) => `${s.text}${refs(s.sources)}`).join(" ")}`);
  if (r.timeline.length) parts.push(`타임라인:\n${r.timeline.map((t) => `- ${t.period ? `${t.period} | ` : ""}${t.event}${refs(t.sources)}`).join("\n")}`);
  if (r.facts.length) parts.push(`확인된 사실:\n${r.facts.map((f) => `- ${f.text}${refs(f.sources)}`).join("\n")}`);
  if (r.angles.length) parts.push(`인터뷰 포인트:\n${r.angles.map((f) => `- ${f.text}${refs(f.sources)}`).join("\n")}`);
  if (r.toConfirm.length) parts.push(`출연자에게 확인할 것:\n${r.toConfirm.map((f) => `- ${f.text}`).join("\n")}`);
  if (r.uncertain.length) parts.push(`확인 필요:\n${r.uncertain.map((u) => `- ${u.text} (${u.reason})`).join("\n")}`);
  return parts.join("\n\n") || "(리포트 없음)";
}

export function buildQuestionsMessage(input: ResearchInput, projectTitle: string, reportText: string, sourcesText: string): string {
  return [
    "<application>",
    renderInput(input, projectTitle),
    "</application>",
    "",
    "<report>",
    redactContacts(reportText),
    "</report>",
    "",
    "<sources>",
    redactContacts(sourcesText),
    "</sources>",
    "",
    `위 리포트·공개자료·신청서로 질문 ${input.questionCount}개(questions)를 만들어 주세요. sources 에는 <sources> 의 번호만 씁니다.`,
  ].join("\n");
}
