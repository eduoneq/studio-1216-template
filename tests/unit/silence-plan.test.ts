import { describe, expect, it } from "vitest";
import { MIN_KEEP_MS, complement, mapTime, normalizeSilences, planCut, remapSegments } from "@/lib/media/silence/plan";
import { estimateVideoSeconds, cutOutputBlockReason, defaultOutputs, formatClock, formatSeconds, formatSpan, type CutLimits } from "@/lib/media/silence/options";

const OPTS = { minSilenceMs: 800, paddingMs: 200 };

describe("무음 빼기 계획 planCut", () => {
  it("무음 양끝에 여백을 남기고 가운데만 뺀다", () => {
    const plan = planCut(20_000, [{ startMs: 5_000, endMs: 7_000 }], OPTS);
    expect(plan.removed).toEqual([{ startMs: 5_200, endMs: 6_800 }]);
    expect(plan.keeps).toEqual([
      { startMs: 0, endMs: 5_200 },
      { startMs: 6_800, endMs: 20_000 },
    ]);
    expect(plan.removedMs).toBe(1_600);
    expect(plan.keptMs).toBe(18_400);
    expect(plan.cutCount).toBe(1);
  });

  it("여백을 남기고 남은 무음이 최소 길이보다 짧으면 자르지 않는다", () => {
    // 1.1초 무음 - 여백 0.4초 = 0.7초 < 0.8초
    expect(planCut(20_000, [{ startMs: 5_000, endMs: 6_100 }], OPTS).cutCount).toBe(0);
    // 1.2초 무음 - 0.4초 = 0.8초 → 자른다(경계 포함)
    const plan = planCut(20_000, [{ startMs: 5_000, endMs: 6_200 }], OPTS);
    expect(plan.removed).toEqual([{ startMs: 5_200, endMs: 6_000 }]);
    // 여백을 넉넉하게(0.35초) 두면 같은 무음도 자르지 않는다
    expect(planCut(20_000, [{ startMs: 5_000, endMs: 6_200 }], { minSilenceMs: 800, paddingMs: 350 }).cutCount).toBe(0);
  });

  it("파일 맨 앞 무음은 말 앞 여백만, 맨 끝 무음은 말 뒤 여백만 남긴다", () => {
    const plan = planCut(30_000, [
      { startMs: 0, endMs: 3_000 },
      { startMs: 27_000, endMs: 30_000 },
    ], OPTS);
    expect(plan.removed).toEqual([
      { startMs: 0, endMs: 2_800 },
      { startMs: 27_200, endMs: 30_000 },
    ]);
    expect(plan.keeps).toEqual([{ startMs: 2_800, endMs: 27_200 }]);
    // silencedetect 의 처음 시각 흔들림(수십 ms)도 처음 무음으로 본다
    expect(planCut(30_000, [{ startMs: 12, endMs: 3_000 }], OPTS).removed[0]).toEqual({ startMs: 0, endMs: 2_800 });
  });

  it("뺄 구간 사이에 남는 아주 짧은 조각(100ms 미만)은 뺄 구간에 합친다", () => {
    // 무음 두 개 사이에 80ms 짜리 소리(딸깍 소리 등)만 있는 경우
    const plan = planCut(20_000, [
      { startMs: 2_000, endMs: 6_000 },
      { startMs: 6_080, endMs: 10_000 },
    ], { minSilenceMs: 800, paddingMs: 0 });
    // 사이 조각 80ms → 합쳐서 한 구간
    expect(plan.removed).toEqual([{ startMs: 2_000, endMs: 10_000 }]);
    expect(plan.keeps.every((k) => k.endMs - k.startMs >= MIN_KEEP_MS)).toBe(true);
    // 처음·끝의 짧은 조각도
    const edge = planCut(10_000, [{ startMs: 60, endMs: 9_000 }], { minSilenceMs: 500, paddingMs: 0 });
    expect(edge.keeps).toEqual([{ startMs: 9_000, endMs: 10_000 }]);
  });

  it("겹치는 무음은 합치고, 범위 밖은 자르고, 전부 무음이면 남길 구간이 없다", () => {
    expect(normalizeSilences(10_000, [
      { startMs: 3_000, endMs: 4_000 },
      { startMs: -50, endMs: 500 },
      { startMs: 3_500, endMs: 5_000 },
      { startMs: 9_500, endMs: 12_000 },
      { startMs: Number.NaN, endMs: 1 },
    ])).toEqual([
      { startMs: 0, endMs: 500 },
      { startMs: 3_000, endMs: 5_000 },
      { startMs: 9_500, endMs: 10_000 },
    ]);
    const all = planCut(10_000, [{ startMs: 0, endMs: 10_000 }], OPTS);
    expect(all.keeps).toEqual([]);
    expect(all.keptMs).toBe(0);
    expect(planCut(0, [], OPTS)).toMatchObject({ durationMs: 0, keeps: [], cutCount: 0 });
    expect(complement(10_000, [])).toEqual([{ startMs: 0, endMs: 10_000 }]);
  });

  it("남긴 길이 + 뺀 길이 = 전체 길이, 구간은 시간 순서로 겹치지 않는다 (무작위 무음 200개)", () => {
    let seed = 7;
    const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    const silences = Array.from({ length: 200 }, () => {
      const s = Math.round(rand() * 3_600_000);
      return { startMs: s, endMs: s + Math.round(300 + rand() * 4_000) };
    });
    const plan = planCut(3_600_000, silences, OPTS);
    expect(plan.keptMs + plan.removedMs).toBe(3_600_000);
    const all = [...plan.keeps, ...plan.removed].sort((a, b) => a.startMs - b.startMs);
    expect(all[0]!.startMs).toBe(0);
    expect(all.at(-1)!.endMs).toBe(3_600_000);
    for (let i = 1; i < all.length; i += 1) expect(all[i]!.startMs).toBe(all[i - 1]!.endMs);
    expect(plan.keeps.every((k) => k.endMs - k.startMs >= MIN_KEEP_MS)).toBe(true);
    expect(plan.removed.every((r) => r.endMs - r.startMs >= 800)).toBe(true);
  });
});

describe("시간 옮기기 mapTime · remapSegments", () => {
  const keeps = [
    { startMs: 0, endMs: 5_000 },
    { startMs: 7_000, endMs: 10_000 },
    { startMs: 15_000, endMs: 20_000 },
  ];

  it("원본 시각을 무음 뺀 시각으로 옮긴다 (뺀 구간 안은 닫힌 자리로)", () => {
    expect(mapTime(0, keeps)).toBe(0);
    expect(mapTime(4_000, keeps)).toBe(4_000);
    expect(mapTime(6_000, keeps)).toBe(5_000);
    expect(mapTime(7_000, keeps)).toBe(5_000);
    expect(mapTime(8_000, keeps)).toBe(6_000);
    expect(mapTime(12_000, keeps)).toBe(8_000);
    expect(mapTime(16_000, keeps)).toBe(9_000);
    expect(mapTime(25_000, keeps)).toBe(13_000);
  });

  it("뺀 구간에 걸친 문장은 경계로 자르고, 100ms 미만이 되면 버린다", () => {
    const segs = [
      { startMs: 1_000, endMs: 3_000, text: "안쪽" },
      { startMs: 4_000, endMs: 8_000, text: "걸침" },
      { startMs: 11_000, endMs: 14_000, text: "뺀 곳 안" },
      { startMs: 9_950, endMs: 15_030, text: "아주 짧게 남음" },
      { startMs: 16_000, endMs: 30_000, text: "끝 넘음" },
    ];
    expect(remapSegments(segs, keeps)).toEqual([
      { startMs: 1_000, endMs: 3_000, text: "안쪽" },
      { startMs: 4_000, endMs: 6_000, text: "걸침" },
      { startMs: 9_000, endMs: 13_000, text: "끝 넘음" },
    ]);
  });
});

describe("무음 빼기 선택지·막힌 사유", () => {
  const limits: CutLimits = { videoMaxSeconds: 200, videoSpeed1080p: 1, videoSourceMaxBytes: 200 * 1024 * 1024, audioSourceMaxBytes: 300 * 1024 * 1024, serverless: true };
  const video = { kind: "video" as const, sizeBytes: 50 * 1024 * 1024, width: 1920, height: 1080, transcript: { hasTimestamps: true, isDemo: false } };

  it("기본 결과물: 영상이면 XML·자막·영상, 음성이면 음성·자막", () => {
    expect(defaultOutputs("video")).toEqual(["xml", "srt", "video"]);
    expect(defaultOutputs("audio")).toEqual(["audio", "srt"]);
  });

  it("영상은 예상 시간이 예산을 넘으면 막고 XML 컷 목록을 안내한다 (한도 없음이면 막지 않음)", () => {
    expect(cutOutputBlockReason("video", video, { keptMs: 120_000 }, limits)).toBeNull();
    const block = cutOutputBlockReason("video", video, { keptMs: 600_000 }, limits);
    expect(block?.code).toBe("CUT_TIME_LIMIT");
    expect(block?.message).toContain("XML 컷 목록");
    expect(cutOutputBlockReason("video", video, { keptMs: 600_000 }, { ...limits, videoMaxSeconds: null })).toBeNull();
    // 720p 는 화소가 적어 더 빨리 끝난다고 본다
    expect(estimateVideoSeconds({ keptMs: 300_000, width: 1280, height: 720 }, limits)).toBeLessThan(estimateVideoSeconds({ keptMs: 300_000, width: 1920, height: 1080 }, limits));
    expect(cutOutputBlockReason("video", { ...video, sizeBytes: 500 * 1024 * 1024 }, { keptMs: 10_000 }, limits)?.code).toBe("CUT_SOURCE_TOO_LARGE");
    expect(cutOutputBlockReason("video", { ...video, kind: "audio" }, { keptMs: 10_000 }, limits)?.code).toBe("NOT_VIDEO");
  });

  it("자막은 전사문·문장 시간이 있어야 한다", () => {
    expect(cutOutputBlockReason("srt", { ...video, transcript: null }, { keptMs: 1 }, limits)?.code).toBe("NO_TRANSCRIPT");
    expect(cutOutputBlockReason("vtt", { ...video, transcript: { hasTimestamps: false, isDemo: false } }, { keptMs: 1 }, limits)?.code).toBe("NO_TIMESTAMPS");
    expect(cutOutputBlockReason("xml", { ...video, transcript: null }, { keptMs: 1 }, limits)).toBeNull();
  });

  it("길이 문구", () => {
    expect(formatSpan(72_000)).toBe("1분 12초");
    expect(formatSpan(45_400)).toBe("45초");
    expect(formatSpan(3_720_000)).toBe("1시간 2분");
    expect(formatClock(1_450_000)).toBe("24:10");
    expect(formatClock(3_723_000)).toBe("1:02:03");
    // 선택지 표시: 여백 0.35초는 반올림하지 않는다
    expect([100, 200, 350, 500, 800, 1200, 2000].map(formatSeconds)).toEqual(["0.1초", "0.2초", "0.35초", "0.5초", "0.8초", "1.2초", "2초"]);
  });
});
