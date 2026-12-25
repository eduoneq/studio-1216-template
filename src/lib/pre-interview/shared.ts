/**
 * 사전 인터뷰 — 서버·화면이 같이 쓰는 순수 규칙(예상 시간, 질문 순서, 꼬리 질문 끼우기, 문구, 원문 대조, 연락처 가리기).
 * DB·네트워크를 쓰지 않는다(단위 테스트 대상).
 */
import { replaceContacts } from "@/lib/privacy/contacts";
import { particle } from "@/lib/format";
import type { PreChannel, PreInterviewNoteContent, PreItemDTO, PreStageKey } from "@/lib/types";

// ───────────────────────── 예상 시간 ─────────────────────────

/** 질문 하나에 어림잡는 시간(분) */
export const MINUTES_PER_QUESTION = 2;

/** 예상 시간 = 질문 수 × 2분을 5분 단위로 올림 (최소 5분). 7개 → 15분, 10개 → 20분 */
export function estimateMinutes(questionCount: number): number {
  const raw = Math.max(0, Math.round(questionCount)) * MINUTES_PER_QUESTION;
  return Math.max(5, Math.ceil(raw / 5) * 5);
}

// ───────────────────────── 질문 칸 ─────────────────────────

export const CONFIRM_STEP = "confirm";

export function scriptKey(questionId: string): string {
  return `q:${questionId}`;
}

export function followupKey(answerId: string): string {
  return `f:${answerId}`;
}

export function parseItemKey(key: string): { kind: "script"; questionId: string } | { kind: "followup"; followupId: string } | null {
  const m = /^(q|f):([A-Za-z0-9_-]{1,64})$/.exec(key);
  if (!m) return null;
  return m[1] === "q" ? { kind: "script", questionId: m[2]! } : { kind: "followup", followupId: m[2]! };
}

export interface QuestionLike {
  id: string;
  prompt: string;
  position: number;
}

export interface AnswerLike {
  id: string;
  kind: "script" | "followup";
  questionId: string | null;
  prompt: string;
  answerText: string | null;
  skipped: boolean;
  speechStatus: "done" | "failed" | null;
  answerUpdatedAt: number | null;
  createdAt: number;
}

/**
 * 질문 순서대로 칸을 만든다 — 질문마다 [질문, 그 질문의 꼬리 질문들(만든 순서)].
 * 꼬리 질문은 부모 질문 바로 아래에 오고 번호는 부모 번호를 쓴다.
 */
export function buildItems(questions: QuestionLike[], answers: AnswerLike[]): PreItemDTO[] {
  const out: PreItemDTO[] = [];
  const sorted = [...questions].sort((a, b) => a.position - b.position);
  sorted.forEach((q, i) => {
    const own = answers.find((a) => a.kind === "script" && a.questionId === q.id);
    out.push({
      key: scriptKey(q.id),
      kind: "script",
      questionId: q.id,
      followupId: null,
      number: i + 1,
      prompt: q.prompt,
      answer: own?.answerText ?? "",
      skipped: own?.skipped ?? false,
      speech: own?.speechStatus ?? null,
      updatedAt: own?.answerUpdatedAt ?? null,
    });
    const follows = answers.filter((a) => a.kind === "followup" && a.questionId === q.id).sort((a, b) => a.createdAt - b.createdAt);
    for (const f of follows) {
      out.push({
        key: followupKey(f.id),
        kind: "followup",
        questionId: q.id,
        followupId: f.id,
        number: i + 1,
        prompt: f.prompt,
        answer: f.answerText ?? "",
        skipped: f.skipped,
        speech: f.speechStatus,
        updatedAt: f.answerUpdatedAt,
      });
    }
  });
  return out;
}

export function hasAnswer(item: Pick<PreItemDTO, "answer">): boolean {
  return item.answer.trim().length > 0;
}

/** 답변 현황 — 답한 칸 / 전체 칸 (꼬리 질문 포함), 꼬리 질문 수 */
export function progressOf(items: PreItemDTO[]): { answered: number; total: number; followups: number } {
  return {
    answered: items.filter(hasAnswer).length,
    total: items.length,
    followups: items.filter((i) => i.kind === "followup").length,
  };
}

// ───────────────────────── AI 꼬리 질문 ─────────────────────────

/** 꼬리 질문을 만들 만큼 충분한 답 — 공백을 하나로 줄인 길이 기준 */
export const FOLLOWUP_MIN_CHARS = 40;

export function isAnswerSufficient(text: string | null | undefined): boolean {
  return (text ?? "").replace(/\s+/g, " ").trim().length >= FOLLOWUP_MIN_CHARS;
}

/**
 * 진행 모드에서 이 질문 다음에 꼬리 질문을 끼울지.
 * 세션에서 켜져 있고, AI 가 연결돼 있고(데모·키 없음이면 만들지 않는다), 질문마다 최대 1개, 세션 전체 최대 max 개, 답이 충분할 때만.
 */
export function canInsertFollowup(input: {
  enabled: boolean;
  aiReady: boolean;
  kind: "script" | "followup";
  answer: string;
  /** 이 질문에 이미 꼬리 질문이 있다 */
  hasFollowup: boolean;
  used: number;
  max: number;
}): boolean {
  if (!input.enabled || !input.aiReady) return false;
  if (input.kind !== "script") return false;
  if (input.hasFollowup) return false;
  if (input.used >= input.max) return false;
  return isAnswerSufficient(input.answer);
}

// ───────────────────────── 진행 단계 ─────────────────────────

export const STAGE_LABELS: Record<PreStageKey, string> = {
  review: "질문지 승인",
  link: "링크 만들기",
  send: "출연자에게 보내기",
  progress: "출연자 진행 중",
  arrived: "답변 도착",
};

/** 실제 상태로 계산한 다섯 단계 — 검수 체크 · 살아 있는 링크 · 복사(보내기)·출연자 입장 · 동의하고 시작 · 보내기 완료 */
export function computeStages(input: {
  reviewedAt: number | null;
  hasLink: boolean;
  sharedAt: number | null;
  run: { consented: boolean; status: "in_progress" | "completed" } | null;
}): Array<{ key: PreStageKey; label: string; done: boolean }> {
  const started = Boolean(input.run?.consented);
  const arrived = input.run?.status === "completed";
  const done: Record<PreStageKey, boolean> = {
    review: Boolean(input.reviewedAt),
    link: input.hasLink,
    send: input.hasLink && (Boolean(input.sharedAt) || started || arrived),
    progress: started || arrived,
    arrived,
  };
  return (Object.keys(STAGE_LABELS) as PreStageKey[]).map((key) => ({ key, label: STAGE_LABELS[key], done: done[key] }));
}

// ───────────────────────── 이메일·문구 ─────────────────────────

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function isEmail(value: string | null | undefined): boolean {
  const v = (value ?? "").trim();
  return v.length <= 254 && EMAIL.test(v);
}

/** 출연자 전용 링크 — ch 는 표시용(서버는 세션에 고정한 채널을 쓴다) */
export function inviteUrl(origin: string, token: string, channelSlug: string | null | undefined): string {
  const base = `${origin.replace(/\/+$/, "")}/i/${token}`;
  return channelSlug ? `${base}?ch=${encodeURIComponent(channelSlug)}` : base;
}

function callName(name: string | null | undefined): string {
  const n = (name ?? "").trim();
  return n ? `${n}님` : "출연자님";
}

export interface InviteMailInput {
  channel: PreChannel;
  respondentName?: string | null;
  url: string;
  questionCount: number;
}

/** 안내 메일 초안(제목·본문) — 메일 보내기 기능이 이 결과를 그대로 쓴다 */
export function buildInviteMail(input: InviteMailInput): { subject: string; body: string } {
  const who = callName(input.respondentName);
  const ch = input.channel.name;
  const minutes = estimateMinutes(input.questionCount);
  const lines = [
    `${who}, 안녕하세요. ${ch}${particle(ch, "이에요", "예요")}.`,
    `촬영 전에 ${who}의 이야기를 먼저 듣고 싶어 사전 인터뷰 링크를 보내드려요.`,
    "",
    `- 질문 ${input.questionCount}개 · 약 ${minutes}분`,
    "- 휴대폰에서 열어 글로 적거나 말로 답할 수 있어요.",
    "- 답변은 자동으로 저장돼요. 중간에 멈췄다가 같은 링크로 이어서 할 수 있어요.",
    "",
    `사전 인터뷰 링크: ${input.url}`,
    "",
  ];
  if (input.channel.email.trim()) lines.push(`궁금한 점은 ${input.channel.email.trim()}으로 편하게 물어봐 주세요.`);
  lines.push("고맙습니다.", `${ch} 드림`);
  return { subject: `[${ch}] 사전 인터뷰 링크를 보내드려요`, body: lines.join("\n") };
}

/** 카카오톡용 짧은 문구 — 채널 이름·링크·예상 시간 */
export function buildKakaoText(input: InviteMailInput): string {
  const who = callName(input.respondentName);
  const minutes = estimateMinutes(input.questionCount);
  return [
    `[${input.channel.name}] 사전 인터뷰 링크예요.`,
    `${who}, 촬영 전에 이야기를 먼저 듣고 싶어요. 질문 ${input.questionCount}개 · 약 ${minutes}분이고, 휴대폰에서 편하게 답하시면 돼요. 중간에 멈춰도 같은 링크로 이어서 할 수 있어요.`,
    input.url,
  ].join("\n");
}

/** 완료 화면의 '받는 메일 미리보기' — 채널 메일이 비어 있으면 그 줄(보낸 사람·문의)은 null */
export function buildResultMailPreview(input: { channel: PreChannel | null; email: string }): {
  subject: string;
  from: string | null;
  to: string;
  contact: string | null;
} {
  const name = input.channel?.name ?? "";
  const chMail = input.channel?.email.trim() || null;
  return {
    subject: name ? `[${name}] 인터뷰 원고 전달드립니다` : "인터뷰 원고 전달드립니다",
    from: chMail,
    to: input.email.trim(),
    contact: chMail ? `궁금한 점은 ${chMail}으로 편하게 물어봐 주세요.` : null,
  };
}

/** '내 답변 복사해 두기' 글 */
export function answersCopyText(items: PreItemDTO[], channel: PreChannel | null): string {
  const head = channel ? `[${channel.name}] 사전 인터뷰 답변` : "사전 인터뷰 답변";
  const body = items.map((item) => {
    const tag = item.kind === "followup" ? `질문 ${item.number} 꼬리 질문` : `질문 ${item.number}`;
    return `${tag}. ${item.prompt}\n${hasAnswer(item) ? item.answer.trim() : "(건너뜀)"}`;
  });
  return [head, "", body.join("\n\n")].join("\n");
}

// ───────────────────────── AI 에 보내는 글 ─────────────────────────

/** 연락처·이메일은 AI 에 보내지 않는다 — 답변 글 속의 이메일·전화번호도 가린다(정규식은 privacy/contacts 하나를 함께 쓴다) */
export function maskContacts(text: string): string {
  return replaceContacts(text, { email: "[이메일]", phone: "[연락처]" });
}

/** 문장 나누기 — 문장 끝 부호 뒤 공백·줄바꿈에서 */
export function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?。…])\s+|\n+/u)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2);
}

// ───────────────────────── 원문 대조 ─────────────────────────

/** 비교용 정규화 — NFC, 보이지 않는 글자 제거, 따옴표 통일, 공백 하나로 */
export function normalizeForMatch(text: string): string {
  return text
    .normalize("NFC")
    .replace(/[​-‍﻿]/g, "")
    .replace(/[‘’‚‛]/g, "'")
    .replace(/[“”„‟]/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

/** 같은 질문인지 볼 때 쓰는 열쇠 — 공백·따옴표 차이와 끝 물음표·마침표는 같은 것으로 본다(질문지 가져오기·넣기 중복 막기) */
export function questionKey(text: string): string {
  return normalizeForMatch(text).replace(/[\s.?!。…]+$/u, "").toLowerCase();
}

function quoteCore(quote: string): string {
  return normalizeForMatch(quote)
    .replace(/^["'「『(\[]+|["'」』)\]]+$/g, "")
    .replace(/[.!?。…]+$/u, "")
    .trim();
}

/** 인용이 원문에 그대로 있는지 — 앞뒤 따옴표·끝 문장 부호만 너그럽게 본다 */
export function containsVerbatim(source: string, quote: string): boolean {
  const core = quoteCore(quote);
  if (core.length < 4) return false;
  return normalizeForMatch(source).includes(core);
}

/** 노트의 핵심 발언·근거 발언을 원문과 대조해 없는 인용은 뺀다 */
export function verifyNoteQuotes(content: PreInterviewNoteContent, sources: Array<{ key: string; text: string }>): { content: PreInterviewNoteContent; dropped: number } {
  const find = (text: string, key: string | null): string | null => {
    const own = key ? sources.find((s) => s.key === key) : undefined;
    if (own && containsVerbatim(own.text, text)) return own.key;
    const any = sources.find((s) => containsVerbatim(s.text, text));
    return any ? any.key : null;
  };
  let dropped = 0;
  const quotes = content.quotes.flatMap((q) => {
    const key = find(q.text, q.itemKey);
    if (!key) {
      dropped += 1;
      return [];
    }
    return [{ ...q, itemKey: key }];
  });
  const questions = content.questions.flatMap((q) => {
    if (q.basis === SKIPPED_BASIS) return [q];
    const key = find(q.basis, q.itemKey);
    if (!key) {
      dropped += 1;
      return [];
    }
    return [{ ...q, itemKey: key }];
  });
  return { content: { summary: content.summary, quotes, questions }, dropped };
}

export const SKIPPED_BASIS = "사전 인터뷰에서 답하지 않은 질문";

// ───────────────────────── 데모 노트(규칙 기반) ─────────────────────────

/**
 * AI 키가 없거나 데모일 때의 노트 — 실제 답변 문장만 골라 담고(꾸며 낸 인용 없음), 쓰임새는 담당자가 적게 비워 둔다.
 * 본 촬영 추가 질문은 답하지 않은 질문을 다시 묻는 것만 넣는다.
 */
export function buildDemoNote(items: PreItemDTO[], freeText: string, makeId: () => string): PreInterviewNoteContent {
  const answered = items.filter(hasAnswer);
  const skipped = items.filter((i) => i.kind === "script" && !hasAnswer(i));
  const candidates = answered
    .map((item) => ({ item, first: splitSentences(maskContacts(item.answer))[0] ?? "" }))
    .filter((c) => c.first.length >= 4)
    .sort((a, b) => b.item.answer.length - a.item.answer.length)
    .slice(0, 3);
  const free = freeText.trim() ? ` 자유 녹취 ${freeText.trim().length.toLocaleString("ko-KR")}자도 함께 있어요.` : "";
  return {
    summary: `데모 노트예요. 답변 ${answered.length}개를 받았고 답하지 않은 질문은 ${skipped.length}개예요.${free} AI 연결 후 다시 만들면 요약과 쓰임새가 채워져요.`,
    quotes: candidates.map((c) => ({ id: makeId(), text: c.first, use: "", itemKey: c.item.key })),
    questions: skipped.map((item) => ({ id: makeId(), question: item.prompt, basis: SKIPPED_BASIS, itemKey: item.key })),
  };
}

export function emptyNoteContent(): PreInterviewNoteContent {
  return { summary: "", quotes: [], questions: [] };
}
