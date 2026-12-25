/**
 * 내려받는 파일 이름 — 한글을 그대로 두고 OS 에서 쓸 수 없는 문자만 정리한다.
 *   "김대표 인터뷰_전사문_interview-1.txt", "김대표 인터뷰_정리보고서.docx"
 */
import type { ExportFormat, ExportScope } from "@/lib/types";
import { EXPORT_FORMAT_INFO, EXPORT_SCOPE_INFO } from "./catalog";
import { DEMO_LABEL } from "./document";

// Windows·macOS 에서 쓸 수 없는 문자 + 제어 문자
const ILLEGAL = /[\\/:*?"<>|\u0000-\u001F\u007F]/g;
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i;

function limitChars(s: string, max: number): string {
  const chars = Array.from(s);
  return chars.length > max ? chars.slice(0, max).join("") : s;
}

/** 파일 이름 한 조각 정리 (NFC 정규화 — macOS 의 풀어쓴 한글이 Windows 에서 깨져 보이지 않게) */
export function sanitizeFileNamePart(input: string, max = 60): string {
  const s = input.normalize("NFC").replace(ILLEGAL, "_").replace(/\s+/g, " ").trim();
  return limitChars(s, max).replace(/^[.\s]+|[.\s]+$/g, "");
}

export function stripExtension(name: string): string {
  const i = name.lastIndexOf(".");
  return i > 0 ? name.slice(0, i) : name;
}

export function buildExportFileName(input: {
  projectTitle: string;
  scope: ExportScope;
  format: ExportFormat;
  /** 전사문 범위: 녹음 하나면 그 이름, 여러 개면 null */
  mediaName?: string | null;
  allMedia?: boolean;
  demo?: boolean;
  /** 파일 이름 끝(데모 앞)에 붙는 말 — 예: 무음 뺀 음성의 '받아쓰기용 음질' */
  note?: string | null;
  /** 범위 이름 대신 쓸 말 — 예: 촬영본 편집의 '컷반영'·'숏폼' */
  label?: string | null;
}): string {
  const parts = [sanitizeFileNamePart(input.projectTitle) || "인터뷰", input.label ? sanitizeFileNamePart(input.label) : EXPORT_SCOPE_INFO[input.scope].fileLabel];
  if (input.scope === "transcript" || input.scope === "cut") {
    if (input.mediaName) parts.push(sanitizeFileNamePart(stripExtension(input.mediaName)) || "녹음");
    else if (input.allMedia) parts.push("전체");
  }
  if (input.note) parts.push(sanitizeFileNamePart(input.note));
  if (input.demo) parts.push(DEMO_LABEL);
  let base = parts.join("_");
  if (RESERVED.test(base)) base = `_${base}`;
  return `${limitChars(base, 150)}.${EXPORT_FORMAT_INFO[input.format].ext}`;
}

export function buildExportTitle(input: { scope: ExportScope; mediaName?: string | null; mediaCount?: number; qaCount?: number; includeTranscript?: boolean }): string {
  switch (input.scope) {
    case "transcript":
      return input.mediaName ? `전사문 · ${input.mediaName}` : `전사문 · 녹음 ${input.mediaCount ?? 0}개 전체`;
    case "drafts":
      return "정리 · 요약·핵심 발언·다음 질문";
    case "qa":
      return `질문하기 기록 · ${input.qaCount ?? 0}건`;
    case "report":
      return input.includeTranscript ? "정리 보고서 · 전사문 전체 포함" : "정리 보고서";
    case "research":
      return "사전 리서치 · 리포트·질문지";
    case "cut":
      return input.mediaName ? `촬영본 편집 · ${input.mediaName}` : "촬영본 편집";
    case "review":
      return "검수·내보내기";
    case "pre_interview_note":
      return "사전 인터뷰 노트 · 요약·핵심 발언·본 촬영 추가 질문";
    case "script":
      return "원고 · 촬영 대본·인터뷰 기사 초안";
  }
}
