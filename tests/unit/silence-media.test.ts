import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// 라우트의 apiRoute() 는 요청 범위에서만 동작하는 connection() 을 부른다 — 단위 테스트에서는 바로 통과시킨다
vi.mock("next/server", () => ({ connection: async () => undefined }));
import { POST as silenceRoute } from "@/app/api/media/[mediaId]/silence/route";
import { GET as cutInfoRoute, POST as cutRoute } from "@/app/api/media/[mediaId]/cut/route";
import { GET as previewRoute } from "@/app/api/exports/[exportId]/preview/route";
import { getSqlite } from "@/lib/db/client";
import { listExportRows } from "@/lib/exports/repo";
import { claimNextJob, enqueueJob, getJob } from "@/lib/jobs/queue";
import type { JobContext } from "@/lib/jobs/types";
import { runProcess, UPLOAD_DEMUXERS } from "@/lib/media/ffmpeg";
import { mediaProcessHandler } from "@/lib/media/process-job";
import { createMediaSlot, getMedia, updateMedia } from "@/lib/media/repo";
import { cutHandler } from "@/lib/media/silence/cut-job";
import { runCutEncode } from "@/lib/media/silence/ffmpeg-cut";
import { planCut } from "@/lib/media/silence/plan";
import { createProject } from "@/lib/projects/repo";
import { getConfig, resetConfigForTests } from "@/lib/server/config";
import { ensureDirFor, mediaDir, resolveDataPath, tmpDir } from "@/lib/server/storage";
import { writeTranscriptFromStt } from "@/lib/transcripts/repo";
import type { ExportDTO, JobDTO } from "@/lib/types";

/**
 * 무음 빼기 — 소리 4초 + 무음 2초를 4번 반복한 음성·영상(24초)을 ffmpeg 로 만들어
 * 분석 → 컷 목록·자막 → 무음 뺀 음성(M4A)·영상(MP4)까지 실제로 돌린다.
 *   기대: 무음 4곳, 여백 0.2초·최소 0.8초 → 뺀 길이 1.6×3 + 1.8(끝) = 6.6초, 남긴 길이 17.4초
 */

const ROUTE_BASE = "http://127.0.0.1";
const params = (mediaId: string) => ({ params: Promise.resolve({ mediaId }) });
const AUDIO_EXPR = "aevalsrc='if(lt(mod(t,6),4),0.4*sin(2*PI*440*t),0)|if(lt(mod(t,6),4),0.4*sin(2*PI*660*t),0)':s=48000:d=24";
const KEPT_MS = 17_400;
const ENV_KEYS = ["CUT_VIDEO_MAX_SECONDS", "CUT_VIDEO_SPEED", "CUT_VIDEO_SOURCE_MAX_MB", "CUT_AUDIO_SOURCE_MAX_MB", "VERCEL"] as const;

let fixtures: { audio: string; video: string; ntsc: string };

async function ffmpeg(args: string[]): Promise<void> {
  const r = await runProcess("ffmpeg", ["-hide_banner", "-nostdin", "-y", ...args]);
  if (r.code !== 0) throw new Error(r.stderr.slice(-600));
}

async function streamDurations(file: string): Promise<{ audio: number; video: number | null; channels: number | null; fps: string | null }> {
  const r = await runProcess("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type,duration,channels,avg_frame_rate", "-of", "json", file]);
  const data = JSON.parse(r.stdout.toString("utf8")) as { streams: Array<{ codec_type: string; duration?: string; channels?: number; avg_frame_rate?: string }> };
  const a = data.streams.find((s) => s.codec_type === "audio");
  const v = data.streams.find((s) => s.codec_type === "video");
  return { audio: Number(a?.duration), video: v ? Number(v.duration) : null, channels: a?.channels ?? null, fps: v?.avg_frame_rate ?? null };
}

beforeAll(async () => {
  resetConfigForTests();
  const dir = path.join(tmpDir(), "silence-fixtures");
  fs.mkdirSync(dir, { recursive: true });
  fixtures = { audio: path.join(dir, "pattern.m4a"), video: path.join(dir, "pattern.mp4"), ntsc: path.join(dir, "pattern-ntsc.mp4") };
  await ffmpeg(["-f", "lavfi", "-i", AUDIO_EXPR, "-c:a", "aac", "-b:a", "128k", fixtures.audio]);
  for (const [out, rate] of [
    [fixtures.video, "25"],
    [fixtures.ntsc, "30000/1001"],
  ] as const) {
    await ffmpeg([
      "-f",
      "lavfi",
      "-i",
      `testsrc2=size=320x180:rate=${rate}:duration=24`,
      "-f",
      "lavfi",
      "-i",
      AUDIO_EXPR,
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-shortest",
      out,
    ]);
  }
}, 120_000);

beforeEach(() => {
  getSqlite().prepare(`UPDATE jobs SET status = 'canceled' WHERE status IN ('queued', 'processing')`).run();
});

afterEach(() => {
  for (const k of ENV_KEYS) delete process.env[k];
  resetConfigForTests();
});

function ctxFor(type: "media_process" | "media_cut", opts: { signal?: AbortSignal; onProgress?: (v: number, stage?: string | null) => void } = {}): JobContext {
  const job = claimNextJob(type, Date.now() + 60_000);
  if (!job) throw new Error(`${type} job not claimed`);
  return { job, signal: opts.signal ?? new AbortController().signal, progress: opts.onProgress ?? (() => undefined), setExternalId: () => undefined };
}

/** 실제 파일을 올린 것처럼: 원본 저장 → 녹음 준비 작업(분석·받아쓰기용 음성·파형) 실행 */
async function uploadFixture(file: string, name: string) {
  const project = createProject({ title: "무음 시험" });
  const slot = createMediaSlot({ projectId: project.id, originalName: name, sizeBytes: fs.statSync(file).size });
  const rel = `${mediaDir(project.id, slot.id)}/original${path.extname(name)}`;
  fs.copyFileSync(file, await ensureDirFor(rel));
  updateMedia(slot.id, { storagePath: rel, status: "processing", uploadedBytes: slot.sizeBytes });
  enqueueJob({ type: "media_process", projectId: project.id, mediaId: slot.id, payload: {} });
  await mediaProcessHandler.run(ctxFor("media_process"));
  return { project, media: getMedia(slot.id)! };
}

type MediaRoute = (req: Request, ctx: { params: Promise<{ mediaId: string }> }) => Promise<Response>;

async function post<T>(route: MediaRoute, mediaId: string, body: unknown): Promise<{ status: number; json: T & { error?: { code: string; message: string } } }> {
  const res = await route(new Request(`${ROUTE_BASE}/api/media/${mediaId}/x`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), params(mediaId));
  return { status: res.status, json: (await res.json()) as T & { error?: { code: string; message: string } } };
}

type CutRes = { exports: ExportDTO[]; job: JobDTO | null; plan: { keptMs: number; removedMs: number; cutCount: number; durationMs: number } };
const SETTINGS = { noiseDb: -35, minSilenceMs: 800, paddingMs: 200 };

describe("무음 빼기 (실제 ffmpeg)", () => {
  it("분석: 무음 4곳을 찾고, 같은 민감도는 저장한 결과를 다시 쓴다. 녹음 준비 전이면 400", async () => {
    const { media } = await uploadFixture(fixtures.audio, "pattern.m4a");
    const first = await post<{ silences: Array<{ startMs: number; endMs: number }>; cached: boolean; durationMs: number }>(silenceRoute, media.id, { noiseDb: -35 });
    expect(first.status, JSON.stringify(first.json)).toBe(200);
    expect(first.json.cached).toBe(false);
    expect(first.json.silences).toHaveLength(4);
    for (const [i, s] of first.json.silences.entries()) {
      expect(Math.abs(s.startMs - (4_000 + i * 6_000))).toBeLessThan(120);
      expect(Math.abs(s.endMs - Math.min(24_000, 6_000 + i * 6_000))).toBeLessThan(120);
    }
    const again = await post<{ cached: boolean; silences: unknown[] }>(silenceRoute, media.id, { noiseDb: -35 });
    expect(again.json.cached).toBe(true);
    expect(again.json.silences).toEqual(first.json.silences);
    // 다른 민감도는 따로 분석하고, 앞의 결과는 남는다
    expect((await post<{ cached: boolean }>(silenceRoute, media.id, { noiseDb: -40 })).json.cached).toBe(false);
    expect(Object.keys(getMedia(media.id)!.silenceCache ?? {}).sort()).toEqual(["-35", "-40"]);
    // 잘못된 민감도·준비 전 녹음
    expect((await post(silenceRoute, media.id, { noiseDb: -20 })).status).toBe(400);
    const pending = createMediaSlot({ projectId: media.projectId, originalName: "a.m4a", sizeBytes: 10 });
    const notReady = await post(silenceRoute, pending.id, { noiseDb: -35 });
    expect(notReady.status).toBe(400);
    expect(notReady.json.error?.code).toBe("MEDIA_NOT_READY");
  });

  it("음성: 컷 목록·자막은 바로, 무음 뺀 음성(M4A)은 작업으로 — 길이 = 남긴 길이 ±1프레임, 채널 그대로", async () => {
    const { project, media } = await uploadFixture(fixtures.audio, "pattern.m4a");
    writeTranscriptFromStt({
      projectId: project.id,
      mediaId: media.id,
      source: "stt",
      provider: "test",
      model: "m",
      language: "ko",
      isDemo: true,
      durationMs: media.durationMs,
      segments: [
        { startMs: 0, endMs: 4_000, speaker: "김대표", text: "첫 문장이에요." },
        { startMs: 6_000, endMs: 10_000, speaker: "김대표", text: "둘째 문장이에요." },
        { startMs: 12_500, endMs: 16_000, speaker: null, text: "셋째 문장이에요." },
        { startMs: 22_400, endMs: 23_900, speaker: null, text: "무음 안의 문장" },
      ],
    });
    const res = await post<CutRes>(cutRoute, media.id, { ...SETTINGS, outputs: ["xml", "edl", "srt", "vtt", "audio"] });
    expect(res.status, JSON.stringify(res.json)).toBe(201);
    expect(res.json.plan.cutCount).toBe(4);
    expect(Math.abs(res.json.plan.keptMs - KEPT_MS)).toBeLessThan(250);
    expect(res.json.exports.map((e) => e.format)).toEqual(["xml", "edl", "srt", "vtt"]);
    for (const e of res.json.exports) {
      expect(e.scope).toBe("cut");
      expect(e.fileName.startsWith("무음 시험_무음뺌_pattern")).toBe(true);
      expect(e.options).toMatchObject({ noiseDb: -35, minSilenceMs: 800, paddingMs: 200, cutCount: 4 });
    }
    // 데모 전사문으로 만든 자막은 파일 이름·내용·기록에 '데모'
    const srt = res.json.exports.find((e) => e.format === "srt")!;
    expect(srt.fileName).toBe("무음 시험_무음뺌_pattern_데모.srt");
    expect(srt.options.demo).toBe(true);
    const srtText = ((await (await previewRoute(new Request(`${ROUTE_BASE}/api/exports/${srt.id}/preview`), { params: Promise.resolve({ exportId: srt.id }) })).json()) as { content: string }).content;
    const cueTimes = [...srtText.matchAll(/(\d\d):(\d\d):(\d\d),(\d{3}) --> (\d\d):(\d\d):(\d\d),(\d{3})/g)].map((m) => [Number(m[3]) * 1000 + Number(m[4]), Number(m[7]) * 1000 + Number(m[8])]);
    // 무음 안(22.4~23.9초, 뺀 구간)의 문장은 빠지고, 나머지는 무음 뺀 시간으로 옮겨진다
    expect(cueTimes).toHaveLength(3);
    expect(srtText).toContain("[데모] 김대표: 둘째 문장이에요.");
    const plan = planCut(media.durationMs!, ((await post<{ silences: Array<{ startMs: number; endMs: number }> }>(silenceRoute, media.id, { noiseDb: -35 })).json.silences), SETTINGS);
    expect(cueTimes[1]![0]).toBe(6_000 - plan.removed[0]!.endMs + plan.removed[0]!.startMs);
    // 오디오만: XML 에 영상 clipitem 없음, EDL 은 AA
    const xmlText = fs.readFileSync(resolveDataPath(listExportRows(project.id).find((r) => r.format === "xml")!.storagePath), "utf8");
    expect(xmlText).not.toContain("clipitem-v1");
    expect((xmlText.match(/<clipitem id="clipitem-a1-/g) ?? []).length).toBe(4);
    const edlText = fs.readFileSync(resolveDataPath(listExportRows(project.id).find((r) => r.format === "edl")!.storagePath), "utf8");
    expect(edlText).toMatch(/^001 {2}AX {7}AA {4}C/m);
    if (process.env.SILENCE_OTIO_DUMP) {
      fs.mkdirSync(process.env.SILENCE_OTIO_DUMP, { recursive: true });
      fs.writeFileSync(path.join(process.env.SILENCE_OTIO_DUMP, "audio.xml"), xmlText);
      fs.writeFileSync(path.join(process.env.SILENCE_OTIO_DUMP, "audio.edl"), edlText);
    }

    // 작업: 무음 뺀 음성
    expect(res.json.job?.type).toBe("media_cut");
    const stages: string[] = [];
    const result = await cutHandler.run(ctxFor("media_cut", { onProgress: (_v, s) => void (s && stages.push(s)) }));
    expect(stages.some((s) => s.startsWith("무음 뺀 음성을 만드는 중이에요"))).toBe(true);
    const m4a = listExportRows(project.id).find((r) => r.format === "m4a")!;
    expect((result as { exportIds: string[] }).exportIds).toEqual([m4a.id]);
    expect(m4a.fileName).toBe("무음 시험_무음뺌_pattern.m4a");
    expect(m4a.mimeType).toBe("audio/mp4");
    expect(m4a.options).toMatchObject({ jobId: res.json.job!.id, cutCount: 4 });
    const d = await streamDurations(resolveDataPath(m4a.storagePath));
    expect(d.channels).toBe(2);
    expect(Math.abs(d.audio * 1000 - res.json.plan.keptMs)).toBeLessThanOrEqual(40);
    // 같은 작업이 다시 돌아도(서버 재시작) 같은 파일을 두 번 만들지 않는다
    getSqlite().prepare(`UPDATE jobs SET status = 'queued', run_after = 0 WHERE id = ?`).run(res.json.job!.id);
    await cutHandler.run(ctxFor("media_cut"));
    expect(listExportRows(project.id).filter((r) => r.format === "m4a")).toHaveLength(1);
  });

  it("영상: 프레임레이트를 저장하고, 무음 뺀 영상(MP4) 길이 = 남긴 길이 ±1프레임, 소리·화면 길이 차 < 50ms", async () => {
    const { project, media } = await uploadFixture(fixtures.video, "pattern.mp4");
    expect(media.kind).toBe("video");
    expect(media.frameRate).toBe(25);
    const res = await post<CutRes>(cutRoute, media.id, { ...SETTINGS, outputs: ["xml", "edl", "video"] });
    expect(res.status, JSON.stringify(res.json)).toBe(201);
    const xml = fs.readFileSync(resolveDataPath(listExportRows(project.id).find((r) => r.format === "xml")!.storagePath), "utf8");
    expect(xml).toMatch(/<timebase>25<\/timebase>\s*<ntsc>FALSE<\/ntsc>/);
    expect((xml.match(/<clipitem id="clipitem-v1-/g) ?? []).length).toBe(4);
    expect(res.json.exports.find((e) => e.format === "xml")!.options).toMatchObject({ frameRate: "25fps", assumedFrameRate: false });
    if (process.env.SILENCE_OTIO_DUMP) {
      fs.writeFileSync(path.join(process.env.SILENCE_OTIO_DUMP, "video.xml"), xml);
      fs.writeFileSync(path.join(process.env.SILENCE_OTIO_DUMP, "video.edl"), fs.readFileSync(resolveDataPath(listExportRows(project.id).find((r) => r.format === "edl")!.storagePath), "utf8"));
    }

    const stages: string[] = [];
    await cutHandler.run(ctxFor("media_cut", { onProgress: (_v, s) => void (s && stages.push(s)) }));
    expect(stages.some((s) => s.startsWith("무음 뺀 영상을 만드는 중이에요"))).toBe(true);
    const mp4 = listExportRows(project.id).find((r) => r.format === "mp4")!;
    expect(mp4.fileName).toBe("무음 시험_무음뺌_pattern.mp4");
    const d = await streamDurations(resolveDataPath(mp4.storagePath));
    const frame = 1 / 25;
    expect(Math.abs(d.video! - res.json.plan.keptMs / 1000)).toBeLessThanOrEqual(frame + 1e-3);
    expect(Math.abs(d.video! - d.audio)).toBeLessThan(0.05);
    expect(d.fps).toBe("25/1");
  });

  it("NTSC(29.97) 영상: XML ntsc TRUE, 영상 길이 ±1프레임", async () => {
    const { project, media } = await uploadFixture(fixtures.ntsc, "ntsc.mp4");
    expect(media.frameRate).toBeCloseTo(29.97, 2);
    const res = await post<CutRes>(cutRoute, media.id, { ...SETTINGS, outputs: ["xml", "video"] });
    expect(res.status, JSON.stringify(res.json)).toBe(201);
    const xml = fs.readFileSync(resolveDataPath(listExportRows(project.id).find((r) => r.format === "xml")!.storagePath), "utf8");
    expect(xml).toMatch(/<timebase>30<\/timebase>\s*<ntsc>TRUE<\/ntsc>/);
    await cutHandler.run(ctxFor("media_cut"));
    const d = await streamDurations(resolveDataPath(listExportRows(project.id).find((r) => r.format === "mp4")!.storagePath));
    expect(Math.abs(d.video! - res.json.plan.keptMs / 1000)).toBeLessThanOrEqual(1001 / 30000 + 1e-3);
    expect(Math.abs(d.video! - d.audio)).toBeLessThan(0.05);
  });

  it("예전에 올린 녹음(프레임레이트 없음)은 원본을 다시 분석해 채우고, 원본이 없으면 30fps 가정 + 파일 안 안내", async () => {
    const { project, media } = await uploadFixture(fixtures.video, "old.mp4");
    getSqlite().prepare(`UPDATE media_files SET frame_rate = NULL WHERE id = ?`).run(media.id);
    const res = await post<CutRes>(cutRoute, media.id, { ...SETTINGS, outputs: ["xml"] });
    expect(res.status).toBe(201);
    expect(getMedia(media.id)!.frameRate).toBe(25);
    // 원본 없음
    getSqlite().prepare(`UPDATE media_files SET frame_rate = NULL, storage_path = NULL WHERE id = ?`).run(media.id);
    const res2 = await post<CutRes>(cutRoute, media.id, { ...SETTINGS, outputs: ["xml", "edl"] });
    expect(res2.status).toBe(201);
    expect(res2.json.exports[0]!.options).toMatchObject({ assumedFrameRate: true, frameRate: "30fps" });
    const rows = listExportRows(project.id).filter((r) => r.id === res2.json.exports[0]!.id || r.id === res2.json.exports[1]!.id);
    for (const r of rows) expect(fs.readFileSync(resolveDataPath(r.storagePath), "utf8")).toContain("30fps 로 가정했어요");
  });

  it("막힌 사유: 시간 한도(예상 초과)·영상 아님·전사문 없음·뺄 무음 없음, 진행 중이면 409", async () => {
    const { media } = await uploadFixture(fixtures.video, "limit.mp4");
    process.env.CUT_VIDEO_MAX_SECONDS = "5";
    const blocked = await post<CutRes>(cutRoute, media.id, { ...SETTINGS, outputs: ["xml", "video"] });
    expect(blocked.status).toBe(400);
    expect(blocked.json.error?.code).toBe("CUT_TIME_LIMIT");
    expect(blocked.json.error?.message).toContain("XML 컷 목록으로 편집 프로그램에서 열어 주세요");
    const info = (await (await cutInfoRoute(new Request(`${ROUTE_BASE}/api/media/${media.id}/cut`), params(media.id))).json()) as { limits: { videoMaxSeconds: number | null } };
    expect(info.limits.videoMaxSeconds).toBe(5);
    delete process.env.CUT_VIDEO_MAX_SECONDS;

    const noSub = await post<CutRes>(cutRoute, media.id, { ...SETTINGS, outputs: ["srt"] });
    expect(noSub.json.error?.code).toBe("NO_TRANSCRIPT");
    const nothing = await post<CutRes>(cutRoute, media.id, { noiseDb: -35, minSilenceMs: 5_000, paddingMs: 200, outputs: ["xml"] });
    expect(nothing.json.error?.code).toBe("NOTHING_TO_CUT");
    const audio = await uploadFixture(fixtures.audio, "voice.m4a");
    expect((await post<CutRes>(cutRoute, audio.media.id, { ...SETTINGS, outputs: ["video"] })).json.error?.code).toBe("NOT_VIDEO");

    const first = await post<CutRes>(cutRoute, media.id, { ...SETTINGS, outputs: ["audio"] });
    expect(first.status).toBe(201);
    const busy = await post<CutRes>(cutRoute, media.id, { ...SETTINGS, outputs: ["video"] });
    expect(busy.status).toBe(409);
    expect(busy.json.error?.code).toBe("CUT_IN_PROGRESS");
    // 컷 목록은 작업이 도는 중에도 만들 수 있다
    expect((await post<CutRes>(cutRoute, media.id, { ...SETTINGS, outputs: ["xml"] })).status).toBe(201);
  });

  it("취소 신호로 ffmpeg 를 바로 멈추고 결과물·임시 파일을 남기지 않는다", async () => {
    const { project, media } = await uploadFixture(fixtures.video, "cancel.mp4");
    const res = await post<CutRes>(cutRoute, media.id, { ...SETTINGS, outputs: ["video"] });
    expect(res.status).toBe(201);
    const ac = new AbortController();
    const started = Date.now();
    const run = cutHandler.run(
      ctxFor("media_cut", {
        signal: ac.signal,
        onProgress: (_v, stage) => {
          if (stage?.startsWith("무음 뺀 영상을 만드는 중이에요")) ac.abort();
        },
      }),
    );
    await expect(run).rejects.toMatchObject({ name: "AbortError" });
    expect(Date.now() - started).toBeLessThan(15_000);
    expect(listExportRows(project.id).filter((r) => r.format === "mp4")).toHaveLength(0);
    const dir = path.dirname(resolveDataPath(`exports/${project.id}/x.mp4`));
    const leftovers = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".part")) : [];
    expect(leftovers).toEqual([]);
    expect(getJob(res.json.job!.id)?.status).toBe("processing");
  });

  it("만드는 중 예상 완료가 예산을 넘으면 멈추고 사유와 함께 실패한다 (재시도 없음)", async () => {
    const out = path.join(tmpDir(), "limit-out.mp4");
    const err = await runCutEncode({
      inputAbs: fixtures.video,
      inputIsTranscriptionAudio: false,
      uploadDemuxers: UPLOAD_DEMUXERS,
      outputAbs: out,
      kind: "video",
      audioRanges: [{ start: 0, end: 20 }],
      videoRanges: [{ start: 0, end: 20 }],
      expectedSec: 20,
      audioBitrate: "160k",
      // 이미 예산을 다 쓴 작업
      deadline: { startedAt: Date.now() - 1_000_000, budgetSec: 200 },
      workDir: tmpDir(),
    }).then(
      () => null,
      (e: unknown) => e as { code?: string; message?: string; retryable?: boolean },
    );
    expect(err?.code).toBe("CUT_TIME_LIMIT");
    expect(err?.retryable).toBe(false);
    expect(err?.message).toContain("XML 컷 목록");
    expect(fs.existsSync(out) || fs.existsSync(`${out}.part`)).toBe(false);
    expect(getConfig().ffmpegPath).toBeTruthy();
  });
});
