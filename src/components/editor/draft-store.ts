/**
 * 저장하지 않은 전사 수정(초안) 보관소 — 브라우저 탭 안의 모듈 전역 저장소.
 *
 * 작업공간 탭을 옮기면 편집기 컴포넌트가 사라지지만(Radix Tabs), 초안은 여기 남아 있어
 * 편집 탭으로 돌아오면 이어서 고칠 수 있다. 저장하지 않은 초안이 있으면 페이지를 떠날 때 브라우저 경고(beforeunload)를 띄운다.
 * 렌더 중에는 읽기만 하고(useSyncExternalStore), 쓰기는 이벤트 처리기에서만 한다.
 */
import { isDraftDirty, type Draft } from "./draft-model";

type Listener = () => void;

const drafts = new Map<string, Draft>();
const listeners = new Set<Listener>();
let unloadBound = false;

function onBeforeUnload(e: BeforeUnloadEvent) {
  e.preventDefault();
  // 일부 브라우저는 returnValue 를 설정해야 확인 창을 띄운다
  e.returnValue = "";
}

function syncUnloadGuard() {
  if (typeof window === "undefined") return;
  const dirty = [...drafts.values()].some(isDraftDirty);
  if (dirty && !unloadBound) {
    window.addEventListener("beforeunload", onBeforeUnload);
    unloadBound = true;
  } else if (!dirty && unloadBound) {
    window.removeEventListener("beforeunload", onBeforeUnload);
    unloadBound = false;
  }
}

export const draftStore = {
  get(mediaId: string): Draft | undefined {
    return drafts.get(mediaId);
  },
  set(mediaId: string, draft: Draft | undefined): void {
    if (draft) drafts.set(mediaId, draft);
    else drafts.delete(mediaId);
    syncUnloadGuard();
    for (const l of [...listeners]) l();
  },
  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  /** 저장하지 않은 변경이 있는 초안 */
  dirtyDrafts(): Draft[] {
    return [...drafts.values()].filter(isDraftDirty);
  },
};

/** 테스트용: 모든 초안 비우기 */
export function clearDraftsForTests(): void {
  drafts.clear();
  syncUnloadGuard();
  for (const l of [...listeners]) l();
}
