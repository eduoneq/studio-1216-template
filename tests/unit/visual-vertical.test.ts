import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { beforeEach, describe, expect, it } from "vitest";
import { getSqlite } from "@/lib/db/client";
import { claimNextJob, completeJob, failJob, getJob, latestJobFor, setJobExternalId, updateJobProgress } from "@/lib/jobs/queue";
import type { JobContext } from "@/lib/jobs/types";
import { createMediaSlot, updateMedia } from "@/lib/media/repo";
import { getVisual, toVisualDTO } from "@/lib/higgsfield/repo";
import { createVisual } from "@/lib/higgsfield/service";
import type { VisualParams } from "@/lib/higgsfield/api-types";
import { buildVerticalArgs, buildVerticalFilter, paperColorForFfmpeg, runVerticalEncode, VERTICAL_MAX_SEC } from "@/lib/higgsfield/vertical";
import { visualHandler } from "@/lib/higgsfield/visual-job";
import { getConfig } from "@/lib/server/config";
import { AppError, describeError } from "@/lib/server/errors";
import { resolveDataPath } from "@/lib/server/storage";
import { seedProject } from "./helpers";

/**
 * 세로 숏폼 '기본 변환' — Higgsfield 공개 API 에 reframe 이 없어 이 서버의 ffmpeg 로 9:16(1080×1920)을 만든다.
 * 실제 ffmpeg 로 인코딩하고 ffprobe 로 크기를 잰다. Higgsfield 키가 없어도 동작해야 한다(setup.ts 가 키를 지운다).
 */

const FIXTURE = path.resolve(process.cwd(), "tests/fixtures/video-with-audio.mp4");
const AUDIO_ONLY = path.resolve(process.cwd(), "tests/fixtures/tone-3s.wav");

beforeEach(() => {
  getSqlite().prepare(`UPDATE jobs SET status = 'canceled' WHERE status IN ('queued', 'processing')`).run();
});

function probe(abs: string): { width: number; height: number; audio: boolean; durationSec: number } {
  const r = spawnSync(getConfig().ffprobePath, ["-v", "error", "-show_entries", "stream=codec_type,width,height:format=duration", "-of", "json", abs], { encoding: "utf8" });
  const j = JSON.parse(r.stdout) as { streams: Array<{ codec_type: string; width?: number; height?: number }>; format: { duration: string } };
  const v = j.streams.find((s) => s.codec_type === "video")!;
  return { width: v.width!, height: v.height!, audio: j.streams.some((s) => s.codec_type === "audio"), durationSec: Number(j.format.duration) };
}

/** 첫 프레임의 한 점 색 (RGB) */
function pixelAt(abs: string, x: number, y: number): number[] {
  const r = spawnSync(getConfig().ffmpegPath, ["-v", "error", "-i", abs, "-frames:v", "1", "-vf", `format=rgb24,crop=2:2:${x}:${y}`, "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"]);
  return [...r.stdout.subarray(0, 3)];
}

function tmpOut(name: string): string {
  const dir = resolveDataPath(`tmp-vertical-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, name);
}

/** 프로젝트 + 준비된 영상 녹음(실제 파일) */
function seedVideo(opts: { fixture?: string; name?: string; durationMs?: number } = {}) {
  const { project } = seedProject();
  const name = opts.name ?? "interview-video.mp4";
  const slot = createMediaSlot({ projectId: project.id, originalName: name, sizeBytes: 1000 });
  const storagePath = `media/${project.id}/${slot.id}/original${path.extname(name)}`;
  fs.mkdirSync(path.dirname(resolveDataPath(storagePath)), { recursive: true });
  fs.copyFileSync(opts.fixture ?? FIXTURE, resolveDataPath(storagePath));
  const media = updateMedia(slot.id, { status: "ready", durationMs: opts.durationMs ?? 3000, storagePath });
  return { project, media };
}

async function processNext() {
  const job = claimNextJob("visual", Date.now() + 10 * 60_000);
  if (!job) throw new Error("no queued visual job");
  const ctx: JobContext = {
    job,
    signal: new AbortController().signal,
    progress: (v, stage) => updateJobProgress(job.id, v, stage, true),
    setExternalId: (id) => setJobExternalId(job.id, id),
  };
  try {
    const result = await visualHandler.run(ctx);
    completeJob(job.id, result ?? undefined);
    return { outcome: "completed" as const, jobId: job.id };
  } catch (err) {
    const d = describeError(err);
    failJob(job.id, d);
    await visualHandler.onFail?.(getJob(job.id)!, d);
    return { outcome: "failed" as const, jobId: job.id, code: d.code };
  }
}

function codeOf(fn: () => unknown): string | null {
  try {
    fn();
    return null;
  } catch (err) {
    return err instanceof AppError ? err.code : String(err);
  }
}

describe("필터·인자", () => {
  it("가운데 자르기 / 종이색(#F5F5F5) 여백 — 흐림 배경 필터는 쓰지 않는다", () => {
    expect(paperColorForFfmpeg()).toBe("0xF5F5F5");
    expect(buildVerticalFilter("crop")).toContain("crop=1080:1920");
    expect(buildVerticalFilter("pad")).toContain("pad=1080:1920:(ow-iw)/2:(oh-ih)/2:color=0xF5F5F5");
    for (const f of ["crop", "pad"] as const) expect(buildVerticalFilter(f)).not.toMatch(/blur|gblur|boxblur|split|overlay/);
  });

  it("-ss 는 -i 앞(빠른 찾기), -t 는 구간 길이, 오디오가 없으면 건너뛴다(0:a:0?)", () => {
    const args = buildVerticalArgs({ inputAbs: "/in.mp4", startMs: 1500, endMs: 4000, frame: "crop" }, "/out.mp4");
    expect(args.indexOf("-ss")).toBeLessThan(args.indexOf("-i"));
    expect(args[args.indexOf("-ss") + 1]).toBe("1.500");
    expect(args[args.indexOf("-t") + 1]).toBe("2.500");
    expect(args).toContain("0:a:0?");
  });
});

describe("실제 ffmpeg 인코딩", () => {
  it("가운데 자르기: 160×120 가로 영상 → 1080×1920, 소리 유지, 구간 길이", async () => {
    const out = tmpOut("crop.mp4");
    let last = 0;
    await runVerticalEncode({ inputAbs: FIXTURE, outputAbs: out, startMs: 500, endMs: 2500, frame: "crop", onProgress: (r) => (last = r) });
    const p = probe(out);
    expect([p.width, p.height]).toEqual([1080, 1920]);
    expect(p.audio).toBe(true);
    expect(p.durationSec).toBeGreaterThan(1.8);
    expect(p.durationSec).toBeLessThan(2.3);
    expect(last).toBeGreaterThan(0);
  });

  it("종이색 여백: 1080×1920, 위쪽 여백 색이 #F5F5F5", async () => {
    const out = tmpOut("pad.mp4");
    await runVerticalEncode({ inputAbs: FIXTURE, outputAbs: out, startMs: 0, endMs: 2000, frame: "pad" });
    const p = probe(out);
    expect([p.width, p.height]).toEqual([1080, 1920]);
    const [r, g, b] = pixelAt(out, 540, 20);
    for (const c of [r!, g!, b!]) expect(Math.abs(c - 0xf5)).toBeLessThanOrEqual(4);
  });
});

describe("세로 숏폼 작업 (Higgsfield 키 없이)", () => {
  it("만들기 → 처리기 → 완료 1080×1920 MP4, provider local, 예상 비용 없음", async () => {
    const { project, media } = seedVideo();
    const v = createVisual(project.id, { kind: "shortform_vertical", prompt: "", mediaId: media.id, startMs: 500, endMs: 2500, frame: "pad", title: "사람을 구하는 일", channel: "하고잡" });
    expect(v.provider).toBe("local");
    expect(v.model).toBe("local/ffmpeg-vertical-pad");
    expect(v.costEstimateUsd).toBeNull();
    const job = latestJobFor({ type: "visual", targetId: v.id })!;
    expect(job.maxAttempts).toBe(2);

    const r = await processNext();
    expect(r.outcome).toBe("completed");
    const done = getVisual(v.id)!;
    expect(done.status).toBe("completed");
    expect(done.outputPath).toBe(`visuals/${project.id}/${v.id}.mp4`);
    expect(done.outputMime).toBe("video/mp4");
    expect([done.width, done.height]).toEqual([1080, 1920]);
    expect(done.durationMs).toBeGreaterThan(1800);
    expect(done.requestId).toBeNull();
    expect(probe(resolveDataPath(done.outputPath!))).toMatchObject({ width: 1080, height: 1920 });
    const p = (done.params ?? {}) as VisualParams;
    expect(p.vertical).toMatchObject({ mediaId: media.id, startMs: 500, endMs: 2500, frame: "pad", width: 1080, height: 1920 });
    expect(p.origin).toMatchObject({ kind: "manual", title: "사람을 구하는 일" });
    expect(toVisualDTO(done).outputUrl).toBe(`/api/visuals/${v.id}/file`);
  });

  it("구간 검증: 끝 ≤ 시작, 최대 길이 초과, 녹음 밖, 녹음 끝에 닿아 1초 미만", () => {
    const { project, media } = seedVideo({ durationMs: 3000 });
    const base = { kind: "shortform_vertical" as const, prompt: "", mediaId: media.id };
    expect(codeOf(() => createVisual(project.id, { ...base, startMs: 2000, endMs: 2000 }))).toBe("VISUAL_RANGE_INVALID");
    expect(codeOf(() => createVisual(project.id, { ...base, startMs: 0, endMs: (VERTICAL_MAX_SEC + 1) * 1000 }))).toBe("VISUAL_RANGE_TOO_LONG");
    expect(codeOf(() => createVisual(project.id, { ...base, startMs: 3500, endMs: 6000 }))).toBe("VISUAL_RANGE_INVALID");
    expect(codeOf(() => createVisual(project.id, { ...base, startMs: 2500, endMs: 5000 }))).toBe("VISUAL_RANGE_TOO_SHORT");
    expect(codeOf(() => createVisual(project.id, { ...base, startMs: 0 }))).toBe("VISUAL_RANGE_REQUIRED");
    expect(codeOf(() => createVisual(project.id, { kind: "shortform_vertical", prompt: "", startMs: 0, endMs: 2000 }))).toBe("VISUAL_MEDIA_REQUIRED");
  });

  it("음성 녹음은 세로 숏폼으로 바꿀 수 없다", () => {
    const { project, media } = seedVideo({ fixture: AUDIO_ONLY, name: "voice.wav" });
    expect(codeOf(() => createVisual(project.id, { kind: "shortform_vertical", prompt: "", mediaId: media.id, startMs: 0, endMs: 2000 }))).toBe("VISUAL_MEDIA_NOT_VIDEO");
  });

  it("영상 녹음이라고 저장됐지만 실제로 영상 트랙이 없으면 작업이 VERTICAL_NO_VIDEO 로 실패한다", async () => {
    const { project, media } = seedVideo({ fixture: AUDIO_ONLY });
    const v = createVisual(project.id, { kind: "shortform_vertical", prompt: "", mediaId: media.id, startMs: 0, endMs: 2000 });
    const r = await processNext();
    expect(r.outcome).toBe("failed");
    expect(r.code).toBe("VERTICAL_NO_VIDEO");
    expect(getVisual(v.id)!.status).toBe("failed");
  });
});
