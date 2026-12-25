import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { detectSilences, extractChunk, parseSilenceDetect, planChunks, type Silence } from "@/lib/stt/chunking";
import { probeMedia, runProcess } from "@/lib/media/ffmpeg";
import { getConfig, resetConfigForTests } from "@/lib/server/config";
import { tmpDir } from "@/lib/server/storage";

const SAMPLE_STDERR = `
[silencedetect @ 0x5581] silence_start: 9.0012
[silencedetect @ 0x5581] silence_end: 10.0004 | silence_duration: 0.9992
size=N/A time=00:00:20.00 bitrate=N/A speed= 500x
[silencedetect @ 0x5581] silence_start: 19.5
[silencedetect @ 0x5581] silence_end: 20.25 | silence_duration: 0.75
[silencedetect @ 0x5581] silence_start: 28.9
`;

function covers(plan: ReturnType<typeof planChunks>, durationMs: number) {
  expect(plan[0]!.startMs).toBe(0);
  expect(plan.at(-1)!.endMs).toBe(durationMs);
  for (let i = 1; i < plan.length; i += 1) expect(plan[i]!.startMs).toBe(plan[i - 1]!.endMs);
  plan.forEach((c, i) => expect(c.index).toBe(i));
}

describe("긴 녹음 분할 계획 (S12-F02)", () => {
  it("ffmpeg silencedetect 출력 해석 (파일 끝까지 이어진 무음은 길이로 닫음)", () => {
    expect(parseSilenceDetect(SAMPLE_STDERR, 30_000)).toEqual([
      { startMs: 9001, endMs: 10_000 },
      { startMs: 19_500, endMs: 20_250 },
      { startMs: 28_900, endMs: 30_000 },
    ]);
    expect(parseSilenceDetect(SAMPLE_STDERR)).toHaveLength(2);
    expect(parseSilenceDetect("")).toEqual([]);
  });

  it("짧은 파일(구간 길이×1.2 이하)은 나누지 않는다", () => {
    expect(planChunks(70_000, 60_000, [])).toEqual([{ index: 0, startMs: 0, endMs: 70_000, cut: "end" }]);
    expect(planChunks(72_000, 60_000, [{ startMs: 30_000, endMs: 31_000 }])).toHaveLength(1);
    expect(planChunks(0, 60_000, [])).toEqual([]);
  });

  it("경계 ±20% 안의 무음 한가운데에서 자른다 — 목표에 가깝고 긴 무음 우선", () => {
    const silences: Silence[] = [
      { startMs: 40_000, endMs: 41_000 }, // 창 밖(48~72초)
      { startMs: 52_000, endMs: 52_300 }, // 창 안, 짧고 멀다
      { startMs: 58_000, endMs: 59_500 }, // 창 안, 목표(60초)에 가깝고 길다 → 선택 (중앙 58.75초)
      { startMs: 63_000, endMs: 63_200 }, // 창 안, 짧다
      { startMs: 118_500, endMs: 119_500 }, // 두 번째 목표(118.75초) 근처
    ];
    const plan = planChunks(150_000, 60_000, silences);
    expect(plan.map((c) => [c.startMs, c.endMs, c.cut])).toEqual([
      [0, 58_750, "silence"],
      [58_750, 119_000, "silence"],
      [119_000, 150_000, "end"],
    ]);
    covers(plan, 150_000);
  });

  it("창 안에 무음이 없으면 목표 지점에서 강제로 자르고, 1.2배 이하의 나머지는 마지막 구간으로 묶는다", () => {
    const plan = planChunks(200_000, 60_000, [{ startMs: 5_000, endMs: 6_000 }]);
    expect(plan.map((c) => [c.startMs, c.endMs, c.cut])).toEqual([
      [0, 60_000, "hard"],
      [60_000, 120_000, "hard"],
      [120_000, 180_000, "hard"],
      [180_000, 200_000, "end"],
    ]);
    covers(plan, 200_000);
    // 나머지 70초(≤ 72초)는 따로 자르지 않는다
    expect(planChunks(190_000, 60_000, []).map((c) => [c.startMs, c.endMs])).toEqual([
      [0, 60_000],
      [60_000, 120_000],
      [120_000, 190_000],
    ]);
    // 3시간 녹음 · 10분 구간 → 모든 구간 길이 0.8~1.2배(마지막 제외)
    const long = planChunks(3 * 3600_000, 600_000, Array.from({ length: 500 }, (_, i) => ({ startMs: i * 21_700, endMs: i * 21_700 + 700 })));
    covers(long, 3 * 3600_000);
    for (const c of long.slice(0, -1)) {
      expect(c.endMs - c.startMs).toBeGreaterThanOrEqual(480_000);
      expect(c.endMs - c.startMs).toBeLessThanOrEqual(720_000);
    }
    expect(long.at(-1)!.endMs - long.at(-1)!.startMs).toBeLessThanOrEqual(720_000);
  });

  it("실제 오디오: ffmpeg 로 무음을 찾고 구간을 정확한 길이로 추출한다", async () => {
    resetConfigForTests();
    const dir = tmpDir();
    const src = path.join(dir, "pattern.mp3");
    // 9초 소리 + 1초 무음 반복, 150초, 16kHz mono 48kbps (앱의 전사용 오디오와 같은 형식)
    const r = await runProcess("ffmpeg", [
      "-hide_banner",
      "-nostdin",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "aevalsrc='if(lt(mod(t,10),9),0.4*sin(2*PI*440*t),0)':s=16000:d=150",
      "-ac",
      "1",
      "-c:a",
      "libmp3lame",
      "-b:a",
      "48k",
      src,
    ]);
    expect(r.code, r.stderr.slice(-400)).toBe(0);
    const silences = await detectSilences(src, { durationMs: 150_000 });
    expect(silences.length).toBeGreaterThanOrEqual(14);
    const near60 = silences.find((s) => s.startMs > 58_000 && s.endMs < 61_500);
    expect(near60).toBeTruthy();
    const plan = planChunks(150_000, 60_000, silences);
    expect(plan).toHaveLength(3);
    expect(plan[0]!.cut).toBe("silence");
    expect(Math.abs(plan[0]!.endMs - 59_500)).toBeLessThan(400);
    expect(Math.abs(plan[1]!.endMs - 119_500)).toBeLessThan(400);

    const out = path.join(dir, "chunk.mp3");
    await extractChunk(src, out, plan[1]!.startMs, plan[1]!.endMs - plan[1]!.startMs);
    const probe = await probeMedia(out);
    expect(Math.abs((probe.durationMs ?? 0) - (plan[1]!.endMs - plan[1]!.startMs))).toBeLessThan(150);
    expect(probe.audio?.sampleRate).toBe(16_000);
    expect(probe.audio?.channels).toBe(1);
    fs.rmSync(out, { force: true });
  });

  it("손상된 전사용 오디오: 무음 검출·구간 추출 실패 사유의 기술 상세에 서버 절대 경로를 남기지 않는다", async () => {
    resetConfigForTests();
    const dir = tmpDir();
    const bad = path.join(dir, "audio.mp3");
    fs.writeFileSync(bad, "#EXTM3U\nthis is not audio\n".repeat(50));
    const dataDir = path.resolve(getConfig().dataDir);

    const silence = await detectSilences(bad, { durationMs: 10_000 }).then(
      () => null,
      (e: unknown) => e as { code?: string; detail?: string | null },
    );
    expect(silence?.code).toBe("SILENCE_DETECT_FAILED");
    expect(silence?.detail ?? "").not.toContain(dataDir);

    const chunk = await extractChunk(bad, path.join(dir, "chunk.mp3"), 0, 5_000).then(
      () => null,
      (e: unknown) => e as { code?: string; detail?: string | null },
    );
    expect(chunk?.code).toBe("CHUNK_EXTRACT_FAILED");
    expect(chunk?.detail ?? "").not.toContain(dataDir);
  });

  it("무음 검출은 취소 신호로 즉시 멈춘다", async () => {
    resetConfigForTests();
    const ctl = new AbortController();
    ctl.abort();
    await expect(detectSilences("/nonexistent.mp3", { signal: ctl.signal })).rejects.toMatchObject({ name: "AbortError" });
  });
});
