/**
 * 전사 편집 초안(저장 전 작업본) 모델 — React 를 쓰지 않는 순수 함수 (단위 테스트 대상)
 *
 *  - base     : 서버에 저장된 버전(baseVersion)의 문장 — 변경 표시·충돌 감지 기준
 *  - segments : 화면에서 고치고 있는 문장
 *  - past/future : 실행 취소·다시 실행 (같은 칸을 이어서 고치면 한 단계로 합친다)
 *  - inputErrors : 형식이 틀린 시간 입력 ("<key>:startMs" → 메시지) — 저장을 막는다
 *  - serverIssues: 서버가 거부한 문장별 사유 (다음 수정 때 지운다)
 */
import { diffAgainstBase, fromSegmentDTOs, type DraftDiff, type EditSegment } from "@/lib/transcripts/edit-ops";
import type { TranscriptDTO } from "@/lib/types";

export const HISTORY_LIMIT = 100;

export type TimeField = "startMs" | "endMs";

export interface Draft {
  mediaId: string;
  transcriptId: string;
  baseVersion: number;
  base: EditSegment[];
  segments: EditSegment[];
  diff: DraftDiff;
  past: EditSegment[][];
  future: EditSegment[][];
  coalesceKey: string | null;
  inputErrors: Record<string, string>;
  serverIssues: Record<string, string[]>;
}

export type DraftAction =
  /** 새 문장 배열로 바꾼다 (edit-ops 결과). coalesceKey 가 직전과 같으면 실행 취소 단계를 합친다 */
  | { type: "edit"; segments: EditSegment[]; coalesceKey?: string | null }
  | { type: "undo" }
  | { type: "redo" }
  /** 저장본으로 되돌리기 (이것도 실행 취소할 수 있다) */
  | { type: "discard" }
  | { type: "inputError"; field: string; message: string | null }
  | { type: "serverIssues"; issues: Record<string, string[]> };

function emptyDiff(): DraftDiff {
  return { changedKeys: new Set(), added: 0, modified: 0, removed: 0, reordered: false, count: 0 };
}

export function inputErrorId(key: string, field: TimeField): string {
  return `${key}:${field}`;
}

export function createDraft(t: TranscriptDTO, keyOverrides?: Map<string, string>): Draft {
  const base = fromSegmentDTOs(t.segments, keyOverrides ? (s) => keyOverrides.get(s.id) : undefined);
  return {
    mediaId: t.mediaId,
    transcriptId: t.id,
    baseVersion: t.version,
    base,
    segments: base,
    diff: emptyDiff(),
    past: [],
    future: [],
    coalesceKey: null,
    inputErrors: {},
    serverIssues: {},
  };
}

const draftCache = new WeakMap<TranscriptDTO, Draft>();

/**
 * 서버 전사본 객체마다 하나의 초안을 돌려준다 — 화면(useDraft)과 편집 명령(controller)이 같은 문장 객체를 써야
 * 첫 입력 때 모든 행이 다시 그려지지 않는다(React.memo).
 */
export function draftFor(t: TranscriptDTO): Draft {
  let d = draftCache.get(t);
  if (!d) {
    d = createDraft(t);
    draftCache.set(t, d);
  }
  return d;
}

export function isDraftDirty(d: Draft | null | undefined): boolean {
  return Boolean(d && d.diff.count > 0);
}

export function hasInputErrors(d: Draft | null | undefined): boolean {
  return Boolean(d && Object.keys(d.inputErrors).length > 0);
}

/** 저장소에 남아 있는 초안을 이 서버 전사본 위에서 계속 쓸 수 있는지 (아니면 서버 내용으로 새로 시작) */
export function isDraftUsable(d: Draft | null | undefined, t: TranscriptDTO): d is Draft {
  return Boolean(d && d.transcriptId === t.id && (isDraftDirty(d) || d.baseVersion === t.version));
}

function pushLimited(list: EditSegment[][], item: EditSegment[]): EditSegment[][] {
  const next = list.length >= HISTORY_LIMIT ? list.slice(list.length - HISTORY_LIMIT + 1) : list.slice();
  next.push(item);
  return next;
}

/** 값이 바뀐(또는 사라진) 칸의 입력 오류는 지운다 — 칸이 새 값을 보여 주기 때문 */
function pruneInputErrors(errors: Record<string, string>, prev: EditSegment[], next: EditSegment[]): Record<string, string> {
  const ids = Object.keys(errors);
  if (!ids.length) return errors;
  const prevByKey = new Map(prev.map((s) => [s.key, s]));
  const nextByKey = new Map(next.map((s) => [s.key, s]));
  const out: Record<string, string> = {};
  let changed = false;
  for (const id of ids) {
    const cut = id.lastIndexOf(":");
    const key = id.slice(0, cut);
    const field = id.slice(cut + 1) as TimeField;
    const a = prevByKey.get(key);
    const b = nextByKey.get(key);
    if (!b || !a || a[field] !== b[field]) {
      changed = true;
      continue;
    }
    out[id] = errors[id]!;
  }
  return changed ? out : errors;
}

function withSegments(d: Draft, segments: EditSegment[], patch: Partial<Draft>): Draft {
  return {
    ...d,
    ...patch,
    segments,
    diff: segments === d.base ? emptyDiff() : diffAgainstBase(d.base, segments),
    inputErrors: patch.inputErrors ?? pruneInputErrors(d.inputErrors, d.segments, segments),
  };
}

export function reduceDraft(d: Draft, a: DraftAction): Draft {
  switch (a.type) {
    case "edit": {
      if (a.segments === d.segments) return d;
      const coalesceKey = a.coalesceKey ?? null;
      const coalesce = coalesceKey !== null && coalesceKey === d.coalesceKey;
      return withSegments(d, a.segments, {
        past: coalesce ? d.past : pushLimited(d.past, d.segments),
        future: [],
        coalesceKey,
        serverIssues: {},
      });
    }
    case "undo": {
      const prev = d.past[d.past.length - 1];
      if (!prev) return d;
      return withSegments(d, prev, {
        past: d.past.slice(0, -1),
        future: [d.segments, ...d.future].slice(0, HISTORY_LIMIT),
        coalesceKey: null,
        serverIssues: {},
      });
    }
    case "redo": {
      const [next, ...rest] = d.future;
      if (!next) return d;
      return withSegments(d, next, { past: pushLimited(d.past, d.segments), future: rest, coalesceKey: null, serverIssues: {} });
    }
    case "discard": {
      if (d.segments === d.base && !hasInputErrors(d) && !Object.keys(d.serverIssues).length) return d;
      return withSegments(d, d.base, {
        past: d.segments === d.base ? d.past : pushLimited(d.past, d.segments),
        future: [],
        coalesceKey: null,
        inputErrors: {},
        serverIssues: {},
      });
    }
    case "inputError": {
      const cur = d.inputErrors[a.field];
      if (a.message === null) {
        if (cur === undefined) return d;
        const next = { ...d.inputErrors };
        delete next[a.field];
        return { ...d, inputErrors: next };
      }
      if (cur === a.message) return d;
      return { ...d, inputErrors: { ...d.inputErrors, [a.field]: a.message } };
    }
    case "serverIssues":
      return { ...d, serverIssues: a.issues };
  }
}

/**
 * 저장 성공 후: 서버가 돌려준 전사본을 새 기준(base)으로 삼는다.
 * 보낸 문장(sent)과 저장된 문장은 순서가 같으므로 위치로 짝지어, 새 문장의 화면 key 를 유지하고 서버 id 를 붙인다
 * (포커스·스크롤이 흔들리지 않게). 저장 요청 중에 더 고친 내용이 있으면 그 내용은 저장 안 됨 상태로 남긴다.
 */
export function rebaseAfterSave(cur: Draft, saved: TranscriptDTO, sent: EditSegment[]): Draft {
  const keyById = new Map<string, string>();
  const idByKey = new Map<string, string>();
  if (saved.segments.length === sent.length) {
    saved.segments.forEach((s, i) => {
      const k = sent[i]!.key;
      keyById.set(s.id, k);
      if (sent[i]!.id === null) idByKey.set(k, s.id);
    });
  }
  // 내용·표시가 그대로인 문장은 보낸 객체를 그대로 써서 바뀐 행만 다시 그린다
  const base = saved.segments.map((s, i): EditSegment => {
    const key = keyById.get(s.id) ?? s.id;
    const prev = sent[i];
    if (prev && prev.id === s.id && prev.key === key && prev.edited === s.edited && prev.text === s.text && prev.startMs === s.startMs && prev.endMs === s.endMs && prev.speaker === s.speaker) {
      return prev;
    }
    return { key, id: s.id, startMs: s.startMs, endMs: s.endMs, speaker: s.speaker, text: s.text, edited: s.edited };
  });
  const patch = (list: EditSegment[]): EditSegment[] =>
    idByKey.size ? list.map((s) => (s.id === null && idByKey.has(s.key) ? { ...s, id: idByKey.get(s.key)! } : s)) : list;
  const unchanged = cur.segments === sent;
  const segments = unchanged ? base : patch(cur.segments);
  return {
    ...cur,
    transcriptId: saved.id,
    baseVersion: saved.version,
    base,
    segments,
    diff: unchanged ? emptyDiff() : diffAgainstBase(base, segments),
    past: idByKey.size ? cur.past.map(patch) : cur.past,
    future: idByKey.size ? cur.future.map(patch) : cur.future,
    coalesceKey: unchanged ? null : cur.coalesceKey,
    // 저장 중에 새로 입력한 잘못된 시간 칸은 그대로 남아 있으므로 오류도 유지한다
    inputErrors: cur.inputErrors,
    serverIssues: {},
  };
}
