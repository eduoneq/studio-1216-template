import { describe, expect, it } from "vitest";
import { detectImportFormat, fitToDuration, parseImport, splitSpeaker } from "@/lib/media/edit/import";
import {
  HIGHLIGHT_MAX_COUNT,
  applyCutPicks,
  clearMarks,
  editStats,
  lineCutRanges,
  promptLine,
  resolveHighlights,
  subtractRanges,
  timedLines,
  toggleLine,
  unionRanges,
  type EditLine,
} from "@/lib/media/edit/model";
import { uncheckedFacts } from "@/lib/media/edit/facts";
import { CUT_CSV_HEADER, buildCutCsv, labelCutSegments, scriptMarkdown } from "@/lib/media/edit/render";
import { demoCutPicks, demoHighlightPicks, demoReasonFor, demoScripts } from "@/lib/media/edit/rules";
import { combineCutPlan, planCut } from "@/lib/media/silence/plan";

/** 시험용 줄: [시작초, 끝초, 문장] */
function L(rows: Array<[number | null, number | null, string]>, marks: Record<number, Partial<EditLine>> = {}): EditLine[] {
  return rows.map(([s, e, text], i) => ({
    id: `l${i + 1}`,
    startMs: s === null ? null : s * 1000,
    endMs: e === null ? null : e * 1000,
    speaker: null,
    text,
    cut: false,
    reason: null,
    by: null,
    ...marks[i + 1],
  }));
}

describe("자막·텍스트 불러오기 parseImport", () => {
  it("SRT: 번호 줄·서식 태그를 정리하고 화자를 나눈다, 여러 줄 자막은 한 줄로", () => {
    const srt = "1\r\n00:00:01,000 --> 00:00:03,500\r\n<i>김대표: 안녕하세요.</i>\r\n\r\n2\r\n00:00:04,000 --> 00:00:07,250\r\n오늘은 가게 이야기를\r\n해 볼게요.\r\n";
    const r = parseImport(srt);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.format).toBe("srt");
    expect(r.lines).toEqual([
      { id: "i1", startMs: 1000, endMs: 3500, speaker: "김대표", text: "안녕하세요.", cut: false, reason: null, by: null },
      { id: "i2", startMs: 4000, endMs: 7250, speaker: null, text: "오늘은 가게 이야기를 해 볼게요.", cut: false, reason: null, by: null },
    ]);
  });

  it("VTT: WEBVTT 머리·NOTE 를 건너뛰고 <v 화자> 를 읽는다, 시 없는 시각(mm:ss.mmm)도", () => {
    const vtt = "WEBVTT\n\nNOTE 전사문 v3\n\n00:01.000 --> 00:02.500\n<v 진행자>반가워요\n\n01:02.000 --> 01:05.000\n두 번째 줄\n";
    const r = parseImport(vtt);
    expect(r.ok && r.format).toBe("vtt");
    if (!r.ok) return;
    expect(r.lines.map((l) => [l.startMs, l.endMs, l.speaker, l.text])).toEqual([
      [1000, 2500, "진행자", "반가워요"],
      [62_000, 65_000, null, "두 번째 줄"],
    ]);
  });

  it("Whisper 텍스트 `[t --> t] 문장`", () => {
    const r = parseImport("[00:00.000 --> 00:04.200] 안녕하세요\n[00:04.200 --> 00:09.000]  가게를 연 지 3년이에요\n");
    expect(r.ok && r.format).toBe("whisper");
    if (!r.ok) return;
    expect(r.lines.map((l) => [l.startMs, l.endMs, l.text])).toEqual([
      [0, 4200, "안녕하세요"],
      [4200, 9000, "가게를 연 지 3년이에요"],
    ]);
  });

  it("클로바노트: `참석자 1 00:04` 머리 줄 + 이어지는 말", () => {
    const clova = "참석자 1 00:04\n안녕하세요 반갑습니다.\n오늘 잘 부탁드려요.\n\n김대표 01:10\n네 저도요.\n";
    const r = parseImport(clova);
    expect(r.ok && r.format).toBe("clova");
    if (!r.ok) return;
    expect(r.lines.map((l) => [l.startMs, l.endMs, l.speaker, l.text])).toEqual([
      [4000, null, "참석자 1", "안녕하세요 반갑습니다. 오늘 잘 부탁드려요."],
      [70_000, null, "김대표", "네 저도요."],
    ]);
  });

  it("시간 붙은 텍스트 `[00:04] 화자: 문장`, 시간 없는 줄은 앞 줄에 이어 붙인다", () => {
    const r = parseImport("[00:04] 김대표: 첫 문장\n이어지는 말\n(01:02:03) 긴 녹음의 문장\n");
    expect(r.ok && r.format).toBe("timed-text");
    if (!r.ok) return;
    expect(r.lines.map((l) => [l.startMs, l.speaker, l.text])).toEqual([
      [4000, "김대표", "첫 문장 이어지는 말"],
      [3_723_000, null, "긴 녹음의 문장"],
    ]);
  });

  it("시간이 없는 글·빈 글·너무 긴 글은 받지 않는다 (사유 코드)", () => {
    const noTimes = parseImport("안녕하세요.\n오늘은 가게 이야기를 해 볼게요.");
    expect(noTimes).toMatchObject({ ok: false, code: "IMPORT_NO_TIMES" });
    if (!noTimes.ok) expect(noTimes.message).toContain("시간이 없는 글이라 컷을 만들 수 없어요");
    expect(parseImport("   \n")).toMatchObject({ ok: false, code: "IMPORT_EMPTY" });
    expect(parseImport("x".repeat(1_000_001))).toMatchObject({ ok: false, code: "IMPORT_TOO_LARGE" });
    expect(detectImportFormat("그냥 글")).toBeNull();
  });

  it("화자 나누기는 짧은 이름일 때만 (시각·긴 문장은 화자가 아니다)", () => {
    expect(splitSpeaker("김대표: 안녕하세요")).toEqual({ speaker: "김대표", text: "안녕하세요" });
    expect(splitSpeaker("오늘 이야기할 내용은 이렇습니다: 첫째")).toEqual({ speaker: null, text: "오늘 이야기할 내용은 이렇습니다: 첫째" });
  });

  it("녹음 길이에 맞춘다: 뒤에서 시작하는 줄은 빼고 끝 시각을 자른다, 모두 넘으면 null", () => {
    const lines = L([
      [1, 3, "a"],
      [9, 12, "b"],
      [20, 22, "c"],
    ]);
    const fit = fitToDuration(lines, 10_000)!;
    expect(fit.skipped).toBe(1);
    expect(fit.lines.map((l) => [l.id, l.endMs])).toEqual([
      ["i1", 3000],
      ["i2", 10_000],
    ]);
    expect(fitToDuration(lines, 500)).toBeNull();
  });
});

describe("줄 목록 계산", () => {
  it("끝 시각이 없으면 다음 줄 시작(또는 글자 수)으로 추정하고, 녹음 끝에서 자른다", () => {
    const t = timedLines(L([[0, null, "짧은 말"], [2, null, "가".repeat(100)], [null, null, "시간 없음"]]), 7_000);
    expect(t.map((x) => [x.startMs, x.endMs])).toEqual([
      [0, 1500],
      [2000, 7000],
    ]);
  });

  it("숫자 칸: 전체 줄·삭제 표시·원본 발화 길이(겹침 한 번)·남길 길이·시간 없는 줄", () => {
    const lines = L(
      [
        [0, 4, "하나"],
        [3, 6, "둘(겹침)"],
        [10, 12, "셋"],
        [null, null, "시간 없음"],
      ],
      { 3: { cut: true, by: "user" } },
    );
    expect(editStats(lines)).toEqual({ total: 4, cut: 1, speechMs: 8000, keptMs: 6000, untimed: 1 });
  });

  it("구간 합치기·빼기", () => {
    expect(unionRanges([{ startMs: 5, endMs: 8 }, { startMs: 0, endMs: 3 }, { startMs: 3, endMs: 4 }, { startMs: 7, endMs: 9 }])).toEqual([
      { startMs: 0, endMs: 4 },
      { startMs: 5, endMs: 9 },
    ]);
    expect(subtractRanges([{ startMs: 0, endMs: 10 }], [{ startMs: 2, endMs: 3 }, { startMs: 8, endMs: 12 }])).toEqual([
      { startMs: 0, endMs: 2 },
      { startMs: 3, endMs: 8 },
    ]);
  });

  it("삭제 줄 → 뺄 구간: 이어진 삭제 줄 사이 틈도 함께 빼고, 남길 줄과 겹치는 부분은 남긴다", () => {
    const lines = L(
      [
        [0, 4, "남김"],
        [3.5, 6, "삭제1"],
        [7, 9, "삭제2"],
        [10, 12, "남김"],
        [13, 14, "삭제3"],
      ],
      { 2: { cut: true, reason: "ng", by: "ai" }, 3: { cut: true, reason: "repeat", by: "ai" }, 5: { cut: true, by: "user" } },
    );
    expect(lineCutRanges(lines)).toEqual([
      { startMs: 4000, endMs: 9000, lineIds: ["l2", "l3"], reasons: ["NG", "반복"] },
      { startMs: 13_000, endMs: 14_000, lineIds: ["l5"], reasons: ["직접 표시"] },
    ]);
  });

  it("직접 표시: 뒤집기·모두 해제", () => {
    const [a] = L([[0, 1, "a"]], { 1: { cut: true, reason: "ng", by: "ai" } });
    expect(toggleLine(a!, false)).toMatchObject({ cut: false, reason: null, by: "user" });
    expect(toggleLine(a!, true)).toMatchObject({ cut: true, reason: "ng", by: "user" });
    expect(clearMarks([a!])[0]).toMatchObject({ cut: false, reason: null, by: null });
  });

  it("AI 줄 번호 적용: 없는 번호·잘못된 사유·중복은 버리고, 직접 표시는 그대로, 이전 AI 표시는 지운다", () => {
    const lines = L(
      [
        [0, 1, "a"],
        [1, 2, "b"],
        [2, 3, "c"],
        [3, 4, "d"],
      ],
      { 1: { cut: true, reason: "filler", by: "ai" }, 3: { cut: false, by: "user" } },
    );
    const r = applyCutPicks(
      lines,
      [
        { line: 2, reason: "ng" },
        { line: 3, reason: "repeat" },
        { line: 2, reason: "filler" },
        { line: 9, reason: "ng" },
        { line: 4, reason: "made-up" },
        { line: 1.5, reason: "ng" },
      ],
      "ai",
    );
    expect(r.applied).toBe(1);
    expect(r.dropped).toBe(4);
    expect(r.lines.map((l) => [l.cut, l.reason, l.by])).toEqual([
      [false, null, null],
      [true, "ng", "ai"],
      [false, null, "user"],
      [false, null, null],
    ]);
  });

  it("하이라이트: 줄 경계로 시간을 맞추고 없는 번호·역순·너무 짧은·겹치는·제목 없는 후보는 버린다", () => {
    const lines = L([
      [0, 10, "a"],
      [10, 20, "b"],
      [20, 21, "c"],
      [30, 40, "d"],
      [null, null, "시간 없음"],
    ]);
    const pick = (startLine: unknown, endLine: unknown, title = "제목") => ({ startLine, endLine, title, reason: "이유" });
    const r = resolveHighlights(lines, [pick(1, 2), pick(2, 3), pick(3, 3), pick(4, 2), pick(4, 9), pick(5, 5), pick(4, 4, "  ")]);
    expect(r.highlights).toEqual([{ id: "h1", title: "제목", reason: "이유", startLine: 1, endLine: 2, startMs: 0, endMs: 20_000 }]);
    expect(r.dropped).toBe(6);
    // 최대 개수
    const many = L(Array.from({ length: 10 }, (_, i): [number, number, string] => [i * 10, i * 10 + 5, `줄${i}`]));
    expect(resolveHighlights(many, many.map((_, i) => pick(i + 1, i + 1))).highlights).toHaveLength(HIGHLIGHT_MAX_COUNT);
  });

  it("프롬프트 줄 모양 `[L12 | 00:04 | 화자] 문장`", () => {
    expect(promptLine({ ...L([[4, 5, "문장"]])[0]!, speaker: "김대표" }, 12)).toBe("[L12 | 00:04 | 김대표] 문장");
    expect(promptLine(L([[null, null, "문장"]])[0]!, 1)).toBe("[L1 | --:-- | 화자 없음] 문장");
  });
});

describe("무음 + 삭제 줄 합친 컷 계획과 컷 리스트 CSV", () => {
  it("겹치는 구간은 한 번만 빼고, 사이에 남는 아주 짧은 조각은 함께 뺀다", () => {
    const plan = combineCutPlan(20_000, [
      [{ startMs: 2_000, endMs: 4_000 }],
      [
        { startMs: 3_500, endMs: 6_000 },
        { startMs: 6_050, endMs: 8_000 },
      ],
    ]);
    expect(plan.removed).toEqual([{ startMs: 2_000, endMs: 8_000 }]);
    expect(plan.keptMs).toBe(14_000);
    expect(plan.cutCount).toBe(1);
    expect(combineCutPlan(0, [[{ startMs: 0, endMs: 1 }]]).cutCount).toBe(0);
  });

  it("무음 원래 구간을 주면, 지운 줄 옆에 남는 여백(말소리 없는 조각)도 뺀다 — 남길 말 앞뒤 여백은 그대로", () => {
    // 말 0~4(지움) · 무음 4~6 · 말 6~10(남김) · 무음 10~12 · 말 12~16(지움) · 무음 16~18 · 말 18~20(남김)
    const quiet = [
      { startMs: 4_000, endMs: 6_000 },
      { startMs: 10_000, endMs: 12_000 },
      { startMs: 16_000, endMs: 18_000 },
    ];
    const silencePlan = planCut(20_000, quiet, { minSilenceMs: 800, paddingMs: 200 });
    const lineCuts = [
      { startMs: 0, endMs: 4_000 },
      { startMs: 12_000, endMs: 16_000 },
    ];
    // quiet 없이: 지운 줄과 무음 사이에 0.2초 여백 조각이 남는다
    expect(combineCutPlan(20_000, [silencePlan.removed, lineCuts]).keeps.filter((k) => k.endMs - k.startMs === 200)).toHaveLength(3);
    const plan = combineCutPlan(20_000, [silencePlan.removed, lineCuts], { quiet });
    expect(plan.removed).toEqual([
      { startMs: 0, endMs: 5_800 },
      { startMs: 10_200, endMs: 17_800 },
    ]);
    expect(plan.keeps).toEqual([
      { startMs: 5_800, endMs: 10_200 },
      { startMs: 17_800, endMs: 20_000 },
    ]);
  });

  it("구간마다 사유: 삭제 줄 사유 + 무음, CSV 는 BOM·CRLF·시작·끝·길이·사유·유지/삭제", () => {
    const silences = [{ startMs: 10_000, endMs: 12_000 }];
    const silencePlan = planCut(20_000, silences, { minSilenceMs: 800, paddingMs: 200 });
    const lineCuts = [{ startMs: 2_000, endMs: 4_000, lineIds: ["l2"], reasons: ["NG", "직접 표시"] }];
    const plan = combineCutPlan(20_000, [silencePlan.removed, lineCuts]);
    const segs = labelCutSegments(plan, { silences, lineCuts });
    expect(segs.map((s) => [s.startMs, s.endMs, s.cut, s.reasons])).toEqual([
      [0, 2_000, false, []],
      [2_000, 4_000, true, ["NG", "직접 표시"]],
      [4_000, 10_200, false, []],
      [10_200, 11_800, true, ["무음"]],
      [11_800, 20_000, false, []],
    ]);
    const csv = buildCutCsv(segs);
    expect(csv.startsWith("﻿")).toBe(true);
    const rows = csv.slice(1).split("\r\n");
    expect(rows[0]).toBe(CUT_CSV_HEADER.join(","));
    expect(rows[0]).toBe("시작,끝,길이,사유,유지/삭제");
    expect(rows[2]).toBe("00:00:02.000,00:00:04.000,00:00:02.000,NG · 직접 표시,삭제");
    expect(rows[4]).toBe("00:00:10.200,00:00:11.800,00:00:01.600,무음,삭제");
    expect(rows[5]).toBe("00:00:11.800,00:00:20.000,00:00:08.200,,유지");
    expect(rows.at(-1)).toBe("");
  });
});

describe("원고 사실 확인", () => {
  const source = "가게를 연 지 3년이 됐어요. 손님이 1,200명 정도예요. Instagram 으로 알렸어요. 대구 동성로에 있어요.";

  it("전사 줄에 없는 숫자·영문 낱말·모델이 적은 이름을 나온 순서대로 (목록 번호는 보지 않는다)", () => {
    const script = "1/3 3년 동안 손님이 1200명, 매출은 37% 늘었어요.\n2. 목상호는 YouTube 와 Instagram 을 써요.\n대구 동성로 이야기예요.";
    expect(uncheckedFacts(script, source, ["목상호", "대구 동성로", "원고에 없는 이름"])).toEqual(["37%", "목상호", "YouTube"]);
  });

  it("원고 MD: 머리에 데모·확인·확인 필요를 적는다", () => {
    const md = scriptMarkdown({ kind: "blog", projectTitle: "가게 인터뷰", scripts: { blog: "매출이 37% 늘었어요.", newsletter: "", thread: "" }, sourceText: source, facts: [], isDemo: true, approvedAt: null });
    expect(md).toContain("# 블로그 원고 · 가게 인터뷰");
    expect(md).toContain("> 데모: 규칙으로 만든 초안이에요(AI 연결 전)");
    expect(md).toContain("> 확인: 아직 확인하지 않았어요");
    expect(md).toContain("> 확인 필요: 37%");
  });
});

describe("데모 규칙 (AI 연결 전)", () => {
  it("군말·NG·준비 멘트·말더듬·반복(앞 줄)·사담을 고른다", () => {
    const lines = L([
      [0, 2, "마이크 잘 들리세요?"],
      [100, 101, "음..."],
      [102, 105, "죄송합니다, 다시 할게요"],
      [106, 108, "어... 그러니까 그게"],
      [110, 113, "가게를 연 지 3년이에요"],
      [114, 117, "가게를 연 지 3년이에요."],
      [120, 121, "잠깐만요"],
      [130, 135, "손님들이 많이 찾아 주세요"],
    ]);
    expect(demoCutPicks(lines)).toEqual([
      { line: 1, reason: "warmup" },
      { line: 2, reason: "filler" },
      { line: 3, reason: "ng" },
      { line: 4, reason: "stutter" },
      { line: 5, reason: "repeat" },
      { line: 7, reason: "chitchat" },
    ]);
    // 뒤쪽(90초 뒤, 넷째 줄부터)의 '마이크' 이야기는 준비 멘트로 보지 않는다
    expect(demoReasonFor(L([[200, 203, "마이크를 새로 샀어요"]])[0]!, null, { early: false })).toBeNull();
  });

  it("하이라이트: 숫자·강조 표현이 많은 20~60초 구간, 삭제 줄은 넣지 않는다, 사유에 '데모'", () => {
    const rows: Array<[number, number, string]> = Array.from({ length: 12 }, (_, i) => [i * 10, i * 10 + 9, i >= 6 && i <= 8 ? `가장 중요한 건 ${i}0번의 실패였어요` : `평범한 이야기 ${"가".repeat(3)}`]);
    const lines = L(rows, { 8: { cut: true, by: "user" } });
    const picks = demoHighlightPicks(lines, 120_000, 1);
    expect(picks).toHaveLength(1);
    // 8번째 줄(삭제)을 넘지 않는 창
    expect(picks[0]!.endLine).toBeLessThan(8);
    expect(picks[0]!.reason).toContain("데모 규칙");
    const r = resolveHighlights(lines, picks, 120_000);
    expect(r.dropped).toBe(0);
  });

  it("데모 원고는 남길 줄만 옮기고 새 숫자를 만들지 않는다", () => {
    const lines = L(
      [
        [0, 5, "가게를 연 지 3년이에요"],
        [5, 10, "다시 할게요"],
        [10, 15, "손님이 1,200명 정도예요"],
      ],
      { 2: { cut: true, reason: "ng", by: "demo" } },
    );
    const s = demoScripts(lines, "가게 인터뷰");
    for (const k of ["blog", "newsletter", "thread"] as const) {
      expect(s[k]).toContain("[데모]");
      expect(s[k]).not.toContain("다시 할게요");
      expect(uncheckedFacts(s[k], lines.map((l) => l.text).join("\n"))).toEqual([]);
    }
    expect(s.blog).toContain("# 가게 인터뷰");
  });
});
