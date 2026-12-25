import { describe, expect, it } from "vitest";
import { createDraft, hasInputErrors, inputErrorId, isDraftDirty, isDraftUsable, rebaseAfterSave, reduceDraft, HISTORY_LIMIT, type Draft } from "@/components/editor/draft-model";
import { splitSegment, toSavePayload, updateAt } from "@/lib/transcripts/edit-ops";
import { getTranscriptDTO, saveTranscriptEdits } from "@/lib/transcripts/repo";
import type { TranscriptDTO } from "@/lib/types";
import { seedProject, SAMPLE_SEGMENTS } from "./helpers";

function seeded(): { mediaId: string; t: TranscriptDTO } {
  const { media, transcript } = seedProject({ segments: SAMPLE_SEGMENTS });
  return { mediaId: media.id, t: transcript! };
}

function editText(d: Draft, index: number, text: string): Draft {
  return reduceDraft(d, { type: "edit", segments: updateAt(d.segments, index, { text }), coalesceKey: `text:${d.segments[index]!.key}` });
}

describe("편집 초안 (draft model)", () => {
  it("tracks dirtiness, coalesces typing in one field and supports undo/redo", () => {
    const { t } = seeded();
    let d = createDraft(t);
    expect(isDraftDirty(d)).toBe(false);
    d = editText(d, 0, "가");
    d = editText(d, 0, "가나");
    d = editText(d, 0, "가나다");
    expect(isDraftDirty(d)).toBe(true);
    expect(d.diff.changedKeys.has(t.segments[0]!.id)).toBe(true);
    // 같은 칸 연속 입력은 실행 취소 한 단계
    expect(d.past).toHaveLength(1);
    d = editText(d, 1, "다른 칸");
    expect(d.past).toHaveLength(2);

    d = reduceDraft(d, { type: "undo" });
    expect(d.segments[1]!.text).toBe(t.segments[1]!.text);
    expect(d.segments[0]!.text).toBe("가나다");
    d = reduceDraft(d, { type: "undo" });
    expect(isDraftDirty(d)).toBe(false);
    expect(reduceDraft(d, { type: "undo" })).toBe(d);
    d = reduceDraft(d, { type: "redo" });
    expect(d.segments[0]!.text).toBe("가나다");
    // 새 편집은 다시 실행 목록을 비운다
    d = editText(d, 2, "새로 고침");
    expect(d.future).toHaveLength(0);
  });

  it("discards back to the saved version and the discard itself can be undone", () => {
    const { t } = seeded();
    let d = editText(createDraft(t), 0, "바뀐 문장");
    d = reduceDraft(d, { type: "discard" });
    expect(isDraftDirty(d)).toBe(false);
    expect(d.segments).toBe(d.base);
    d = reduceDraft(d, { type: "undo" });
    expect(d.segments[0]!.text).toBe("바뀐 문장");
  });

  it("keeps the undo history bounded", () => {
    const { t } = seeded();
    let d = createDraft(t);
    for (let i = 0; i < HISTORY_LIMIT + 20; i++) {
      d = reduceDraft(d, { type: "edit", segments: updateAt(d.segments, 0, { startMs: i + 1 }) });
    }
    expect(d.past).toHaveLength(HISTORY_LIMIT);
  });

  it("stores and prunes time input errors", () => {
    const { t } = seeded();
    const key = t.segments[1]!.id;
    let d = reduceDraft(createDraft(t), { type: "inputError", field: inputErrorId(key, "startMs"), message: "시간 형식이 올바르지 않습니다." });
    expect(hasInputErrors(d)).toBe(true);
    // 다른 칸이 바뀌면 유지
    d = reduceDraft(d, { type: "edit", segments: updateAt(d.segments, 1, { endMs: 12_000 }) });
    expect(hasInputErrors(d)).toBe(true);
    // 해당 칸 값이 바뀌면(예: "현재 위치를 시작으로") 오류를 지운다
    d = reduceDraft(d, { type: "edit", segments: updateAt(d.segments, 1, { startMs: 4_500 }) });
    expect(hasInputErrors(d)).toBe(false);
    d = reduceDraft(d, { type: "inputError", field: inputErrorId(key, "endMs"), message: "x" });
    d = reduceDraft(d, { type: "inputError", field: inputErrorId(key, "endMs"), message: null });
    expect(hasInputErrors(d)).toBe(false);
  });

  it("is reused only while it matches the server version or has unsaved changes", () => {
    const { t } = seeded();
    const clean = createDraft(t);
    expect(isDraftUsable(clean, t)).toBe(true);
    const newer = { ...t, version: t.version + 1 };
    expect(isDraftUsable(clean, newer)).toBe(false);
    const dirty = editText(clean, 0, "고침");
    expect(isDraftUsable(dirty, newer)).toBe(true);
    expect(isDraftUsable(dirty, { ...t, id: "tr_other00000000" })).toBe(false);
    expect(isDraftUsable(undefined, t)).toBe(false);
  });

  it("rebases on the saved transcript keeping client keys for new rows (real save round-trip)", () => {
    const { mediaId, t } = seeded();
    let d = createDraft(t);
    const split = splitSegment(d.segments, 1, 10, "new-test-1");
    expect(split.ok).toBe(true);
    if (!split.ok) return;
    d = reduceDraft(d, { type: "edit", segments: split.segments });
    d = editText(d, 0, "인사말을 고쳤습니다.");
    const sent = d.segments;
    const saved = saveTranscriptEdits(mediaId, { baseVersion: d.baseVersion, segments: toSavePayload(sent) });
    expect(saved.version).toBe(2);
    expect(saved.segments).toHaveLength(SAMPLE_SEGMENTS.length + 1);

    const rebased = rebaseAfterSave(d, saved, sent);
    expect(isDraftDirty(rebased)).toBe(false);
    expect(rebased.baseVersion).toBe(2);
    // 새 문장: 화면 key 유지 + 서버 id 부여
    const newRow = rebased.segments[2]!;
    expect(newRow.key).toBe("new-test-1");
    expect(newRow.id).toBe(saved.segments[2]!.id);
    expect(newRow.edited).toBe(true);
    // 실행 취소 기록의 새 문장도 서버 id 로 바뀐다
    const pastWithNew = rebased.past.find((p) => p.some((s) => s.key === "new-test-1"));
    expect(pastWithNew?.find((s) => s.key === "new-test-1")?.id).toBe(saved.segments[2]!.id);
    // 다시 열기
    expect(getTranscriptDTO(mediaId)!.segments[0]!.text).toBe("인사말을 고쳤습니다.");
  });

  it("keeps edits typed while the save request was in flight as unsaved", () => {
    const { mediaId, t } = seeded();
    let d = editText(createDraft(t), 0, "저장할 내용");
    const sent = d.segments;
    const saved = saveTranscriptEdits(mediaId, { baseVersion: d.baseVersion, segments: toSavePayload(sent) });
    d = editText(d, 1, "저장 중에 더 고친 내용");
    const rebased = rebaseAfterSave(d, saved, sent);
    expect(rebased.baseVersion).toBe(saved.version);
    expect(isDraftDirty(rebased)).toBe(true);
    expect(rebased.diff.count).toBe(1);
    expect(rebased.segments[1]!.text).toBe("저장 중에 더 고친 내용");
  });
});
