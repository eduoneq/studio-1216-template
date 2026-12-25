/**
 * Markdown 결과 보고서 (GFM). 사용자·AI 가 쓴 문장은 모두 이스케이프해 의도치 않은 서식·링크·HTML 이 생기지 않게 한다.
 * 예: "3~5년" 의 물결표(GFM 취소선), "2026. 11." 같은 줄 머리 숫자(번호 목록), "<태그>" (HTML)
 */
import type { DocBlock, ExportDocument, Inline } from "../document";

/** 문장 안 특수 문자 이스케이프 (CommonMark 역슬래시 이스케이프) */
export function mdEscape(text: string): string {
  return text.replace(/[\\`*_[\]<>|~#]/g, (c) => `\\${c}`).replace(/&(?=#?[a-zA-Z0-9]+;)/g, "\\&");
}

/** 줄 머리에서 블록 문법으로 읽히는 패턴 이스케이프 (목록·인용·제목·구분선) — mdEscape 이후에 적용 */
export function mdEscapeLineStart(line: string): string {
  return line
    .replace(/^(\s*)(\d{1,9})([.)])(?=\s|$)/, "$1$2\\$3")
    .replace(/^(\s*)([-+=])/, "$1\\$2");
}

function inlineMd(i: Inline): string {
  // 출처 구간·인용 번호: 괄호는 그대로, 안쪽(파일명 등)만 이스케이프
  if (i.bracket) return `[${mdEscape(i.text)}]`;
  const text = mdEscape(i.text);
  if (!i.bold && !i.italic) return text;
  // 강조 기호 안쪽에 공백이 있으면 닫히지 않는다 → 앞뒤 공백은 밖으로
  const m = /^(\s*)(.*?)(\s*)$/s.exec(text)!;
  if (!m[2]) return text;
  const mark = i.bold && i.italic ? "***" : i.bold ? "**" : "*";
  return `${m[1]}${mark}${m[2]}${mark}${m[3]}`;
}

function inlinesMd(inlines: Inline[]): string {
  let s = "";
  inlines.forEach((inl, idx) => {
    let piece = inlineMd(inl);
    // "[00:04](…" 나 "[1]:" 가 링크·링크 정의로 읽히지 않게
    if (idx > 0 && inlines[idx - 1]!.bracket && /^[(:]/.test(piece)) piece = `\\${piece}`;
    s += piece;
  });
  const first = inlines[0];
  return first && !first.bold && !first.italic && !first.bracket ? mdEscapeLineStart(s) : s;
}

function cell(value: string): string {
  return mdEscape(value.replace(/\s*\n\s*/g, " ")) || " ";
}

function stripQuotes(text: string): string {
  return text.replace(/^["“”'‘’「」]+|["“”'‘’「」]+$/g, "").trim();
}

function blockMd(b: DocBlock): string[] {
  switch (b.kind) {
    case "heading":
      return [`${"#".repeat(b.level)} ${mdEscape(b.text)}`];
    case "paragraph":
      return [inlinesMd(b.inlines)];
    case "notice":
      return [`> **${mdEscape(b.label)}** · ${mdEscape(b.text)}`];
    case "status":
      return [`**검토 상태** · ${mdEscape(b.text)}`];
    case "meta":
      return ["| 항목 | 내용 |", "| --- | --- |", ...b.rows.map((r) => `| ${cell(r.label)} | ${cell(r.value)} |`)];
    case "bullets":
      return b.items.map((it) => `- ${inlinesMd(it)}`);
    case "numbered": {
      const out: string[] = [];
      b.items.forEach((it, i) => {
        if (i > 0) out.push("");
        out.push(`${i + 1}. ${inlinesMd(it.inlines)}`);
        if (it.detail.length) out.push("", `   ${inlinesMd(it.detail)}`);
      });
      return out;
    }
    case "quote": {
      const out = [`> “${mdEscape(stripQuotes(b.text))}”`, ">", `> — ${inlinesMd(b.attribution)}`];
      if (b.context) out.push(">", `> 맥락: ${mdEscape(b.context)}`);
      return out;
    }
    case "sources":
      return ["**근거**", "", ...b.items.map((s) => `- [${s.n}] ${mdEscape(s.label)}${s.text ? ` — “${mdEscape(stripQuotes(s.text))}”` : ""}`)];
    case "transcript": {
      const out: string[] = [];
      for (const line of b.lines) {
        if (out.length) out.push("");
        const prefix = `${line.time ? `[${line.time}] ` : ""}${line.speaker ? `**${mdEscape(line.speaker)}**: ` : ""}`;
        const text = mdEscape(line.text);
        out.push(prefix ? prefix + text : mdEscapeLineStart(text));
      }
      return out;
    }
  }
}

export function renderMarkdown(doc: ExportDocument): string {
  const out: string[] = [`# ${mdEscape(doc.title)}`, "", `*${mdEscape(doc.subtitle)}*`];
  for (const b of doc.blocks) out.push("", ...blockMd(b));
  return `${out.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd()}\n`;
}
