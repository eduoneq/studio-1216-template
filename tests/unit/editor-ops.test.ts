import { describe, expect, it } from "vitest";
import {
  buildVersionTimeline,
  deleteSegment,
  diffAgainstBase,
  findActiveIndex,
  findIssues,
  findMatches,
  findNearestIndex,
  formatTimeInput,
  fromSegmentDTOs,
  insertSegment,
  isOutOfOrder,
  listSpeakers,
  mergeWithNext,
  normalizeText,
  parseServerIssues,
  parseTimeInput,
  renameSpeakerInSegments,
  renumber,
  replaceAll,
  replaceMatch,
  segmentIssues,
  snapMs,
  sortByStartTime,
  splitSegment,
  toSavePayload,
  updateAt,
  type EditSegment,
} from "@/lib/transcripts/edit-ops";
import { validateSegments } from "@/lib/transcripts/repo";
import type { RevisionDTO } from "@/lib/types";

function seg(key: string, startMs: number | null, endMs: number | null, text: string, speaker: string | null = "김대표", id: string | null = key): EditSegment {
  return { key, id, startMs, endMs, speaker, text, edited: false };
}

const BASE: EditSegment[] = [
  seg("a", 0, 4200, "오늘 인터뷰에 응해 주셔서 감사합니다.", "인터뷰어"),
  seg("b", 4200, 11800, "대학 때부터 지역 공방들이 온라인 판로가 없어 문을 닫는 걸 보고 플랫폼을 만들고 싶었습니다."),
  seg("c", 11800, 17500, "처음 1년 동안 가장 어려웠던 점은 무엇이었나요?", "인터뷰어"),
  seg("d", 17500, 26000, "자금보다 사람을 구하는 게 더 어려웠어요."),
];

describe("나누기 (split)", () => {
  it("splits at the caret and divides the time by character ratio (0.01s steps)", () => {
    const text = "가나다라마 바사아자차";
    const r = splitSegment([seg("x", 1000, 3000, text)], 0, 5, "new1");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const [a, b] = r.segments;
    expect(a!.text).toBe("가나다라마");
    expect(b!.text).toBe("바사아자차");
    // 5 : 5 → 정확히 가운데
    expect(a!.endMs).toBe(2000);
    expect(b!.startMs).toBe(2000);
    expect(b!.endMs).toBe(3000);
    // 앞부분은 id 유지, 뒷부분은 새 문장
    expect(a!.id).toBe("x");
    expect(b!.id).toBeNull();
    expect(b!.key).toBe("new1");
    expect(b!.speaker).toBe("김대표");
    expect(r.focusKey).toBe("new1");
  });

  it("rounds the split point to 10ms and keeps it inside the segment", () => {
    const r = splitSegment([seg("x", 0, 1001, "가나다")], 0, 1, "n");
    expect(r.ok && r.segments[0]!.endMs).toBe(330);
    expect(r.ok && r.segments[1]!.startMs).toBe(330);
  });

  it("refuses to split at the very start or end", () => {
    const s = [seg("x", 0, 1000, "문장 하나")];
    expect(splitSegment(s, 0, 0, "n").ok).toBe(false);
    expect(splitSegment(s, 0, 5, "n").ok).toBe(false);
    expect(splitSegment(s, 0, 2, "n").ok).toBe(true);
    const r = splitSegment(s, 0, 99, "n");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain("커서");
  });

  it("keeps outer times when the segment has incomplete times", () => {
    const r = splitSegment([seg("x", 500, null, "앞 뒤")], 0, 1, "n");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.segments.map((s) => [s.startMs, s.endMs])).toEqual([
      [500, null],
      [null, null],
    ]);
  });
});

describe("합치기 · 추가 · 삭제", () => {
  it("merges with the next segment covering both time ranges", () => {
    const r = mergeWithNext(BASE, 1);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.segments).toHaveLength(3);
    const m = r.segments[1]!;
    expect(m.id).toBe("b");
    expect(m.startMs).toBe(4200);
    expect(m.endMs).toBe(17500);
    expect(m.text).toBe(`${BASE[1]!.text} ${BASE[2]!.text}`);
    // 화자가 다르면 앞 문장 화자 유지 + 안내
    expect(m.speaker).toBe("김대표");
    expect(r.note).toContain("김대표");
    expect(mergeWithNext(BASE, 3).ok).toBe(false);
    // 입력 배열은 바뀌지 않는다
    expect(BASE).toHaveLength(4);
  });

  it("inserts an empty segment in the gap after a segment", () => {
    const r = insertSegment(BASE, 1, "n1", { durationMs: 30_000 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.segments).toHaveLength(5);
    const n = r.segments[2]!;
    expect(n).toMatchObject({ key: "n1", id: null, text: "", startMs: 11800, endMs: 11800 + 2000, speaker: "김대표" });
    // 맨 앞
    const top = insertSegment(BASE, -1, "n0");
    expect(top.ok && top.segments[0]).toMatchObject({ key: "n0", startMs: 0, endMs: 2000 });
    // 다음 문장 시작까지 빈 구간이 있으면 그 구간을 채운다
    const gap = insertSegment([seg("a", 0, 1000, "가"), seg("b", 5000, 6000, "나")], 0, "g");
    expect(gap.ok && gap.segments[1]).toMatchObject({ startMs: 1000, endMs: 5000 });
    // 파일 길이를 넘지 않는다
    const end = insertSegment([seg("a", 0, 9500, "가")], 0, "e", { durationMs: 10_000 });
    expect(end.ok && end.segments[1]).toMatchObject({ startMs: 9500, endMs: 10_000 });
    // 시간 정보가 없는 전사본이면 시간도 비운다
    const untimed = insertSegment([seg("a", null, null, "가")], 0, "u");
    expect(untimed.ok && untimed.segments[1]).toMatchObject({ startMs: null, endMs: null });
  });

  it("deletes a segment but never the last one", () => {
    const r = deleteSegment(BASE, 1);
    expect(r.ok && r.segments.map((s) => s.key)).toEqual(["a", "c", "d"]);
    expect(r.ok && r.focusKey).toBe("c");
    expect(deleteSegment(BASE, 3).ok && deleteSegment(BASE, 3)).toMatchObject({ focusKey: "c" });
    expect(deleteSegment([BASE[0]!], 0).ok).toBe(false);
  });

  it("renumbers and sorts by start time (stable, untimed rows follow their predecessor)", () => {
    expect(renumber(BASE).map((s) => s.idx)).toEqual([0, 1, 2, 3]);
    const shuffled = [BASE[2]!, seg("z", null, null, "시간 없음"), BASE[0]!, BASE[1]!];
    expect(isOutOfOrder(shuffled)).toBe(true);
    expect(sortByStartTime(shuffled).map((s) => s.key)).toEqual(["a", "b", "c", "z"]);
    expect(sortByStartTime(BASE)).toBe(BASE);
    expect(isOutOfOrder(BASE)).toBe(false);
  });

  it("updateAt returns the same array when nothing changes", () => {
    expect(updateAt(BASE, 0, { text: BASE[0]!.text })).toBe(BASE);
    const next = updateAt(BASE, 0, { startMs: 100 });
    expect(next).not.toBe(BASE);
    expect(next[0]!.startMs).toBe(100);
    expect(next[1]).toBe(BASE[1]);
  });
});

describe("검증 · 경고", () => {
  it("blocks the same things the server rejects (validateSegments parity)", () => {
    const cases: EditSegment[] = [
      seg("1", 1000, 500, "끝이 시작보다 빠름"),
      seg("2", null, null, "   "),
      seg("3", 0, 999_999, "파일 길이 초과"),
      seg("4", -5, 100, "음수"),
      seg("5", 100, 200, "정상"),
      seg("6", 9_000, 12_000, "허용 오차 안"),
    ];
    const report = findIssues(cases, { durationMs: 10_000 });
    const serverIdx = validateSegments(toSavePayload(cases).map((s, i) => ({ ...s, text: cases[i]!.text })), 10_000).map((i) => i.index);
    const clientIdx = cases.map((s, i) => (report.byKey.get(s.key)?.some((x) => x.level === "error") ? i : -1)).filter((i) => i >= 0);
    expect(clientIdx).toEqual([...new Set(serverIdx)]);
    expect(report.errorKeys).toEqual(["1", "2", "3", "4"]);
    expect(report.byKey.get("1")!.find((x) => x.level === "error")!.message).toContain("끝 시간이 시작 시간보다 빨라요");
    expect(report.byKey.get("3")!.find((x) => x.level === "error")!.message).toContain("녹음 길이(00:10)");
  });

  it("warns (without blocking) about overlaps, order and missing times", () => {
    const overlap = segmentIssues(seg("b", 3700, 5000, "겹침"), { startMs: 0, endMs: 4000 }, { durationMs: null, timed: true });
    expect(overlap).toEqual([{ field: "start", level: "warning", message: "앞 문장과 0.3초 겹쳐요" }]);
    const order = segmentIssues(seg("b", 100, 500, "순서"), { startMs: 1000, endMs: 2000 }, { durationMs: null, timed: true });
    expect(order[0]!.message).toContain("먼저 시작");
    const missing = segmentIssues(seg("b", null, 500, "시간 없음"), undefined, { durationMs: null, timed: true });
    expect(missing).toEqual([{ field: "start", level: "warning", message: "시작 시간이 없어요" }]);
    // 시간 정보가 없는 전사본은 "시간 없음" 경고를 하지 않는다
    expect(segmentIssues(seg("b", null, null, "가"), undefined, { durationMs: null, timed: false })).toEqual([]);
    const report = findIssues([seg("a", 0, 4000, "가"), seg("b", 3700, 5000, "나")], { durationMs: null });
    expect(report.errorCount).toBe(0);
    expect(report.warningCount).toBe(1);
    expect(report.warningKeys).toEqual(["b"]);
  });

  it("recomputes cached issues when the previous segment or options change", () => {
    const a = seg("a", 0, 1000, "가");
    const b = seg("b", 1500, 2000, "나");
    expect(findIssues([a, b], { durationMs: null }).warningCount).toBe(0);
    // 같은 b 객체라도 앞 문장 끝이 늘어나면 겹침 경고가 새로 계산된다
    const a2 = { ...a, endMs: 1800 };
    expect(findIssues([a2, b], { durationMs: null }).byKey.get("b")?.[0]?.message).toBe("앞 문장과 0.3초 겹쳐요");
    expect(findIssues([a, b], { durationMs: null }).warningCount).toBe(0);
    // 파일 길이가 바뀌면 상한 검사도 다시 (파일 길이 + 2초까지 허용)
    const c = seg("c", 1500, 9000, "다");
    expect(findIssues([a, c], { durationMs: 5000 }).errorKeys).toEqual(["c"]);
    expect(findIssues([a, c], { durationMs: 8000 }).errorKeys).toEqual([]);
  });

  it("parses server INVALID_SEGMENTS details into row positions", () => {
    const m = parseServerIssues("2번째 문장이 비어 있습니다.\n5번째 문장의 끝 시간이 시작 시간보다 빠릅니다.", "2번째 문장이 비어 있습니다.");
    expect([...m.keys()]).toEqual([1, 4]);
    expect(m.get(1)).toEqual(["2번째 문장이 비어 있습니다."]);
  });
});

describe("시간 입력", () => {
  it("accepts MM:SS.ss, H:MM:SS, seconds and empty", () => {
    expect(parseTimeInput("01:23.45")).toEqual({ ok: true, ms: 83_450 });
    expect(parseTimeInput("1:02:03")).toEqual({ ok: true, ms: 3_723_000 });
    expect(parseTimeInput("83.5")).toEqual({ ok: true, ms: 83_500 });
    expect(parseTimeInput("83,5")).toEqual({ ok: true, ms: 83_500 });
    expect(parseTimeInput(" 00:04.2 ")).toEqual({ ok: true, ms: 4_200 });
    expect(parseTimeInput("")).toEqual({ ok: true, ms: null });
    const bad = parseTimeInput("1:75");
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.message).toContain("시간 형식");
    expect(parseTimeInput("abc").ok).toBe(false);
  });

  it("formats for the input and round-trips", () => {
    expect(formatTimeInput(4200)).toBe("00:04.20");
    expect(formatTimeInput(null)).toBe("");
    expect(formatTimeInput(3_723_450)).toBe("1:02:03.45");
    for (const ms of [0, 4200, 59_990, 61_010, 3_723_450]) {
      const r = parseTimeInput(formatTimeInput(ms));
      expect(r.ok && r.ms).toBe(ms);
    }
    expect(snapMs(3456)).toBe(3460);
    expect(snapMs(-3)).toBe(0);
  });
});

describe("찾기 · 바꾸기", () => {
  const segs = [seg("a", 0, 1, "Apple 사과 apple"), seg("b", 1, 2, "가격은 $5 (할인)"), seg("c", 2, 3, "사과나무")];

  it("finds case-insensitive matches with offsets, escaping regex characters", () => {
    expect(findMatches(segs, "apple").map((m) => [m.key, m.start, m.end])).toEqual([
      ["a", 0, 5],
      ["a", 9, 14],
    ]);
    expect(findMatches(segs, "apple", { caseSensitive: true })).toHaveLength(1);
    expect(findMatches(segs, "$5 (").map((m) => m.key)).toEqual(["b"]);
    expect(findMatches(segs, "사과").map((m) => m.key)).toEqual(["a", "c"]);
    expect(findMatches(segs, "  ")).toEqual([]);
  });

  it("replaces one match or all matches without interpreting $ patterns", () => {
    const [first] = findMatches(segs, "사과");
    const one = replaceMatch(segs, first!, "배");
    expect(one[0]!.text).toBe("Apple 배 apple");
    expect(one[2]).toBe(segs[2]);
    const all = replaceAll(segs, "apple", "$&-포도");
    expect(all.count).toBe(2);
    expect(all.segments[0]!.text).toBe("$&-포도 사과 $&-포도");
    expect(all.segments[1]).toBe(segs[1]);
    expect(replaceAll(segs, "없는말", "x")).toEqual({ segments: segs, count: 0 });
  });
});

describe("화자", () => {
  it("lists speakers in order of appearance with counts and renames in bulk", () => {
    const segs = [seg("a", 0, 1, "가", "SPEAKER_00"), seg("b", 1, 2, "나", "SPEAKER_01"), seg("c", 2, 3, "다", null), seg("d", 3, 4, "라", " SPEAKER_00 ")];
    expect(listSpeakers(segs)).toEqual([
      { name: "SPEAKER_00", count: 2 },
      { name: "SPEAKER_01", count: 1 },
      { name: null, count: 1 },
    ]);
    const r = renameSpeakerInSegments(segs, "SPEAKER_00", "인터뷰어");
    expect(r.count).toBe(2);
    expect(r.segments.map((s) => s.speaker)).toEqual(["인터뷰어", "SPEAKER_01", null, "인터뷰어"]);
    expect(renameSpeakerInSegments(segs, null, "김대표").segments[2]!.speaker).toBe("김대표");
    expect(renameSpeakerInSegments(segs, "SPEAKER_01", "").segments[1]!.speaker).toBeNull();
    expect(renameSpeakerInSegments(segs, "SPEAKER_01", "SPEAKER_01").count).toBe(0);
  });
});

describe("재생 위치 → 문장", () => {
  it("finds the segment containing the time, handling gaps, overlaps and missing ends", () => {
    const segs = [seg("a", 0, 1000, "가"), seg("b", 2000, null, "나"), seg("c", 3000, 4000, "다"), seg("d", 3500, 5000, "라")];
    expect(findActiveIndex(segs, 500)).toBe(0);
    expect(findActiveIndex(segs, 1500)).toBe(-1);
    // 끝 시간이 없으면 다음 문장 시작까지
    expect(findActiveIndex(segs, 2500)).toBe(1);
    // 겹치면 나중에 시작한 문장
    expect(findActiveIndex(segs, 3600)).toBe(3);
    expect(findActiveIndex(segs, 6000)).toBe(-1);
    expect(findNearestIndex(segs, 1500)).toBe(0);
    expect(findNearestIndex(segs, 6000)).toBe(3);
    expect(findNearestIndex([seg("x", 5000, 6000, "가")], 100)).toBe(0);
  });
});

describe("저장본 대비 변경", () => {
  it("counts added, modified, removed and reordered segments", () => {
    expect(diffAgainstBase(BASE, BASE).count).toBe(0);
    // 공백만 다른 것은 변경이 아니다 (서버가 정리한다)
    expect(diffAgainstBase(BASE, updateAt(BASE, 0, { text: `  ${BASE[0]!.text}  ` })).count).toBe(0);
    const edited = updateAt(BASE, 1, { startMs: 4300 });
    const withNew = [...edited, seg("n", 26000, 27000, "새 문장", null, null)];
    const d = diffAgainstBase(BASE, withNew.filter((s) => s.key !== "c"));
    expect(d).toMatchObject({ added: 1, modified: 1, removed: 1, reordered: false, count: 3 });
    expect([...d.changedKeys].sort()).toEqual(["b", "n"]);
    const swapped = [BASE[1]!, BASE[0]!, BASE[2]!, BASE[3]!];
    expect(diffAgainstBase(BASE, swapped)).toMatchObject({ reordered: true, count: 1 });
  });

  it("builds the save payload (normalized text and speaker, no id for new rows)", () => {
    const payload = toSavePayload([seg("a", 10.4, 20.6, "  여러   칸   공백 ", "  인터뷰어 "), seg("n", null, null, "새", null, null)]);
    expect(payload).toEqual([
      { id: "a", startMs: 10, endMs: 21, speaker: "인터뷰어", text: "여러 칸 공백" },
      { startMs: null, endMs: null, speaker: null, text: "새" },
    ]);
    expect(normalizeText(" a \n b ")).toBe("a b");
  });

  it("maps DTOs to editable segments with optional key overrides", () => {
    const dto = [{ id: "sg_1", idx: 0, startMs: 0, endMs: 1, speaker: null, text: "가", confidence: 0.9, edited: true }];
    expect(fromSegmentDTOs(dto)[0]).toEqual({ key: "sg_1", id: "sg_1", startMs: 0, endMs: 1, speaker: null, text: "가", edited: true });
    expect(fromSegmentDTOs(dto, () => "new-1")[0]!.key).toBe("new-1");
  });
});

describe("수정 이력 타임라인", () => {
  const rev = (id: string, version: number, reason: RevisionDTO["reason"], createdAt: number, segmentCount = 4): RevisionDTO => ({ id, version, reason, createdAt, segmentCount });

  it("merges duplicate snapshots and labels how each version was created", () => {
    // 최초 전사(v1) → 저장(v2) → 저장(v3) → v1 복원(v4) → 재전사(v5)
    const revisions = [
      rev("s1", 1, "initial", 1000),
      rev("s2", 1, "save", 2000),
      rev("s3", 2, "save", 3000, 5),
      rev("s4", 3, "restore", 4000),
      rev("s5", 4, "retranscribe", 5000),
      rev("s6", 5, "initial", 5001, 7),
    ];
    const t = buildVersionTimeline(revisions, { version: 5, updatedAt: 5001, segmentCount: 7 });
    expect(t.map((e) => [e.version, e.reason, e.createdAt, e.isCurrent])).toEqual([
      [5, "retranscribe", 5000, true],
      [4, "restore", 4000, false],
      [3, "save", 3000, false],
      [2, "save", 2000, false],
      [1, "initial", 1000, false],
    ]);
    expect(t.find((e) => e.version === 3)!.revisionId).toBe("s4");
    expect(t.find((e) => e.version === 2)!.segmentCount).toBe(5);
  });

  it("shows the current version even without its own snapshot", () => {
    const t = buildVersionTimeline([rev("s2", 1, "save", 2000), rev("s1", 1, "initial", 1000)], { version: 2, updatedAt: 2000, segmentCount: 4 });
    expect(t).toEqual([
      { version: 2, reason: "save", createdAt: 2000, segmentCount: 4, revisionId: null, isCurrent: true },
      { version: 1, reason: "initial", createdAt: 1000, segmentCount: 4, revisionId: "s2", isCurrent: false },
    ]);
  });
});
