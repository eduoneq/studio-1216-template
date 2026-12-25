/**
 * 비주얼 출처 이름 — 서버(sources.ts 가 VisualSource.sourceLabel 에 넣는다)·화면(출처 고르기 묶음 이름, 생성 기록) 공용 순수 모듈.
 * 승인 표현은 각 기능의 화면 문구를 따른다: 정리 핵심 발언은 '검토 완료'(검수), 사전 인터뷰 노트·원고·촬영본 편집 숏폼 후보는 '승인 완료'.
 */
import type { VisualSourceKind } from "@/lib/types";

export const SOURCE_LABEL: Record<VisualSourceKind, string> = {
  quote: "정리 핵심 발언",
  pre_quote: "사전 인터뷰 노트",
  script_quote: "원고 기사 초안 인용",
  article: "원고 기사 초안",
  shortform: "촬영본 편집 숏폼 후보",
};

export function approvalLabel(kind: VisualSourceKind, approved: boolean): string {
  if (kind === "quote") return approved ? "검토 완료" : "검토 전";
  return approved ? "승인 완료" : "승인 전";
}

/** 묶음 이름: '정리 핵심 발언 · 검토 완료' */
export function sourceGroupLabel(kind: VisualSourceKind, approved: boolean): string {
  return `${SOURCE_LABEL[kind]} · ${approvalLabel(kind, approved)}`;
}
