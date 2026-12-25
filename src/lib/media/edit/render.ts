/**
 * 촬영본 편집 결과물 글 (순수 모듈) — 컷 리스트 CSV · 숏폼 후보 MD · 텍스트 원고 MD.
 */
import { vttTimestamp, clockTime } from "@/lib/exports/time";
import type { CutPlan, TimeRange } from "@/lib/media/silence/plan";
import { uncheckedFacts } from "./facts";
import { SCRIPT_LABEL, type EditScripts, type Highlight, type LineCut, type ScriptKind } from "./model";

export const CUT_REASON_SILENCE = "무음";
const CUT_REASON_SLIVER = "짧은 조각";

export interface CutSegment extends TimeRange {
  cut: boolean;
  reasons: string[];
}

/**
 * 합친 컷 계획 → 시간 순서의 유지/삭제 구간과 사유.
 * 삭제 구간의 사유: 겹치는 삭제 줄의 사유 + 무음과 겹치면 '무음'. 둘 다 아니면(사이에 남은 아주 짧은 조각) '짧은 조각'.
 */
export function labelCutSegments(plan: Pick<CutPlan, "keeps" | "removed">, sources: { silences?: readonly TimeRange[]; lineCuts?: readonly LineCut[] }): CutSegment[] {
  const overlaps = (a: TimeRange, b: TimeRange) => a.startMs < b.endMs && b.startMs < a.endMs;
  const segs: CutSegment[] = [
    ...plan.keeps.map((k) => ({ startMs: k.startMs, endMs: k.endMs, cut: false, reasons: [] as string[] })),
    ...plan.removed.map((r) => {
      const reasons: string[] = [];
      for (const lc of sources.lineCuts ?? []) if (overlaps(r, lc)) for (const x of lc.reasons) if (!reasons.includes(x)) reasons.push(x);
      if ((sources.silences ?? []).some((s) => overlaps(r, s))) reasons.push(CUT_REASON_SILENCE);
      if (!reasons.length) reasons.push(CUT_REASON_SLIVER);
      return { startMs: r.startMs, endMs: r.endMs, cut: true, reasons };
    }),
  ];
  return segs.sort((a, b) => a.startMs - b.startMs);
}

function csvField(v: string): string {
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

export const CUT_CSV_HEADER = ["시작", "끝", "길이", "사유", "유지/삭제"] as const;

/** 컷 리스트 CSV — UTF-8 BOM(엑셀 한글), CRLF, 시각은 00:00:04.000 */
export function buildCutCsv(segments: readonly CutSegment[]): string {
  const rows = [CUT_CSV_HEADER.join(",")];
  for (const s of segments) {
    rows.push(
      [vttTimestamp(s.startMs), vttTimestamp(s.endMs), vttTimestamp(s.endMs - s.startMs), s.reasons.join(" · "), s.cut ? "삭제" : "유지"].map(csvField).join(","),
    );
  }
  return `﻿${rows.join("\r\n")}\r\n`;
}

export function highlightsMarkdown(input: { projectTitle: string; mediaName: string; highlights: readonly Highlight[]; isDemo: boolean; approvedAt: number | null; formatTime?: (ms: number) => string }): string {
  const longForm = input.highlights.some((h) => h.endMs >= 3_600_000);
  const out = [`# 숏폼 후보 · ${input.projectTitle}`, "", `- 녹음: ${input.mediaName}`, `- 후보: ${input.highlights.length}개`];
  if (input.isDemo) out.push("- 데모: 규칙으로 고른 후보예요(AI 연결 전)");
  out.push(input.approvedAt ? `- 확인: ${input.formatTime?.(input.approvedAt) ?? new Date(input.approvedAt).toISOString()}` : "- 확인: 아직 확인하지 않았어요", "");
  input.highlights.forEach((h, i) => {
    out.push(`## ${i + 1}. ${h.title}`, "", `- 구간: ${clockTime(h.startMs, longForm)} ~ ${clockTime(h.endMs, longForm)} (${Math.round((h.endMs - h.startMs) / 1000)}초, 자막 ${h.startLine}~${h.endLine}줄)`, `- 이유: ${h.reason}`, "");
  });
  return `${out.join("\n").trim()}\n`;
}

export function scriptMarkdown(input: { kind: ScriptKind; projectTitle: string; scripts: EditScripts; sourceText: string; facts: readonly string[]; isDemo: boolean; approvedAt: number | null; formatTime?: (ms: number) => string }): string {
  const text = input.scripts[input.kind] ?? "";
  const unchecked = uncheckedFacts(text, input.sourceText, input.facts);
  const head = [`# ${SCRIPT_LABEL[input.kind]} 원고 · ${input.projectTitle}`, ""];
  if (input.isDemo) head.push("> 데모: 규칙으로 만든 초안이에요(AI 연결 전)");
  head.push(input.approvedAt ? `> 확인: ${input.formatTime?.(input.approvedAt) ?? new Date(input.approvedAt).toISOString()}` : "> 확인: 아직 확인하지 않았어요");
  if (unchecked.length) head.push(`> 확인 필요: ${unchecked.join(", ")} — 전사 줄에서 찾지 못한 숫자·이름이에요`);
  return `${head.join("\n")}\n\n---\n\n${text.trim()}\n`;
}
