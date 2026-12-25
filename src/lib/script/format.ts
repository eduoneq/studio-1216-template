/**
 * 원고 글 모양 (순수 함수). AI 구조화 출력·데모 뼈대를 고칠 수 있는 글로 바꾸고, 글을 문서 블록으로 읽는다.
 *
 * 촬영 대본
 *   하고잡 촬영 대본 — 김하늘 대표
 *
 *   [오프닝]
 *   진행 멘트
 *
 *   [도입]
 *   Q. 질문
 *   - 예상 흐름: …
 *   - 놓치지 말 것: …
 *   …
 *   [클로징]
 *   진행 멘트
 *
 * 인터뷰 기사 초안
 *   “인용 제목”
 *   부제
 *
 *   ■ 소제목
 *   문단 (직접 인용은 “…”)
 */
import type { ScriptStage } from "@/lib/types";
import { SCRIPT_STAGES } from "./shared";

export interface ShootingScriptParts {
  title: string;
  opening: string;
  stages: Array<{ stage: ScriptStage; questions: Array<{ question: string; expectedFlow: string; mustNotMiss: string }> }>;
  closing: string;
}

export interface ArticleParts {
  titleQuote: string;
  subtitle: string;
  sections: Array<{ heading: string; paragraphs: string[] }>;
}

function oneLine(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

function paragraph(s: string): string {
  return s
    .replace(/\r\n?/g, "\n")
    .split(/\n+/)
    .map((l) => l.replace(/[ \t]+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
}

/** 따옴표를 한 겹만 둘러싼다 */
export function wrapQuote(s: string): string {
  const inner = oneLine(s).replace(/^["“”]+|["“”]+$/g, "");
  return inner ? `“${inner}”` : "";
}

export function renderShootingScript(p: ShootingScriptParts): string {
  const out: string[] = [oneLine(p.title), ""];
  out.push("[오프닝]", paragraph(p.opening) || "진행 멘트를 적어 주세요.", "");
  for (const stage of SCRIPT_STAGES) {
    const qs = p.stages.filter((s) => s.stage === stage).flatMap((s) => s.questions);
    if (!qs.length) continue;
    out.push(`[${stage}]`);
    qs.forEach((q, i) => {
      out.push(`Q. ${oneLine(q.question).replace(/^Q\.\s*/, "")}`);
      out.push(`- 예상 흐름: ${oneLine(q.expectedFlow) || "사전 인터뷰 답이 아직 없어요."}`);
      out.push(`- 놓치지 말 것: ${oneLine(q.mustNotMiss) || "-"}`);
      if (i < qs.length - 1) out.push("");
    });
    out.push("");
  }
  out.push("[클로징]", paragraph(p.closing) || "진행 멘트를 적어 주세요.");
  return out.join("\n").trim();
}

export function renderArticle(p: ArticleParts): string {
  const out: string[] = [wrapQuote(p.titleQuote) || "제목", oneLine(p.subtitle), ""];
  for (const s of p.sections) {
    const heading = oneLine(s.heading).replace(/^■\s*/, "");
    if (!heading && !s.paragraphs.length) continue;
    out.push(`■ ${heading || "소제목"}`);
    for (const para of s.paragraphs) {
      const t = paragraph(para);
      if (t) out.push(t, "");
    }
    if (out[out.length - 1] !== "") out.push("");
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

// ───────────────────────── 글 → 문서 블록 ─────────────────────────

export type ScriptLine =
  | { kind: "title"; text: string }
  | { kind: "subtitle"; text: string }
  | { kind: "section"; text: string }
  | { kind: "question"; text: string }
  | { kind: "bullet"; text: string }
  | { kind: "quote"; text: string }
  | { kind: "paragraph"; text: string };

/**
 * 고친 글을 줄 종류로 읽는다 (DOCX·Markdown 변환용).
 * 첫 줄은 제목, 기사 초안의 둘째 줄은 부제. '[도입]'·'■ 소제목' 은 소제목, 'Q.' 는 질문, '- ' 는 목록.
 */
export function parseScriptText(text: string, kind: "shooting" | "article"): ScriptLine[] {
  const raw = text.replace(/\r\n?/g, "\n").split("\n").map((l) => l.trim());
  const out: ScriptLine[] = [];
  let seenTitle = false;
  let seenSubtitle = kind === "shooting";
  let para: string[] = [];
  const flush = () => {
    if (para.length) out.push({ kind: "paragraph", text: para.join(" ") });
    para = [];
  };
  for (const line of raw) {
    if (!line) {
      flush();
      continue;
    }
    if (!seenTitle) {
      out.push({ kind: "title", text: line });
      seenTitle = true;
      continue;
    }
    if (!seenSubtitle) {
      seenSubtitle = true;
      if (!/^■/.test(line)) {
        out.push({ kind: "subtitle", text: line });
        continue;
      }
    }
    if (/^\[[^\]]{1,20}\]$/.test(line)) {
      flush();
      out.push({ kind: "section", text: line.slice(1, -1).trim() });
    } else if (/^■\s*/.test(line)) {
      flush();
      out.push({ kind: "section", text: line.replace(/^■\s*/, "") });
    } else if (/^Q\.\s*/.test(line)) {
      flush();
      out.push({ kind: "question", text: line });
    } else if (/^[-•]\s+/.test(line)) {
      flush();
      out.push({ kind: "bullet", text: line.replace(/^[-•]\s+/, "") });
    } else if (/^“[^“”]+”$/.test(line)) {
      flush();
      out.push({ kind: "quote", text: line.slice(1, -1) });
    } else {
      para.push(line);
    }
  }
  flush();
  return out;
}
