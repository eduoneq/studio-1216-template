/**
 * 전사 편집기를 떠나기 전 확인 (작업공간 탭 전환 등에서 사용).
 *
 *   import { requestLeaveEditor } from "@/components/editor/nav-guard";
 *   onValueChange={(v) => { const go = () => nav.goTo({ tab: v }); nav.tab === "editor" && v !== "editor" ? requestLeaveEditor(go) : go(); }}
 *
 * 저장하지 않은 수정이 없거나 편집기가 화면에 없으면 바로 proceed() 를 호출한다.
 * 있으면 편집기가 "저장하고 이동 / 저장하지 않고 이동 / 취소" 확인 창을 띄우고, 이동을 고르면 proceed() 를 호출한다.
 * (확인 없이 이동해도 초안은 draftStore 에 남아 편집 탭으로 돌아오면 이어서 고칠 수 있다)
 */
import { draftStore } from "./draft-store";

type LeaveHandler = (proceed: () => void) => void;

let handler: LeaveHandler | null = null;

/** 편집기가 화면에 있는 동안 확인 창을 띄우는 처리기를 등록한다 */
export function registerLeaveHandler(fn: LeaveHandler): () => void {
  handler = fn;
  return () => {
    if (handler === fn) handler = null;
  };
}

export function hasUnsavedTranscriptEdits(): boolean {
  return draftStore.dirtyDrafts().length > 0;
}

export function requestLeaveEditor(proceed: () => void): void {
  if (!handler || !hasUnsavedTranscriptEdits()) {
    proceed();
    return;
  }
  handler(proceed);
}
