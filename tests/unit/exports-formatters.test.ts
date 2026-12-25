import zlib from "node:zlib";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { describe, expect, it } from "vitest";
import { buildExportDocument } from "@/lib/exports/document";
import { buildExportFileName, buildExportTitle, sanitizeFileNamePart } from "@/lib/exports/filename";
import {
  EXPORT_JSON_SCHEMA,
  NO_TIMESTAMPS_MESSAGE,
  UTF8_BOM,
  renderDocx,
  renderExport,
  renderJson,
  renderMarkdown,
  renderPlainText,
  renderSrt,
  renderVtt,
} from "@/lib/exports/formatters";
import {
  applicableOptions,
  describeSources,
  exportBlockReason,
  isExportOutdated,
  resolveExportOptions,
  type ExportAvailability,
} from "@/lib/exports/catalog";
import { normalizeAnswer, normalizeDraftContent, normalizeReview, type ExportContext, type ExportDraft, type ExportQaEntry, type ExportTranscript } from "@/lib/exports/model";
import { clockTime, formatDocDateTime, srtTimestamp, vttTimestamp } from "@/lib/exports/time";
import { AppError } from "@/lib/server/errors";

// 2026-11-10 15:05 (Asia/Seoul) = 06:05 UTC
const NOW = Date.UTC(2026, 10, 10, 6, 5, 0);

type Seg = { startMs: number | null; endMs: number | null; speaker: string | null; text: string };

const SEGMENTS: Array<Seg & { startMs: number; endMs: number }> = [
  { startMs: 0, endMs: 4200, speaker: "인터뷰어", text: "오늘 인터뷰에 응해 주셔서 감사합니다. 먼저 창업하게 된 계기를 말씀해 주세요." },
  { startMs: 4200, endMs: 11800, speaker: "김대표", text: "대학 때부터 지역 공방들이 온라인 판로가 없어 문을 닫는 걸 보고 플랫폼을 만들고 싶었습니다." },
  { startMs: 11800, endMs: 17500, speaker: "인터뷰어", text: "처음 1년 동안 가장 어려웠던 점은 무엇이었나요?" },
  { startMs: 17500, endMs: 26000, speaker: "김대표", text: "자금보다 사람을 구하는 게 더 어려웠어요. 결국 공방 사장님들이 직접 추천해 준 분들과 함께 시작했습니다." },
  { startMs: 26000, endMs: 33000, speaker: "김대표", text: "지금은 입점 공방이 120곳이고, 재구매율이 40퍼센트 정도 됩니다." },
];

function transcript(overrides: Partial<ExportTranscript> = {}, segs: Seg[] = SEGMENTS): ExportTranscript {
  return {
    mediaId: "md_media0000000001",
    mediaName: "interview-1.m4a",
    durationMs: 120_000,
    transcriptId: "tr_transcript00001",
    version: 3,
    source: "stt",
    provider: "openai",
    model: "whisper-1",
    language: "ko",
    isDemo: false,
    hasTimestamps: segs.some((s) => s.startMs !== null),
    updatedAt: NOW,
    segments: segs.map((s, i) => ({ id: `sg_seg${String(i).padStart(9, "0")}`, idx: i, edited: false, ...s })),
    ...overrides,
  };
}

const ref = (i: number) => ({ mediaId: "md_media0000000001", segmentId: `sg_seg${String(i).padStart(9, "0")}`, startMs: SEGMENTS[i]!.startMs, endMs: SEGMENTS[i]!.endMs });

function draft(overrides: Partial<ExportDraft> = {}): ExportDraft {
  return {
    id: "df_draft000000001",
    status: "ready",
    content: {
      summary: {
        headline: "지역 공방의 온라인 판로를 연 창업 이야기",
        overview: "김대표는 대학 시절 지역 공방들이 판로가 없어 문을 닫는 것을 보고 창업했다.\n\n초기에는 사람을 구하는 일이 가장 어려웠다.",
        keyPoints: [
          { id: "kp1", text: "지역 공방의 판로 문제에서 창업이 시작됐다", refs: [ref(1)] },
          { id: "kp2", text: "입점 공방 120곳, 재구매율 40퍼센트", refs: [ref(4)] },
        ],
        topics: ["창업 계기", "인재 확보"],
      },
      keyQuotes: [{ id: "kq1", quote: "자금보다 사람을 구하는 게 더 어려웠어요.", speaker: "김대표", context: "초기 1년의 가장 큰 어려움", refs: [ref(3)] }],
      questionnaire: [
        { id: "q1", question: "새 주제로 해외 판매 계획을 물어볼까요?", category: "new", rationale: "후속 인터뷰 주제", refs: [] },
        { id: "q2", question: "추천받은 분들과는 어떤 방식으로 일하나요?", category: "deepen", rationale: "인재 확보 방식을 구체화", refs: [ref(3)] },
        { id: "q3", question: "재구매율 40퍼센트는 어떤 기준인가요?", category: "verify", rationale: "수치 근거 확인", refs: [ref(4)] },
        { id: "q4", question: "‘판로’는 온라인 판매처를 말하나요?", category: "clarify", rationale: "용어 확인", refs: [ref(1)] },
      ],
    },
    review: {
      summary: { reviewed: true, reviewedAt: NOW - 60_000 },
      keyQuotes: { reviewed: false, reviewedAt: null },
      questionnaire: { reviewed: false, reviewedAt: null },
    },
    sources: [{ mediaId: "md_media0000000001", transcriptId: "tr_transcript00001", version: 2 }],
    stale: false,
    isDemo: false,
    provider: "anthropic",
    model: "claude-opus-5-5",
    version: 2,
    generatedAt: NOW - 3_600_000,
    updatedAt: NOW - 60_000,
    ...overrides,
  };
}

function qaEntry(overrides: Partial<ExportQaEntry> = {}): ExportQaEntry {
  const citation = { mediaId: "md_media0000000001", segmentIds: ["sg_seg000000001"], startMs: 4200, endMs: 11800, citedText: "지역 공방들이 온라인 판로가 없어 문을 닫는 걸 보고", label: "interview-1.m4a · 00:04" };
  return {
    id: "qa_entry000000001",
    question: "창업 계기는 무엇인가요?",
    presetKey: "motivation",
    answer: { blocks: [{ text: "지역 공방들이 판로가 없어 문을 닫는 것을 보고 창업했습니다.", citations: [citation] }, { text: " 대학 시절부터 고민했습니다.", citations: [citation] }] },
    answerText: "지역 공방들이 판로가 없어 문을 닫는 것을 보고 창업했습니다. 대학 시절부터 고민했습니다.",
    citations: [citation],
    sources: [{ mediaId: "md_media0000000001", transcriptId: "tr_transcript00001", version: 3 }],
    isDemo: false,
    provider: "anthropic",
    model: "claude-opus-5-5",
    createdAt: NOW - 120_000,
    ...overrides,
  };
}

function ctx(overrides: Partial<ExportContext> = {}): ExportContext {
  return {
    project: { id: "pj_project00000001", title: "김대표 인터뷰", description: "", interviewee: "김대표", interviewer: "박PD", interviewDate: "2026-11-03", tags: ["창업"] },
    generatedAt: NOW,
    timeZone: "Asia/Seoul",
    transcripts: [transcript()],
    draft: draft(),
    qa: [qaEntry()],
    ...overrides,
  };
}

/** 최소 ZIP 읽기 (중앙 디렉터리 → 로컬 헤더 → deflate 해제) */
function unzip(buf: Buffer): Map<string, string> {
  const out = new Map<string, string>();
  let eocd = buf.length - 22;
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error("not a zip");
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error("bad central directory");
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    const dataStart = localOffset + 30 + buf.readUInt16LE(localOffset + 26) + buf.readUInt16LE(localOffset + 28);
    const raw = buf.subarray(dataStart, dataStart + compSize);
    out.set(name, (method === 8 ? zlib.inflateRawSync(raw) : raw).toString("utf8"));
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

function mdToHtml(md: string): string {
  return renderToStaticMarkup(createElement(Markdown, { remarkPlugins: [remarkGfm], skipHtml: true }, md));
}

describe("시각 표기", () => {
  it("formats subtitle and body timecodes", () => {
    expect(srtTimestamp(0)).toBe("00:00:00,000");
    expect(srtTimestamp(3_723_456)).toBe("01:02:03,456");
    expect(vttTimestamp(4200)).toBe("00:00:04.200");
    expect(vttTimestamp(83_005)).toBe("00:01:23.005");
    expect(clockTime(4200)).toBe("00:04");
    expect(clockTime(83_000, true)).toBe("00:01:23");
    expect(clockTime(3_723_000)).toBe("01:02:03");
  });

  it("stamps generation time in the configured time zone (not the server's)", () => {
    expect(formatDocDateTime(NOW, "Asia/Seoul")).toBe("2026.11.10 15:05");
    expect(formatDocDateTime(NOW, "UTC")).toBe("2026.11.10 06:05");
  });
});

describe("TXT (전사본)", () => {
  const c = ctx({ draft: null, qa: [] });

  it("has a UTF-8 BOM, CRLF line endings and a header with project/file/date", () => {
    const txt = renderPlainText(buildExportDocument(c, "transcript", { timestamps: true, speakers: true }));
    expect(txt.startsWith(UTF8_BOM)).toBe(true);
    expect(txt).not.toMatch(/[^\r]\n/);
    const lines = txt.slice(1).split("\r\n");
    expect(lines[0]).toBe("김대표 인터뷰 — 전사문");
    expect(txt).toContain("인터뷰: 김대표 인터뷰");
    expect(txt).toContain("녹음: interview-1.m4a (2분)");
    expect(txt).toContain("인터뷰 날짜: 2026년 11월 3일");
    expect(txt).toContain("문서 생성: 2026.11.10 15:05 · 스튜디오1216");
    // 내부 id(openai)·언어 코드(ko) 대신 화면(파일·전사 탭)과 같은 표시 이름
    expect(txt).toContain("전사문: v3 · 문장 5개 · 서버 Whisper · whisper-1 · 한국어");
  });

  it("writes one line per sentence with [mm:ss] times and speakers, blank line on speaker change", () => {
    const txt = renderPlainText(buildExportDocument(c, "transcript", { timestamps: true, speakers: true }));
    const body = txt.slice(txt.indexOf("[00:00]"));
    expect(body.split("\r\n")).toEqual([
      "[00:00] 인터뷰어: 오늘 인터뷰에 응해 주셔서 감사합니다. 먼저 창업하게 된 계기를 말씀해 주세요.",
      "",
      "[00:04] 김대표: 대학 때부터 지역 공방들이 온라인 판로가 없어 문을 닫는 걸 보고 플랫폼을 만들고 싶었습니다.",
      "",
      "[00:11] 인터뷰어: 처음 1년 동안 가장 어려웠던 점은 무엇이었나요?",
      "",
      "[00:17] 김대표: 자금보다 사람을 구하는 게 더 어려웠어요. 결국 공방 사장님들이 직접 추천해 준 분들과 함께 시작했습니다.",
      "[00:26] 김대표: 지금은 입점 공방이 120곳이고, 재구매율이 40퍼센트 정도 됩니다.",
      "",
    ]);
  });

  it("respects the timestamp / speaker options", () => {
    const plain = renderPlainText(buildExportDocument(c, "transcript", { timestamps: false, speakers: false }));
    expect(plain).not.toContain("[00:04]");
    expect(plain).not.toContain("김대표: 대학");
    expect(plain).toContain("\r\n대학 때부터 지역 공방들이");
    const timesOnly = renderPlainText(buildExportDocument(c, "transcript", { timestamps: true, speakers: false }));
    expect(timesOnly).toContain("[00:04] 대학 때부터");
  });

  it("uses [HH:MM:SS] for the whole document when the recording is an hour or longer", () => {
    const long = transcript({ durationMs: 3_800_000 }, [
      { startMs: 83_000, endMs: 90_000, speaker: "김대표", text: "앞부분입니다." },
      { startMs: 3_723_000, endMs: 3_730_000, speaker: "김대표", text: "한 시간이 지났습니다." },
    ]);
    const txt = renderPlainText(buildExportDocument(ctx({ transcripts: [long], draft: null, qa: [] }), "transcript", { timestamps: true, speakers: true }));
    expect(txt).toContain("[00:01:23] 김대표: 앞부분입니다.");
    expect(txt).toContain("[01:02:03] 김대표: 한 시간이 지났습니다.");
  });

  it("adds file headings when several files are exported together", () => {
    const second = transcript({ mediaId: "md_media0000000002", mediaName: "interview-2.m4a", transcriptId: "tr_transcript00002", version: 1 });
    const txt = renderPlainText(buildExportDocument(ctx({ transcripts: [transcript(), second], draft: null, qa: [] }), "transcript", { timestamps: true, speakers: true }));
    expect(txt).toContain("녹음 (2개): interview-1.m4a (2분), interview-2.m4a (2분)");
    expect(txt).toContain("■ interview-1.m4a");
    expect(txt).toContain("■ interview-2.m4a");
  });

  it("labels demo transcripts as 데모", () => {
    const txt = renderPlainText(buildExportDocument(ctx({ transcripts: [transcript({ isDemo: true })], draft: null, qa: [] }), "transcript", { timestamps: true, speakers: true }));
    expect(txt.split("\r\n")[0]).toBe("﻿김대표 인터뷰 — 전사문 (데모)");
    expect(txt).toContain("※ [데모] 이 문서에는 데모 결과가 들어 있어요(전사문(interview-1.m4a))");
    expect(txt).toContain("데모: 포함 — 전사문(interview-1.m4a)");
  });
});

describe("SRT", () => {
  it("writes exact SRT cues (HH:MM:SS,mmm, CRLF, BOM) and skips untimed sentences", () => {
    const t = transcript({}, [
      { startMs: 0, endMs: 4200, speaker: "인터뷰어", text: "첫 문장입니다." },
      { startMs: null, endMs: null, speaker: null, text: "시간 없는 문장" },
      { startMs: 3_723_456, endMs: 3_725_000, speaker: "김대표", text: "한 시간 뒤 --> 문장" },
    ]);
    expect(renderSrt(t, { speakers: true })).toBe(
      "﻿1\r\n00:00:00,000 --> 00:00:04,200\r\n인터뷰어: 첫 문장입니다.\r\n\r\n2\r\n01:02:03,456 --> 01:02:05,000\r\n김대표: 한 시간 뒤 → 문장\r\n",
    );
    expect(renderSrt(t, { speakers: false })).toContain("\r\n첫 문장입니다.\r\n");
  });

  it("estimates a missing end time (bounded by the next cue) and sorts by start time", () => {
    const t = transcript({}, [
      { startMs: 5000, endMs: null, speaker: null, text: "끝 시간이 없는 문장" },
      { startMs: 1000, endMs: 1000, speaker: null, text: "길이가 0인 문장" },
      { startMs: 6000, endMs: 8000, speaker: null, text: "마지막" },
    ]);
    const srt = renderSrt(t, { speakers: false });
    const timings = srt.split("\r\n").filter((l) => l.includes("-->"));
    expect(timings).toEqual(["00:00:01,000 --> 00:00:02,500", "00:00:05,000 --> 00:00:06,000", "00:00:06,000 --> 00:00:08,000"]);
  });

  it("fails with a Korean reason when no sentence has a time", () => {
    const t = transcript({ hasTimestamps: false }, [{ startMs: null, endMs: null, speaker: null, text: "시간 없음" }]);
    expect(() => renderSrt(t, { speakers: true })).toThrow(AppError);
    try {
      renderSrt(t, { speakers: true });
    } catch (e) {
      expect((e as AppError).code).toBe("NO_TIMESTAMPS");
      expect((e as AppError).status).toBe(400);
      expect((e as AppError).message).toContain(NO_TIMESTAMPS_MESSAGE);
    }
  });

  it("prefixes every cue with [데모] for demo transcripts", () => {
    const srt = renderSrt(transcript({ isDemo: true }), { speakers: true });
    const texts = srt.split("\r\n\r\n").map((cue) => cue.split("\r\n")[2]);
    expect(texts.filter(Boolean).every((t) => t!.startsWith("[데모] "))).toBe(true);
  });
});

describe("VTT", () => {
  it("writes WEBVTT with HH:MM:SS.mmm cues and <v Speaker> voice tags", () => {
    const vtt = renderVtt(transcript(), { speakers: true, projectTitle: "김대표 인터뷰", generatedAt: NOW, timeZone: "Asia/Seoul" });
    expect(vtt.startsWith("WEBVTT\n\nNOTE\n")).toBe(true);
    expect(vtt.charCodeAt(0)).not.toBe(0xfeff);
    expect(vtt).not.toContain("\r");
    expect(vtt).toContain("생성 일시 2026.11.10 15:05");
    expect(vtt).toContain("\n\n2\n00:00:04.200 --> 00:00:11.800\n<v 김대표>대학 때부터 지역 공방들이");
    const timings = vtt.split("\n").filter((l) => l.includes("-->"));
    expect(timings).toHaveLength(5);
    for (const l of timings) expect(l).toMatch(/^\d{2}:\d{2}:\d{2}\.\d{3} --> \d{2}:\d{2}:\d{2}\.\d{3}$/);
    const noSpeaker = renderVtt(transcript(), { speakers: false, projectTitle: "p", generatedAt: NOW, timeZone: "UTC" });
    expect(noSpeaker).not.toContain("<v ");
  });

  it("escapes markup characters and labels demo transcripts", () => {
    const t = transcript({ isDemo: true }, [{ startMs: 0, endMs: 1000, speaker: "A<B>", text: "<b>굵게</b> & 기호" }]);
    const vtt = renderVtt(t, { speakers: true, projectTitle: "p", generatedAt: NOW, timeZone: "UTC" });
    expect(vtt).toContain("<v A&lt;B&gt;>[데모] &lt;b&gt;굵게&lt;/b&gt; &amp; 기호");
    expect(vtt).toMatch(/NOTE\n[^\n]*\n[^\n]*\n데모: 데모 결과예요\. 실제 받아쓰기가 아니에요/);
  });
});

describe("Markdown 결과 보고서", () => {
  it("contains every section with review status, refs and citations", () => {
    const md = renderMarkdown(buildExportDocument(ctx(), "report", { includeTranscript: false }));
    expect(md.startsWith("# 김대표 인터뷰 — 정리 보고서\n\n*스튜디오1216 · 2026.11.10 15:05 생성*\n")).toBe(true);
    expect(md).toContain("| 인터뷰 | 김대표 인터뷰 |");
    expect(md).toContain("| 정리 | Claude · claude-opus-5-5 · 2026.11.10 14:05 생성 · 검토 완료 1/3개 항목 |");
    expect(md).toContain("## 요약\n\n**검토 상태** · 검토 완료 · 2026.11.10 15:04 (담당자가 확인함)");
    expect(md).toContain("**지역 공방의 온라인 판로를 연 창업 이야기**");
    expect(md).toContain("- 지역 공방의 판로 문제에서 창업이 시작됐다 [00:04]");
    expect(md).toContain("**주제:** 창업 계기 · 인재 확보");
    expect(md).toContain("## 핵심 발언\n\n**검토 상태** · 검토 전");
    expect(md).toContain("> “자금보다 사람을 구하는 게 더 어려웠어요.”\n>\n> — **김대표** · [00:17]\n>\n> 맥락: 초기 1년의 가장 큰 어려움");
    expect(md).toContain("## 다음 질문");
    // 범주 순서: 심화 → 명확화 → 사실 확인 → 새 주제
    const order = ["### 심화 질문 (1)", "### 명확화 질문 (1)", "### 사실 확인 질문 (1)", "### 새 주제 질문 (1)"].map((h) => md.indexOf(h));
    expect(order.every((i) => i > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(md).toContain("1. 재구매율 40퍼센트는 어떤 기준인가요?\n\n   의도: 수치 근거 확인 [00:26]");
    expect(md).toContain("## 질문하기 기록\n\n### Q1. 창업 계기는 무엇인가요?");
    expect(md).toContain("지역 공방들이 판로가 없어 문을 닫는 것을 보고 창업했습니다.[1] 대학 시절부터 고민했습니다.[1]");
    expect(md).toContain("- [1] interview-1.m4a · 00:04 — “지역 공방들이 온라인 판로가 없어 문을 닫는 걸 보고”");
    expect(md).not.toContain("## 전사문 전체");
  });

  it("includes the full transcript only when asked", () => {
    const md = renderMarkdown(buildExportDocument(ctx(), "report", { includeTranscript: true, timestamps: true, speakers: true }));
    expect(md).toContain("## 전사문 전체\n\n### interview-1.m4a");
    expect(md).toContain("[00:04] **김대표**: 대학 때부터 지역 공방들이");
  });

  it("renders safely: user text cannot become strikethrough, lists, headings or HTML", () => {
    const evil = draft({
      content: {
        summary: { headline: "3~5년 안에 *해외* 진출 <script>alert(1)</script>", overview: "2026. 11. 3. 기준\n\n# 제목 아님\n\n- 목록 아님", keyPoints: [], topics: [] },
        keyQuotes: [],
        questionnaire: [],
      },
    });
    const md = renderMarkdown(buildExportDocument(ctx({ draft: evil, qa: [] }), "drafts", {}));
    expect(md).toContain("3\\~5년 안에 \\*해외\\* 진출 \\<script\\>alert(1)\\</script\\>");
    const html = mdToHtml(md);
    expect(html).not.toContain("<del>");
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<em>해외</em>");
    expect(html).toContain("3~5년 안에 *해외* 진출 &lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("<p>2026. 11. 3. 기준</p>");
    expect(html).toContain("<p># 제목 아님</p>");
    expect(html).toContain("<p>- 목록 아님</p>");
    // 문서 구조는 그대로
    expect(html).toContain("<h1>김대표 인터뷰 — 정리</h1>");
    expect(html).toContain("<h2>요약</h2>");
    expect(html).toContain("<table>");
  });

  it("labels demo drafts/answers and stale drafts", () => {
    const md = renderMarkdown(buildExportDocument(ctx({ draft: draft({ isDemo: true, stale: true }), qa: [qaEntry({ isDemo: true })] }), "report", {}));
    expect(md).toContain("# 김대표 인터뷰 — 정리 보고서 (데모)");
    expect(md).toContain("> **데모** · 이 문서에는 데모 결과가 들어 있어요(정리, 질문하기 1건)");
    expect(md).toContain("## 요약 (데모)");
    expect(md).toContain("### Q1. 창업 계기는 무엇인가요? (데모)");
    expect(md).toContain("> **다시 만들기 권장** · 정리를 만든 뒤 전사문이 바뀌었어요.");
  });

  it("flags AI results that are based on a demo transcript", () => {
    const md = renderMarkdown(buildExportDocument(ctx({ transcripts: [transcript({ isDemo: true })], qa: [] }), "drafts", {}));
    expect(md).toContain("정리의 근거 전사문(데모)");
  });

  it("uses the demo-ness recorded when the AI result was made, not the transcript's current state", () => {
    const src = { mediaId: "md_media0000000001", transcriptId: "tr_transcript00001", version: 2 };
    // 데모 전사로 만든 초안·질의 → 지금은 실제 전사로 바뀌었어도 데모
    const demoBasis = ctx({ transcripts: [transcript({ isDemo: false })], draft: draft({ sources: [{ ...src, isDemo: true }] }), qa: [qaEntry({ sources: [{ ...src, isDemo: true }] })] });
    const md = renderMarkdown(buildExportDocument(demoBasis, "report", {}));
    expect(md).toContain("# 김대표 인터뷰 — 정리 보고서 (데모)");
    expect(md).toContain("정리의 근거 전사문(데모), 질문하기의 근거 전사문(데모)");
    expect(md).toContain("## 요약 (데모)");
    expect(md).toContain("## 핵심 발언 (데모)");
    expect(md).toContain("### Q1. 창업 계기는 무엇인가요? (데모)");
    // 실제 전사로 만든 초안 → 지금 전사본이 데모로 바뀌었어도(초안 범위에는 전사 전문이 없다) 데모가 아니다
    const realBasis = ctx({ transcripts: [transcript({ isDemo: true })], draft: draft({ sources: [{ ...src, isDemo: false }] }), qa: [] });
    const doc = buildExportDocument(realBasis, "drafts", {});
    expect(doc.containsDemo).toBe(false);
    expect(renderMarkdown(doc)).not.toContain("(데모)");
  });

  it("shows STT and AI display names instead of internal ids and language codes", () => {
    const named = renderPlainText(buildExportDocument(ctx({ transcripts: [transcript({ sttLabel: "Mock Whisper" })], draft: null, qa: [] }), "transcript", {}));
    expect(named).toContain("전사문: v3 · 문장 5개 · Mock Whisper · whisper-1 · 한국어");
    const demo = renderPlainText(
      buildExportDocument(ctx({ transcripts: [transcript({ isDemo: true, provider: "demo", model: "demo", source: "demo" })], draft: null, qa: [] }), "transcript", {}),
    );
    expect(demo).toContain("전사문: v3 · 문장 5개 · 데모 받아쓰기 · 한국어");
    expect(demo).not.toContain("demo · demo");
    const browser = renderPlainText(
      buildExportDocument(ctx({ transcripts: [transcript({ provider: "browser", model: "onnx-community/whisper-base", language: "en" })], draft: null, qa: [] }), "transcript", {}),
    );
    expect(browser).toContain("브라우저 Whisper · whisper-base · 영어");
    const md = renderMarkdown(buildExportDocument(ctx({ draft: draft({ provider: "openai-compatible", model: "qwen3:14b" }) }), "drafts", {}));
    expect(md).toContain("| 정리 | OpenAI 호환 LLM · qwen3:14b ·");
  });

  it("explains missing parts of a report instead of failing", () => {
    const md = renderMarkdown(buildExportDocument(ctx({ draft: null }), "report", {}));
    expect(md).toContain("## 정리\n\n*정리(요약·핵심 발언·다음 질문)를 아직 만들지 않았어요.*");
    expect(md).toContain("### Q1. 창업 계기는 무엇인가요?");
  });

  it("shows file names in refs when the project has several transcripts", () => {
    const second = transcript({ mediaId: "md_media0000000002", mediaName: "interview-2.m4a", transcriptId: "tr_transcript00002" }, [{ startMs: 1000, endMs: 2000, speaker: null, text: "둘째 파일" }]);
    const md = renderMarkdown(buildExportDocument(ctx({ transcripts: [transcript(), second] }), "drafts", {}));
    expect(md).toContain("[interview-1.m4a 00:04]");
  });
});

describe("TXT (AI 초안·질의)", () => {
  it("uses the same structure as Markdown, as plain text", () => {
    const txt = renderPlainText(buildExportDocument(ctx(), "drafts", {}));
    expect(txt.startsWith(UTF8_BOM)).toBe(true);
    expect(txt).toContain("■ 요약");
    expect(txt).toContain("검토 상태: 검토 완료 · 2026.11.10 15:04 (담당자가 확인함)");
    expect(txt).toContain("“자금보다 사람을 구하는 게 더 어려웠어요.”\r\n   — 김대표 · [00:17]");
    expect(txt).toContain("□ 심화 질문 (1)");
    expect(txt).not.toContain("질문하기 기록");
    const qa = renderPlainText(buildExportDocument(ctx(), "qa", {}));
    expect(qa).toContain("□ Q1. 창업 계기는 무엇인가요?");
    expect(qa).toContain("  [1] interview-1.m4a · 00:04 — “지역 공방들이 온라인 판로가 없어 문을 닫는 걸 보고”");
    expect(qa).not.toContain("■ 요약");
  });
});

describe("DOCX", () => {
  it("is a valid zip with word/document.xml containing the Korean report, 맑은 고딕 and the footer", async () => {
    const buf = await renderDocx(buildExportDocument(ctx(), "report", { includeTranscript: true, timestamps: true, speakers: true }), { projectTitle: "김대표 인터뷰" });
    expect(buf.subarray(0, 4).toString("binary")).toBe("PK\u0003\u0004");
    const files = unzip(buf);
    const xml = files.get("word/document.xml")!;
    expect(xml).toBeTruthy();
    for (const text of ["김대표 인터뷰 — 정리 보고서", "지역 공방의 온라인 판로를 연 창업 이야기", "핵심 발언", "자금보다 사람을 구하는 게 더 어려웠어요.", "다음 질문", "심화 질문 (1)", "질문하기 기록", "전사문 전체", "검토 완료"]) {
      expect(xml).toContain(text);
    }
    expect(files.get("word/styles.xml")).toContain('w:eastAsia="맑은 고딕"');
    const footer = [...files.entries()].find(([n]) => /^word\/footer\d*\.xml$/.test(n))?.[1] ?? "";
    expect(footer).toContain("스튜디오1216 · 생성 일시 2026.11.10 15:05");
    expect(files.get("docProps/core.xml")).toContain("김대표 인터뷰 — 정리 보고서");
  });

  it("marks demo content in the document", async () => {
    const buf = await renderDocx(buildExportDocument(ctx({ transcripts: [transcript({ isDemo: true })], draft: null, qa: [] }), "transcript", { timestamps: true, speakers: true }), { projectTitle: "김대표 인터뷰" });
    const xml = unzip(buf).get("word/document.xml")!;
    expect(xml).toContain("김대표 인터뷰 — 전사문 (데모)");
    expect(xml).toContain("이 문서에는 데모 결과가 들어 있어요");
    expect(xml).toContain("[00:04]");
  });
});

describe("JSON", () => {
  it("is a full machine-readable export, keyed by scope", () => {
    const json = JSON.parse(renderJson(ctx(), "transcript", {}, false));
    expect(json.schema).toBe(EXPORT_JSON_SCHEMA);
    expect(json.generatedAtLocal).toBe("2026.11.10 15:05 (Asia/Seoul)");
    expect(json.project.title).toBe("김대표 인터뷰");
    expect(json.transcripts[0].segments).toHaveLength(5);
    expect(json.transcripts[0].segments[1]).toMatchObject({ startMs: 4200, endMs: 11800, start: "00:00:04.200", speaker: "김대표" });
    expect(json.draft).toBeUndefined();
    const report = JSON.parse(renderJson(ctx(), "report", { includeTranscript: false }, false));
    expect(report.transcripts).toBeUndefined();
    expect(report.draft.content.summary.headline).toBe("지역 공방의 온라인 판로를 연 창업 이야기");
    expect(report.qa[0].citations[0].label).toBe("interview-1.m4a · 00:04");
    expect(report.draft.basedOnDemo).toBe(false);
    // 생성 시점에 데모 전사로 기록된 근거는 JSON 에도 표시된다
    const src = { mediaId: "md_media0000000001", transcriptId: "tr_transcript00001", version: 2, isDemo: true };
    const demo = JSON.parse(renderJson(ctx({ draft: draft({ sources: [src] }), qa: [qaEntry({ sources: [src] })] }), "report", {}, true));
    expect(demo.draft).toMatchObject({ isDemo: false, basedOnDemo: true });
    expect(demo.qa[0]).toMatchObject({ isDemo: false, basedOnDemo: true });
  });

  it("reports demo content", async () => {
    const out = await renderExport(ctx({ transcripts: [transcript({ isDemo: true })] }), "transcript", "json", {});
    expect(out.containsDemo).toBe(true);
    expect(JSON.parse(out.body.toString("utf8")).containsDemo).toBe(true);
  });
});

describe("renderExport", () => {
  it("routes formats and rejects subtitles for several files", async () => {
    const two = [transcript(), transcript({ mediaId: "md_media0000000002", transcriptId: "tr_transcript00002", mediaName: "b.m4a" })];
    await expect(renderExport(ctx({ transcripts: two }), "transcript", "srt", { speakers: true })).rejects.toMatchObject({ code: "SUBTITLE_NEEDS_FILE" });
    const srt = await renderExport(ctx(), "transcript", "srt", { speakers: true });
    expect(srt.body.subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]));
    const md = await renderExport(ctx(), "drafts", "md", {});
    expect(md.body.toString("utf8")).toContain("## 요약");
  });
});

describe("파일 이름·제목", () => {
  it("builds Korean-friendly file names", () => {
    expect(buildExportFileName({ projectTitle: "김대표 인터뷰", scope: "transcript", format: "txt", mediaName: "interview-1.m4a" })).toBe("김대표 인터뷰_전사문_interview-1.txt");
    expect(buildExportFileName({ projectTitle: "김대표 인터뷰", scope: "report", format: "docx" })).toBe("김대표 인터뷰_정리보고서.docx");
    expect(buildExportFileName({ projectTitle: "김대표 인터뷰", scope: "transcript", format: "json", allMedia: true })).toBe("김대표 인터뷰_전사문_전체.json");
    expect(buildExportFileName({ projectTitle: "김대표 인터뷰", scope: "drafts", format: "md", demo: true })).toBe("김대표 인터뷰_정리_데모.md");
    expect(buildExportFileName({ projectTitle: "A/B: 테스트?", scope: "qa", format: "txt" })).toBe("A_B_ 테스트__질문하기.txt");
    expect(buildExportFileName({ projectTitle: "  ...  ", scope: "qa", format: "md" })).toBe("인터뷰_질문하기.md");
  });

  it("normalizes decomposed Hangul (macOS) to NFC and strips control characters", () => {
    const nfd = "인터뷰".normalize("NFD");
    expect(nfd).not.toBe("인터뷰");
    expect(sanitizeFileNamePart(`${nfd}\u0007 파일`)).toBe("인터뷰_ 파일");
  });

  it("builds archive titles", () => {
    expect(buildExportTitle({ scope: "transcript", mediaName: "interview-1.m4a" })).toBe("전사문 · interview-1.m4a");
    expect(buildExportTitle({ scope: "transcript", mediaCount: 2 })).toBe("전사문 · 녹음 2개 전체");
    expect(buildExportTitle({ scope: "qa", qaCount: 3 })).toBe("질문하기 기록 · 3건");
  });
});

describe("옵션·비활성 사유", () => {
  it("keeps only options that apply to the scope and format", () => {
    expect(resolveExportOptions("transcript", "txt", { timestamps: false })).toEqual({ timestamps: false, speakers: true });
    expect(resolveExportOptions("transcript", "srt", { timestamps: false, speakers: false })).toEqual({ speakers: false });
    expect(resolveExportOptions("transcript", "json", {})).toEqual({});
    expect(resolveExportOptions("drafts", "md", { timestamps: true })).toEqual({});
    expect(resolveExportOptions("report", "docx", {})).toEqual({ includeTranscript: false });
    expect(resolveExportOptions("report", "docx", { includeTranscript: true })).toEqual({ includeTranscript: true, timestamps: true, speakers: true });
    expect(applicableOptions("report", "json", true)).toEqual(["includeTranscript"]);
  });

  it("explains why an export is not possible", () => {
    const none: ExportAvailability = { transcripts: [], draft: null, qa: { completed: 0, total: 0, demo: 0 } };
    expect(exportBlockReason(none, { scope: "transcript", format: "txt", mediaId: null, includeTranscript: false })?.code).toBe("NO_TRANSCRIPT");
    expect(exportBlockReason(none, { scope: "drafts", format: "md", mediaId: null, includeTranscript: false })?.message).toContain("아직 정리가 없어요");
    expect(exportBlockReason(none, { scope: "qa", format: "md", mediaId: null, includeTranscript: false })?.code).toBe("NO_QA");
    expect(exportBlockReason(none, { scope: "report", format: "docx", mediaId: null, includeTranscript: true })?.code).toBe("EMPTY_REPORT");
    const some: ExportAvailability = {
      transcripts: [{ mediaId: "m1", mediaName: "a.m4a", transcriptId: "t1", version: 2, segmentCount: 3, hasTimestamps: false, isDemo: false, updatedAt: 0 }],
      draft: { status: "generating", hasContent: false, isDemo: false, stale: false, reviewedSections: 0, errorMessage: null },
      qa: { completed: 1, total: 2, demo: 0 },
    };
    expect(exportBlockReason(some, { scope: "transcript", format: "txt", mediaId: "m1", includeTranscript: false })).toBeNull();
    expect(exportBlockReason(some, { scope: "transcript", format: "srt", mediaId: "m1", includeTranscript: false })?.message).toContain("문장 시간이 없어 자막을 만들 수 없어요");
    expect(exportBlockReason(some, { scope: "transcript", format: "vtt", mediaId: null, includeTranscript: false })?.code).toBe("SUBTITLE_NEEDS_FILE");
    expect(exportBlockReason(some, { scope: "drafts", format: "md", mediaId: null, includeTranscript: false })?.code).toBe("DRAFT_GENERATING");
    expect(exportBlockReason(some, { scope: "report", format: "md", mediaId: null, includeTranscript: false })).toBeNull();
  });

  it("describes the basis of a saved document and detects later transcript edits", () => {
    expect(describeSources({ sources: [{ mediaId: "m1", transcriptId: "t1", version: 3 }] })).toBe("전사문 v3 기준");
    expect(describeSources({ sources: [{ mediaId: "m1", transcriptId: "t1", version: 3 }, { mediaId: "m1", transcriptId: "t1", version: 2 }] })).toBe("전사문 v2·v3 기준");
    expect(describeSources({ sources: [{ mediaId: "m1", transcriptId: "t1", version: 3 }, { mediaId: "m2", transcriptId: "t2", version: 1 }] })).toBe("녹음 2개 전사문 기준");
    expect(describeSources({ sources: [] })).toBeNull();
    const current = [{ mediaId: "m1", mediaName: "a", transcriptId: "t1", version: 4, segmentCount: 1, hasTimestamps: true, isDemo: false, updatedAt: 0 }];
    expect(isExportOutdated({ sources: [{ mediaId: "m1", transcriptId: "t1", version: 3 }] }, current)).toBe(true);
    expect(isExportOutdated({ sources: [{ mediaId: "m1", transcriptId: "t1", version: 4 }] }, current)).toBe(false);
    expect(isExportOutdated({ sources: [{ mediaId: "gone", transcriptId: "tx", version: 1 }] }, current)).toBe(false);
  });
});

describe("AI 데이터 정리 (다른 기능이 쓴 JSON)", () => {
  it("tolerates partial or malformed draft content", () => {
    expect(normalizeDraftContent(null)).toEqual({ summary: null, keyQuotes: [], questionnaire: [] });
    const c = normalizeDraftContent({ summary: { headline: " 제목 \n" }, keyQuotes: [{ quote: "발언" }, { foo: 1 }], questionnaire: [{ question: "질문", category: "weird" }] });
    expect(c.summary).toEqual({ headline: "제목", overview: "", keyPoints: [], topics: [] });
    expect(c.keyQuotes).toEqual([{ id: "kq1", quote: "발언", speaker: null, context: "", refs: [] }]);
    expect(c.questionnaire[0]!.category).toBe("new");
    expect(normalizeReview({ summary: { reviewed: true, reviewedAt: 5 } }).keyQuotes).toEqual({ reviewed: false, reviewedAt: null });
  });

  it("falls back to answerText when answer blocks are missing", () => {
    const a = normalizeAnswer(null, "답변입니다.", [{ mediaId: "m", segmentIds: ["s"], startMs: 0, endMs: 10, citedText: "원문", label: "a · 00:00" }]);
    expect(a.blocks).toHaveLength(1);
    expect(a.blocks[0]!.citations[0]!.citedText).toBe("원문");
    expect(normalizeAnswer(undefined, null, null).blocks).toEqual([]);
  });

  it("removes characters that would corrupt DOCX XML", async () => {
    const t = transcript({}, [{ startMs: 0, endMs: 1000, speaker: null, text: "제어\u0001문자￿포함" }]);
    const c = ctx({ transcripts: [{ ...t, segments: t.segments.map((s) => ({ ...s, text: normalizeDraftContent({ summary: { headline: s.text } }).summary!.headline })) }], draft: null, qa: [] });
    const xml = unzip(await renderDocx(buildExportDocument(c, "transcript", { timestamps: false, speakers: false }), { projectTitle: "p" })).get("word/document.xml")!;
    expect(xml).toContain("제어문자포함");
  });
});
