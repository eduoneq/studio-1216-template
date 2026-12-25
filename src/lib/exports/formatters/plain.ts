/**
 * TXT (메모장용). Windows 메모장·한글 등에서 한글이 깨지지 않도록 UTF-8 BOM + CRLF 줄바꿈을 쓴다.
 * 전사문: 머리말(인터뷰·녹음·날짜) 뒤에 "[00:04] 김대표: 문장" 줄. 화자가 바뀌면 빈 줄로 구분한다.
 */
import type { DocBlock, ExportDocument, Inline } from "../document";

export const UTF8_BOM = "﻿";
const RULE = "=".repeat(50);
const THIN = "-".repeat(50);

function inlines(list: Inline[]): string {
  return list.map((i) => (i.bracket ? `[${i.text}]` : i.text)).join("");
}

function blockText(b: DocBlock): string[] {
  switch (b.kind) {
    case "heading":
      return b.level === 2 ? [`■ ${b.text}`, THIN] : [`□ ${b.text}`];
    case "paragraph":
      return [inlines(b.inlines)];
    case "notice":
      return [`※ [${b.label}] ${b.text}`];
    case "status":
      return [`검토 상태: ${b.text}`];
    case "meta":
      return [...b.rows.map((r) => `${r.label}: ${r.value}`), RULE];
    case "bullets":
      return b.items.map((it) => `• ${inlines(it)}`);
    case "numbered":
      return b.items.flatMap((it, i) => [`${i + 1}. ${inlines(it.inlines)}`, ...(it.detail.length ? [`   ${inlines(it.detail)}`] : [])]);
    case "quote":
      return [`“${b.text.replace(/^["“”]+|["“”]+$/g, "")}”`, `   — ${inlines(b.attribution)}`, ...(b.context ? [`   맥락: ${b.context}`] : [])];
    case "sources":
      return ["근거", ...b.items.map((s) => `  [${s.n}] ${s.label}${s.text ? ` — “${s.text}”` : ""}`)];
    case "transcript": {
      const out: string[] = [];
      let prevSpeaker: string | null | undefined;
      for (const line of b.lines) {
        if (out.length && line.speaker && prevSpeaker !== undefined && line.speaker !== prevSpeaker) out.push("");
        prevSpeaker = line.speaker;
        out.push(`${line.time ? `[${line.time}] ` : ""}${line.speaker ? `${line.speaker}: ` : ""}${line.text}`);
      }
      return out;
    }
  }
}

/** BOM·CRLF 를 포함한 최종 문자열 */
export function renderPlainText(doc: ExportDocument): string {
  const out: string[] = [doc.title, doc.subtitle, RULE];
  for (const b of doc.blocks) {
    // 기본 정보 표는 머리말에 바로 붙인다
    if (b.kind !== "meta") out.push("");
    out.push(...blockText(b));
  }
  return UTF8_BOM + `${out.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd()}\n`.replace(/\n/g, "\r\n");
}
