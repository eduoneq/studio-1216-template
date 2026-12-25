import "server-only";
import { AppError } from "@/lib/server/errors";
import type { ExportFormat, SourceRef } from "@/lib/types";
import type { ReviewApproval, ReviewKind, ReviewPlace, ReviewState } from "./catalog";

/**
 * ⑥ 검수·내보내기 등록부.
 * 단계마다 '승인한 결과물'을 한 항목으로 등록하면 검수·내보내기 목록·저장·전체 묶음(zip)·메일 보내기에 같이 나온다.
 * 새 단계를 붙이는 방법과 등록된 항목 표: docs/features/review.md
 *
 * 규칙
 *  - 같은 id 로 다시 등록하면 앞의 정의를 바꾼다 (예: 'questionnaire' 자리를 다른 단계의 질문지로 바꾸기)
 *  - getApproval 이 null 이면 '아직 없음'(그 단계가 없거나 데이터가 없음) — 저장·복사·묶음에서 빠진다
 *  - kind 가 'approval'(기본)이면 approved 가 true 일 때만 내보낸다. 서버(API)가 다시 확인한다
 *  - kind 가 'include' 이면 승인 대상이 아니다 — 있으면 '함께 담기'로 보이고 전체 묶음에 들어간다
 */

export type MaybePromise<T> = T | Promise<T>;

export interface ReviewFile {
  /** 내려받는 파일 이름 — 기존 내보내기 규칙(`인터뷰이름_범위_…`, NFC)을 따른다 */
  fileName: string;
  mime: string;
  body: Buffer | string;
  /** 녹음 하나에서 나온 파일이면 그 녹음 id */
  mediaId?: string | null;
  /** 근거 전사본 (내보낸 파일 기록용) */
  sources?: SourceRef[];
  /** 데모 결과가 들어 있는지 */
  demo?: boolean;
}

export interface ReviewItem {
  /** 고정 id — 영문 소문자로 시작, 영문·숫자·점·하이픈 (예: drafts.summary) */
  id: string;
  /** 화면 이름 (예: 요약) */
  label: string;
  format: ExportFormat;
  /** 목록에서 묶어 보여 줄 단계 이름 (예: 정리) */
  group: string;
  /** 목록 순서 — 작을수록 위. 자리 표는 docs/features/review.md */
  order: number;
  kind?: ReviewKind;
  /** 승인하는 곳 — '승인 전'일 때 이 탭으로 가는 링크를 보여 준다 */
  place?: ReviewPlace;
  /** 비주얼로 이어지는 결과물 — 승인되면 '비주얼 만들기' 링크(내보내기 탭 비주얼 섹션)를 보여 준다 */
  visuals?: boolean;
  getApproval(projectId: string): MaybePromise<ReviewApproval | null>;
  /** 승인된 결과물 파일. 승인 확인은 등록부가 먼저 한다 — 여기서는 만들기만 */
  render(projectId: string): MaybePromise<ReviewFile>;
}

export interface ReviewEntry {
  item: ReviewItem;
  approval: ReviewApproval | null;
  state: ReviewState;
  /** 지금 저장·복사·묶음에 넣을 수 있는지 */
  exportable: boolean;
  /** 상태를 읽다 난 문제 (없으면 null) */
  problem: string | null;
}

const ID_PATTERN = /^[a-z][a-zA-Z0-9.-]{0,63}$/;

const items = new Map<string, { item: ReviewItem; seq: number }>();
let seq = 0;

export function registerReviewItem(item: ReviewItem): void {
  if (!ID_PATTERN.test(item.id)) throw new Error(`review item id is invalid: ${item.id}`);
  const prev = items.get(item.id);
  items.set(item.id, { item, seq: prev?.seq ?? seq++ });
}

/** 시험·교체용 */
export function unregisterReviewItem(id: string): boolean {
  return items.delete(id);
}

export function getReviewItem(id: string): ReviewItem | null {
  return items.get(id)?.item ?? null;
}

/** 등록된 항목 (order → 등록 순) */
export function reviewItems(): ReviewItem[] {
  return [...items.values()].sort((a, b) => a.item.order - b.item.order || a.seq - b.seq).map((v) => v.item);
}

export function kindOf(item: ReviewItem): ReviewKind {
  return item.kind ?? "approval";
}

export function stateOf(item: ReviewItem, approval: ReviewApproval | null): ReviewState {
  if (!approval) return "missing";
  if (kindOf(item) === "include") return approval.approved ? "included" : "missing";
  return approval.approved ? "approved" : "pending";
}

export async function reviewEntry(item: ReviewItem, projectId: string): Promise<ReviewEntry> {
  let approval: ReviewApproval | null;
  try {
    approval = await item.getApproval(projectId);
  } catch (err) {
    // 한 단계의 데이터를 읽지 못해도 목록 전체는 보여 준다 — 그 항목만 '아직 없음'과 까닭
    const problem = err instanceof AppError ? err.message : "상태를 읽지 못했어요. 잠시 뒤 다시 열어 주세요.";
    return { item, approval: null, state: "missing", exportable: false, problem };
  }
  const state = stateOf(item, approval);
  return { item, approval, state, exportable: state === "approved" || state === "included", problem: null };
}

/** 이 인터뷰의 검수·내보내기 목록 (등록 순서대로, 항목마다 승인 상태) */
export async function listReviewItems(projectId: string): Promise<ReviewEntry[]> {
  return Promise.all(reviewItems().map((item) => reviewEntry(item, projectId)));
}
