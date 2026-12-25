"use client";

/**
 * 편집 명령 모음 — 문장 행·도구 모음·단축키가 함께 쓰는 안정된 객체.
 *
 * 렌더 값에 기대지 않고, 호출 시점에 최신 초안(draftStore)과 서버 전사본(Query 캐시)을 읽어 처리한다.
 * 그래서 "시간 칸 blur → 저장 클릭"처럼 한 이벤트 안에서 이어지는 동작도 최신 값을 본다.
 */
import type { QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { qk } from "@/lib/client/queries";
import {
  deleteSegment,
  insertSegment,
  mergeWithNext,
  renameSpeakerInSegments,
  replaceAll as replaceAllOp,
  replaceMatch,
  snapMs,
  sortByStartTime,
  speakerNames,
  splitSegment,
  updateAt,
  type EditSegment,
  type TextMatch,
} from "@/lib/transcripts/edit-ops";
import type { TranscriptDTO } from "@/lib/types";
import { draftFor, inputErrorId, isDraftUsable, reduceDraft, type Draft, type DraftAction, type TimeField } from "./draft-model";
import { draftStore } from "./draft-store";
import type { PlayerStore } from "./player-store";

export type RowField = "text" | "startMs" | "endMs" | "speaker";

let keySeq = 0;
/** 새 문장의 화면 key (서버 id 와 겹치지 않는 접두사) */
export function newSegmentKey(): string {
  keySeq += 1;
  return `new-${keySeq}-${Math.random().toString(36).slice(2, 8)}`;
}

function cssEscape(v: string): string {
  return typeof CSS !== "undefined" && CSS.escape ? CSS.escape(v) : v.replace(/["\\]/g, "\\$&");
}

export function rowElement(key: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-seg-key="${cssEscape(key)}"]`);
}

export interface EditorController {
  readonly mediaId: string;
  readonly player: PlayerStore;
  /** 지금 화면에 보이는 초안 (저장소에 있으면 그것, 없으면 서버 전사본으로 새로 만든 것) */
  resolve(): Draft | null;
  dispatch(action: DraftAction): Draft | null;
  setDurationMs(ms: number | null): void;
  getDurationMs(): number | null;

  setText(key: string, text: string): void;
  setSpeaker(key: string, speaker: string): void;
  setTime(key: string, field: TimeField, ms: number | null): void;
  setTimeFromPlayer(key: string, field: TimeField): void;
  setInputError(key: string, field: TimeField, message: string | null): void;

  split(key: string, caret: number): boolean;
  merge(key: string): boolean;
  insert(key: string | null, where: "before" | "after"): boolean;
  remove(key: string): boolean;
  sortByTime(): boolean;

  replaceOne(match: TextMatch, replacement: string): void;
  replaceAll(query: string, replacement: string, opts: { caseSensitive?: boolean }): number;
  renameSpeaker(from: string | null, to: string): number;
  speakerNames(): string[];

  undo(): void;
  redo(): void;
  discard(): void;

  playFrom(key: string): void;
  focusRow(key: string, field?: RowField, caret?: "start" | "end"): void;
  hasPendingFocus(): boolean;

  /**
   * 읽기·교정 모드: 평소에는 화자와 글만 보이고, 문장을 '시간·화자 고치기'로 펼쳤을 때(또는 모두 펼치기)만
   * 시간 칸·현재 위치 버튼·화자 칸이 나온다. 다른 칸으로 초점을 옮기라는 요청(focusRow)은 그 문장을 먼저 펼친다.
   */
  isExpanded(key: string): boolean;
  setExpanded(key: string, open: boolean): void;
  /** 모든 문장 펼치기 (시간 편집 모드) */
  isExpandAll(): boolean;
  setExpandAll(open: boolean): void;
  subscribeExpanded(listener: () => void): () => void;
}

export function createEditorController(opts: { mediaId: string; queryClient: QueryClient; player: PlayerStore; durationMs: number | null }): EditorController {
  const { mediaId, queryClient, player } = opts;
  let durationMs = opts.durationMs;
  /** 포커스를 옮기는 중인 시각 한계 — 메뉴가 닫히며 트리거로 포커스를 되돌리는 것(Radix)을 이 동안 막는다 */
  let pendingFocusUntil = 0;
  /** 펼친 문장(시간·화자 편집 칸이 보이는 문장) */
  let expanded = new Set<string>();
  let expandAll = false;
  const expandListeners = new Set<() => void>();
  const emitExpanded = () => {
    for (const l of [...expandListeners]) l();
  };

  const resolve = (): Draft | null => {
    const t = queryClient.getQueryData<TranscriptDTO | null>(qk.transcript(mediaId));
    const stored = draftStore.get(mediaId);
    if (!t) return stored ?? null;
    return isDraftUsable(stored, t) ? stored : draftFor(t);
  };

  const dispatch = (action: DraftAction): Draft | null => {
    const d = resolve();
    if (!d) return null;
    const next = reduceDraft(d, action);
    if (next !== d) draftStore.set(mediaId, next);
    return next;
  };

  const edit = (segments: EditSegment[], coalesceKey: string | null = null) => dispatch({ type: "edit", segments, coalesceKey });

  const locate = (key: string): { d: Draft; i: number } | null => {
    const d = resolve();
    if (!d) return null;
    const i = d.segments.findIndex((s) => s.key === key);
    return i >= 0 ? { d, i } : null;
  };

  const c: EditorController = {
    mediaId,
    player,
    resolve,
    dispatch,
    setDurationMs(ms) {
      durationMs = ms;
    },
    getDurationMs: () => durationMs,

    setText(key, text) {
      const at = locate(key);
      if (at) edit(updateAt(at.d.segments, at.i, { text }), `text:${key}`);
    },
    setSpeaker(key, speaker) {
      const at = locate(key);
      if (at) edit(updateAt(at.d.segments, at.i, { speaker }), `speaker:${key}`);
    },
    setTime(key, field, ms) {
      const at = locate(key);
      if (!at) return;
      edit(updateAt(at.d.segments, at.i, field === "startMs" ? { startMs: ms } : { endMs: ms }));
      dispatch({ type: "inputError", field: inputErrorId(key, field), message: null });
    },
    setTimeFromPlayer(key, field) {
      if (!player.getMedia()) {
        toast.error("재생할 녹음이 없어 현재 위치를 알 수 없어요");
        return;
      }
      c.setTime(key, field, snapMs(player.getCurrentMs()));
    },
    setInputError(key, field, message) {
      dispatch({ type: "inputError", field: inputErrorId(key, field), message });
    },

    split(key, caret) {
      const at = locate(key);
      if (!at) return false;
      const r = splitSegment(at.d.segments, at.i, caret, newSegmentKey());
      if (!r.ok) {
        toast.error(r.reason);
        return false;
      }
      edit(r.segments);
      if (r.focusKey) c.focusRow(r.focusKey, "text", "start");
      return true;
    },
    merge(key) {
      const at = locate(key);
      if (!at) return false;
      const r = mergeWithNext(at.d.segments, at.i);
      if (!r.ok) {
        toast.error(r.reason);
        return false;
      }
      edit(r.segments);
      if (r.note) toast.info(r.note);
      if (r.focusKey) c.focusRow(r.focusKey, "text", "end");
      return true;
    },
    insert(key, where) {
      const d = resolve();
      if (!d) return false;
      const i = key === null ? d.segments.length - 1 : d.segments.findIndex((s) => s.key === key);
      if (key !== null && i < 0) return false;
      const r = insertSegment(d.segments, where === "before" ? i - 1 : i, newSegmentKey(), { durationMs });
      if (!r.ok) {
        toast.error(r.reason);
        return false;
      }
      edit(r.segments);
      if (r.focusKey) c.focusRow(r.focusKey, "text");
      return true;
    },
    remove(key) {
      const at = locate(key);
      if (!at) return false;
      const r = deleteSegment(at.d.segments, at.i);
      if (!r.ok) {
        toast.error(r.reason);
        return false;
      }
      edit(r.segments);
      toast.success(`${at.i + 1}번 문장을 삭제했어요`, { action: { label: "실행 취소", onClick: () => c.undo() } });
      if (r.focusKey) c.focusRow(r.focusKey, "text");
      return true;
    },
    sortByTime() {
      const d = resolve();
      if (!d) return false;
      const next = sortByStartTime(d.segments);
      if (next === d.segments) {
        toast.info("이미 시작 시간 순서예요");
        return false;
      }
      edit(next);
      toast.success("시작 시간 순서로 정렬했어요", { action: { label: "실행 취소", onClick: () => c.undo() } });
      return true;
    },

    replaceOne(match, replacement) {
      const d = resolve();
      if (d) edit(replaceMatch(d.segments, match, replacement));
    },
    replaceAll(query, replacement, o) {
      const d = resolve();
      if (!d) return 0;
      const r = replaceAllOp(d.segments, query, replacement, o);
      if (r.count) edit(r.segments);
      return r.count;
    },
    renameSpeaker(from, to) {
      const d = resolve();
      if (!d) return 0;
      const r = renameSpeakerInSegments(d.segments, from, to);
      if (r.count) edit(r.segments);
      return r.count;
    },
    speakerNames: () => speakerNames(resolve()?.segments ?? []),

    undo: () => void dispatch({ type: "undo" }),
    redo: () => void dispatch({ type: "redo" }),
    discard: () => void dispatch({ type: "discard" }),

    playFrom(key) {
      const at = locate(key);
      if (!at) return;
      const s = at.d.segments[at.i]!;
      if (s.startMs === null) {
        toast.info("이 문장에는 시작 시간이 없어 처음부터 재생해요");
        player.playFrom(0);
        return;
      }
      player.playFrom(s.startMs);
    },
    focusRow(key, field = "text", caret) {
      pendingFocusUntil = performance.now() + 600;
      if (field !== "text") c.setExpanded(key, true);
      const apply = (attempt: number) => {
        const target = rowElement(key)?.querySelector<HTMLElement>(`[data-field="${field}"]`);
        if (!target) {
          if (attempt < 4) requestAnimationFrame(() => apply(attempt + 1));
          return;
        }
        target.focus({ preventScroll: true });
        target.scrollIntoView({ block: "nearest" });
        if (caret && target instanceof HTMLTextAreaElement) {
          const pos = caret === "start" ? 0 : target.value.length;
          target.setSelectionRange(pos, pos);
        }
      };
      requestAnimationFrame(() => apply(0));
    },
    hasPendingFocus: () => performance.now() < pendingFocusUntil,
    isExpanded: (key) => expandAll || expanded.has(key),
    setExpanded(key, open) {
      if (expandAll && !open) {
        // 모두 펼친 상태에서 한 문장만 접으면: 나머지는 펼친 채로 두고 '모두 펼치기'만 끈다
        expanded = new Set((resolve()?.segments ?? []).map((s) => s.key).filter((k) => k !== key));
        expandAll = false;
        emitExpanded();
        return;
      }
      if (expanded.has(key) === open) return;
      expanded = new Set(expanded);
      if (open) expanded.add(key);
      else expanded.delete(key);
      emitExpanded();
    },
    isExpandAll: () => expandAll,
    setExpandAll(open) {
      if (expandAll === open) return;
      expandAll = open;
      if (!open) expanded = new Set();
      emitExpanded();
    },
    subscribeExpanded(listener) {
      expandListeners.add(listener);
      return () => {
        expandListeners.delete(listener);
      };
    },
  };
  return c;
}
