/**
 * ⑥ 검수·내보내기 — 화면과 서버가 같이 쓰는 형태·문구 (순수 모듈).
 * 등록부(항목 정의·승인 상태 읽기)는 서버 전용 src/lib/review/registry.ts 에 있다.
 */
import type { ExportDTO, ExportFormat } from "@/lib/types";

/** 검수·내보내기 맨 위 안내 (기획 문서 ceo-flow.md §8 문구 그대로) */
export const REVIEW_NOTICE = "각 단계에서 승인한 결과만 내보낼 수 있습니다. 게시는 담당자가 직접 합니다.";

/** 전체 묶음 파일 이름의 가운데 말: `인터뷰이름_전체묶음_YYMMDD.zip` */
export const REVIEW_BUNDLE_LABEL = "전체묶음";

/**
 * approval: 그 단계에서 담당자가 승인해야 내보낼 수 있다 (기본)
 * include: 승인 대상이 아니다 — 있으면 전체 묶음에 '함께 담는다' (자막처럼 원본에서 바로 만드는 파일)
 */
export type ReviewKind = "approval" | "include";

/** 항목의 승인 상태. null(항목 자체)은 '그 단계가 없음/아직 데이터 없음' */
export interface ReviewApproval {
  approved: boolean;
  approvedAt: number | null;
  /** 승인 전·내보낼 수 없는 까닭 (화면에 그대로 보인다) */
  reason?: string;
  /** 상태 옆에 붙는 짧은 설명 — 예: '무음 빼기 설정 기준 · 최소 무음 0.8초 · 여백 0.2초' */
  note?: string;
}

/**
 * approved: 승인됨 · pending: 승인 전 · included: 함께 담기(승인 대상 아님) · missing: 아직 없음
 */
export type ReviewState = "approved" | "pending" | "included" | "missing";

/** 승인하는 곳 — 작업공간 탭(?tab=)과 링크 문구 */
export interface ReviewPlace {
  tab: string;
  label: string;
  /** 그 탭 안에서 보여 줄 곳(요소 id) — 예: 무음 빼기 구역 제목 'silence-title' */
  anchor?: string;
}

export interface ReviewItemDTO {
  id: string;
  label: string;
  format: ExportFormat;
  formatLabel: string;
  group: string;
  kind: ReviewKind;
  state: ReviewState;
  approvedAt: number | null;
  /** 저장·복사가 막힌 까닭 (내보낼 수 있으면 null) */
  reason: string | null;
  note: string | null;
  place: ReviewPlace | null;
  /** 텍스트 형식이라 복사할 수 있는지 */
  copyable: boolean;
  /** 지금 저장·복사할 수 있는지 (승인됨 또는 함께 담기) */
  exportable: boolean;
  /** 승인되면 '비주얼 만들기' 링크를 보여 줄지 */
  visuals: boolean;
}

export interface ReviewBundleInfo {
  /** 승인된 항목이 하나 이상 있어 묶을 수 있는지 */
  ready: boolean;
  reason: string | null;
  approvedCount: number;
  includedCount: number;
  fileName: string;
}

/** GET /api/projects/:id/review */
export interface ReviewListResponse {
  notice: string;
  items: ReviewItemDTO[];
  bundle: ReviewBundleInfo;
}

/** POST /api/projects/:id/review/export 본문 — save: 내보낸 파일로 저장 · copy: 내용만 돌려받기(복사용) */
export interface ReviewExportBody {
  itemId: string;
  mode?: "save" | "copy";
}

export interface ReviewCopyResponse {
  itemId: string;
  fileName: string;
  text: string;
}

export interface ReviewSaveResponse {
  export: ExportDTO;
}

/** POST /api/projects/:id/review/zip */
export interface ReviewZipResponse {
  export: ExportDTO;
  /** 묶음에 담은 항목 id (목록 순서) */
  itemIds: string[];
  /** 함께 담기 항목 중 만들지 못해 뺀 것 */
  skipped: Array<{ id: string; label: string; reason: string }>;
}

/** 복사할 수 있는 형식 (텍스트) */
export const COPYABLE_FORMATS: readonly ExportFormat[] = ["md", "txt", "srt", "vtt", "json"];

export const REVIEW_STATE_LABELS: Record<ReviewState, string> = {
  approved: "승인됨",
  pending: "승인 전",
  included: "함께 담기",
  missing: "아직 없음",
};
