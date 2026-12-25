import { describe, expect, it } from "vitest";
import { buildEdl } from "@/lib/media/silence/edl";
import { frameClips, framesToTimecode, parseFrameRate, resolveFrameRate, timelineFrames, formatFps } from "@/lib/media/silence/timecode";
import { buildFcpXml, filePathUrl, xmlEscape, type CutListSource } from "@/lib/media/silence/xml";
import { buildCutFilterScript, overBudget, parseProgressBlock } from "@/lib/media/silence/ffmpeg-cut";
import { streamFrameRate } from "@/lib/media/ffmpeg";

const KEEPS = [
  { startMs: 0, endMs: 5_000 },
  { startMs: 6_800, endMs: 20_000 },
];

const VIDEO: CutListSource = { fileName: "김대표 인터뷰 & 1.mp4", durationMs: 20_000, hasVideo: true, width: 1920, height: 1080, channels: 2, sampleRate: 48_000 };

function count(text: string, re: RegExp): number {
  return text.match(re)?.length ?? 0;
}

/** 여는 태그와 닫는 태그 수가 맞는지 (자기 닫힘 태그 제외) — 간단한 짜임 확인 */
function balanced(xml: string, tag: string): boolean {
  return count(xml, new RegExp(`<${tag}(\\s[^>]*)?(?<!/)>`, "g")) === count(xml, new RegExp(`</${tag}>`, "g"));
}

describe("프레임레이트", () => {
  it("ffprobe 분수 → 숫자 (0/0·시간 단위 값은 버림)", () => {
    expect(parseFrameRate("30000/1001")).toBeCloseTo(29.97, 2);
    expect(parseFrameRate("25/1")).toBe(25);
    expect(parseFrameRate("0/0")).toBeNull();
    expect(parseFrameRate("1000/1")).toBeNull();
    expect(parseFrameRate("")).toBeNull();
    // 기준값이 평균과 2% 안이면 기준값(휴대폰 가변 프레임 30fps), 아니면 평균
    expect(streamFrameRate("30/1", "1803000/60137")).toBe(30);
    expect(streamFrameRate("1000/1", "30/1")).toBe(30);
    expect(streamFrameRate("60/1", "25/1")).toBe(25);
    expect(streamFrameRate("0/0", "0/0")).toBeNull();
  });

  it("NTSC 계열은 정수 timebase + ntsc TRUE, 없으면 30fps 가정", () => {
    expect(resolveFrameRate(30000 / 1001)).toMatchObject({ timebase: 30, ntsc: true, assumed: false });
    expect(resolveFrameRate(24000 / 1001)).toMatchObject({ timebase: 24, ntsc: true });
    expect(resolveFrameRate(60000 / 1001)).toMatchObject({ timebase: 60, ntsc: true });
    expect(resolveFrameRate(25)).toMatchObject({ timebase: 25, ntsc: false, fps: 25 });
    expect(resolveFrameRate(29.98)).toMatchObject({ timebase: 30, ntsc: false });
    expect(resolveFrameRate(null)).toMatchObject({ timebase: 30, ntsc: false, assumed: true });
    expect(formatFps(resolveFrameRate(30000 / 1001))).toBe("29.97fps");
    expect(formatFps(resolveFrameRate(24000 / 1001))).toBe("23.976fps");
    expect(formatFps(resolveFrameRate(25))).toBe("25fps");
  });

  it("프레임 클립: 타임라인은 누적 반올림 — 전체 길이가 남긴 길이에서 반 프레임 넘게 어긋나지 않는다", () => {
    const fr = resolveFrameRate(30000 / 1001);
    const clips = frameClips(KEEPS, fr, 20_000);
    expect(clips).toEqual([
      { srcIn: 0, srcOut: 150, recIn: 0, recOut: 150 },
      { srcIn: 204, srcOut: 599, recIn: 150, recOut: 545 },
    ]);
    // 무음 300곳 · 1시간
    const many = Array.from({ length: 300 }, (_, i) => ({ startMs: i * 12_000 + 1_000, endMs: i * 12_000 + 1_000 + 7_777 }));
    const keptMs = many.reduce((s, k) => s + k.endMs - k.startMs, 0);
    const big = frameClips(many, fr, 3_600_000);
    expect(Math.abs(timelineFrames(big) / fr.fps - keptMs / 1000)).toBeLessThanOrEqual(0.5 / fr.fps + 1e-9);
    for (let i = 1; i < big.length; i += 1) expect(big[i]!.recIn).toBe(big[i - 1]!.recOut);
  });

  it("NON-DROP FRAME 타임코드", () => {
    expect(framesToTimecode(0, { timebase: 30 })).toBe("00:00:00:00");
    expect(framesToTimecode(204, { timebase: 30 })).toBe("00:00:06:24");
    expect(framesToTimecode(30 * 3600 + 29, { timebase: 30 })).toBe("01:00:00:29");
    expect(framesToTimecode(25 * 61 + 3, { timebase: 25 })).toBe("00:01:01:03");
  });
});

describe("Final Cut Pro 7 XML (xmeml v5)", () => {
  it("시퀀스·rate·영상 트랙·오디오 트랙(채널 수)·clipitem in/out 프레임", () => {
    const fr = resolveFrameRate(30000 / 1001);
    const xml = buildFcpXml({ sequenceName: "인터뷰 · 무음 뺌", source: VIDEO, frameRate: fr, keeps: KEEPS });
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE xmeml>')).toBe(true);
    expect(xml).toContain('<xmeml version="5">');
    expect(xml).toMatch(/<sequence id="sequence-1">\s*<name>인터뷰 · 무음 뺌<\/name>\s*<duration>545<\/duration>\s*<rate>\s*<timebase>30<\/timebase>\s*<ntsc>TRUE<\/ntsc>/);
    // 영상 트랙 1개 + 오디오 트랙 2개(스테레오), 클립 2개씩
    expect(count(xml, /<track>/g)).toBe(3);
    expect(count(xml, /<clipitem id="clipitem-v1-\d+">/g)).toBe(2);
    expect(count(xml, /<clipitem id="clipitem-a[12]-\d+">/g)).toBe(4);
    expect(xml).toMatch(/<clipitem id="clipitem-v1-2">[\s\S]*?<start>150<\/start>\s*<end>545<\/end>\s*<in>204<\/in>\s*<out>599<\/out>/);
    expect(xml).toMatch(/<sourcetrack>\s*<mediatype>audio<\/mediatype>\s*<trackindex>2<\/trackindex>/);
    // file 은 한 번만 정의하고 나머지는 가리킨다
    expect(count(xml, /<file id="file-1">/g)).toBe(1);
    expect(count(xml, /<file id="file-1"\/>/g)).toBe(5);
    expect(xml).toContain("<pathurl>file://localhost/%EA%B9%80%EB%8C%80%ED%91%9C%20%EC%9D%B8%ED%84%B0%EB%B7%B0%20%26%201.mp4</pathurl>");
    expect(xml).toContain("<name>김대표 인터뷰 &amp; 1.mp4</name>");
    expect(xml).toContain("<width>1920</width>");
    expect(xml).toContain("<samplerate>48000</samplerate>");
    expect(xml).toContain("<channelcount>2</channelcount>");
    for (const tag of ["xmeml", "sequence", "media", "video", "audio", "track", "clipitem", "file", "rate", "timecode", "link"]) expect(balanced(xml, tag), tag).toBe(true);
  });

  it("음성만이면 오디오 트랙만 (모노 1개), 정수 프레임레이트는 ntsc FALSE, 가정 안내는 주석으로", () => {
    const xml = buildFcpXml({
      sequenceName: "음성",
      source: { ...VIDEO, fileName: "voice.m4a", hasVideo: false, width: null, height: null, channels: 1, sampleRate: 44_100 },
      frameRate: resolveFrameRate(25),
      keeps: KEEPS,
      notes: ["녹음에서 프레임레이트를 읽지 못해 30fps 로 가정했어요 -- 확인"],
    });
    expect(count(xml, /<track>/g)).toBe(1);
    expect(count(xml, /<clipitem id="clipitem-v1/g)).toBe(0);
    expect(count(xml, /<clipitem id="clipitem-a1-\d+">/g)).toBe(2);
    expect(xml).toContain("<ntsc>FALSE</ntsc>");
    expect(xml).toContain("<timebase>25</timebase>");
    expect(xml).toMatch(/<!-- 녹음에서 프레임레이트를 읽지 못해 30fps 로 가정했어요 - 확인 -->/);
    // 주석 안에는 '--' 가 없어야 한다 (XML 규칙)
    for (const m of xml.matchAll(/<!-- ([\s\S]*?) -->/g)) expect(m[1]).not.toContain("--");
  });

  it("XML 에 넣을 수 없는 문자를 이스케이프한다", () => {
    expect(xmlEscape(`a<b>&"c'\u0001`)).toBe("a&lt;b&gt;&amp;&quot;c&apos;");
    expect(filePathUrl("a/b c.mp4")).toBe("file://localhost/a_b%20c.mp4");
  });
});

describe("CMX3600 EDL", () => {
  it("머리말·이벤트 줄·원본/타임라인 타임코드·FROM CLIP NAME", () => {
    const fr = resolveFrameRate(30000 / 1001);
    const edl = buildEdl({ title: "인터뷰 · 무음 뺌", source: VIDEO, frameRate: fr, keeps: KEEPS });
    const lines = edl.split("\r\n");
    expect(lines[0]).toBe("TITLE: 인터뷰 · 무음 뺌");
    expect(lines[1]).toBe("FCM: NON-DROP FRAME");
    expect(lines[3]).toBe("001  AX       AA/V  C        00:00:00:00 00:00:05:00 00:00:00:00 00:00:05:00");
    expect(lines[4]).toBe("* FROM CLIP NAME: 김대표 인터뷰 & 1.mp4");
    expect(lines[6]).toBe("002  AX       AA/V  C        00:00:06:24 00:00:19:29 00:00:05:00 00:00:18:05");
    expect(edl).not.toContain("\n\n\n");
  });

  it("음성만이면 AA, 25fps 타임코드", () => {
    const edl = buildEdl({ title: "t", source: { ...VIDEO, hasVideo: false }, frameRate: resolveFrameRate(25), keeps: KEEPS, notes: ["안내"] });
    expect(edl).toContain("001  AX       AA    C        00:00:00:00 00:00:05:00 00:00:00:00 00:00:05:00");
    expect(edl).toContain("002  AX       AA    C        00:00:06:20 00:00:20:00 00:00:05:00 00:00:18:05");
    expect(edl).toContain("* 안내");
  });
});

describe("ffmpeg 필터 스크립트·시간 예산", () => {
  it("구간마다 trim/atrim + setpts/asetpts, concat 한 번", () => {
    const audio = [
      { start: 0, end: 1.5 },
      { start: 2.25, end: 4 },
    ];
    const script = buildCutFilterScript({ audio, video: audio });
    expect(script).toContain("[0:V:0]trim=start=0.000000:end=1.500000,setpts=PTS-STARTPTS[v0]");
    expect(script).toContain("[0:a:0]atrim=start=2.250000:end=4.000000,asetpts=PTS-STARTPTS[a1]");
    expect(script).toContain("[v0][a0][v1][a1]concat=n=2:v=1:a=1[cv][outa]");
    expect(script).toContain("format=yuv420p[outv]");
    const audioOnly = buildCutFilterScript({ audio });
    expect(audioOnly).toContain("[a0][a1]concat=n=2:v=0:a=1[outa]");
    expect(audioOnly).not.toContain("[0:V:0]");
  });

  it("진행 줄 해석과 예산 판단", () => {
    expect(parseProgressBlock("frame=10\nout_time_us=2500000\nspeed=1.2x\nprogress=continue\n")).toEqual({ outSec: 2.5, end: false });
    expect(parseProgressBlock("out_time_us=1\nprogress=end\n").end).toBe(true);
    const t0 = 1_000_000;
    // 10초 동안 5초 분량(0.5배속) — 남은 115초에 230초 → 10 + 230 > 예산 200초
    expect(overBudget({ now: t0 + 10_000, startedAt: t0, encodeStartedAt: t0, outSec: 5, expectedSec: 120, budgetSec: 200 })).toBe(true);
    // 10초 동안 50초 분량(5배속) — 남은 50초에 10초 → 통과
    expect(overBudget({ now: t0 + 10_000, startedAt: t0, encodeStartedAt: t0, outSec: 50, expectedSec: 100, budgetSec: 200 })).toBe(false);
    // 속도를 재기 전(8초 미만)에는 멈추지 않는다
    expect(overBudget({ now: t0 + 3_000, startedAt: t0, encodeStartedAt: t0, outSec: 0.1, expectedSec: 100, budgetSec: 200 })).toBe(false);
    // 예산 자체를 넘으면 바로
    expect(overBudget({ now: t0 + 201_000, startedAt: t0, encodeStartedAt: t0 + 100_000, outSec: 99, expectedSec: 100, budgetSec: 200 })).toBe(true);
  });
});
