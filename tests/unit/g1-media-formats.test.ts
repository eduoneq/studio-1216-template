import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { extractAudio, isAllowedFormat, probeMedia, SAFE_DEMUXERS, UPLOAD_DEMUXERS } from "@/lib/media/ffmpeg";
import { AUDIO_EXTS, guessKind, isMediaExt, mediaMimeForExt, validateUpload, VIDEO_EXTS } from "@/lib/media/formats";
import { resetConfigForTests } from "@/lib/server/config";

const run = promisify(execFile);

/**
 * SEC-1 의 디먹서 허용 목록이 정상 파일을 막지 않는지 — 업로드 허용 확장자마다 실제 파일을 만들어
 * 분석(ffprobe)과 전사용 오디오 추출(ffmpeg)을 돌린다. 생성 결과 이미지(visual-job.ts)와 추출 MP3(transcribe-job.ts)도 확인.
 */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "studio1216-formats-"));
const AUDIO = ["-f", "lavfi", "-i", "sine=frequency=440:duration=2:sample_rate=16000"];
const VIDEO = ["-f", "lavfi", "-i", "testsrc=size=160x120:rate=25:duration=2"];

/** 확장자별 생성 인자 (FFmpeg 기본 인코더만 사용) */
const RECIPES: Record<string, string[] | "amr"> = {
  mp3: [...AUDIO, "-c:a", "libmp3lame"],
  m4a: [...AUDIO, "-c:a", "aac"],
  aac: [...AUDIO, "-c:a", "aac", "-f", "adts"],
  wav: [...AUDIO, "-c:a", "pcm_s16le"],
  flac: [...AUDIO, "-c:a", "flac"],
  ogg: [...AUDIO, "-c:a", "libvorbis"],
  oga: [...AUDIO, "-c:a", "libvorbis", "-f", "ogg"],
  opus: [...AUDIO, "-c:a", "libopus", "-ar", "48000"],
  weba: [...AUDIO, "-c:a", "libopus", "-ar", "48000", "-f", "webm"],
  wma: [...AUDIO, "-c:a", "wmav2", "-f", "asf"],
  // AMR-NB 인코더는 기본 빌드에 없다 — 헤더와 12.2kbps 프레임을 직접 쓴다
  amr: "amr",
  aiff: [...AUDIO, "-c:a", "pcm_s16be"],
  aif: [...AUDIO, "-c:a", "pcm_s16be", "-f", "aiff"],
  mp4: [...VIDEO, ...AUDIO, "-c:v", "libx264", "-c:a", "aac"],
  m4v: [...VIDEO, ...AUDIO, "-c:v", "libx264", "-c:a", "aac", "-f", "mp4"],
  mov: [...VIDEO, ...AUDIO, "-c:v", "libx264", "-c:a", "aac"],
  mkv: [...VIDEO, ...AUDIO, "-c:v", "libx264", "-c:a", "aac"],
  webm: [...VIDEO, ...AUDIO, "-c:v", "libvpx", "-c:a", "libvorbis"],
  avi: [...VIDEO, ...AUDIO, "-c:v", "mpeg4", "-c:a", "libmp3lame"],
  wmv: [...VIDEO, ...AUDIO, "-c:v", "wmv2", "-c:a", "wmav2", "-f", "asf"],
  mpeg: [...VIDEO, ...AUDIO, "-c:v", "mpeg2video", "-c:a", "mp2", "-f", "mpeg"],
  mpg: [...VIDEO, ...AUDIO, "-c:v", "mpeg1video", "-c:a", "mp2", "-f", "mpeg"],
  "3gp": [...VIDEO, "-f", "lavfi", "-i", "sine=frequency=440:duration=2:sample_rate=8000", "-c:v", "h263", "-s", "176x144", "-c:a", "aac", "-ac", "1"],
  ts: [...VIDEO, ...AUDIO, "-c:v", "libx264", "-c:a", "aac", "-f", "mpegts"],
  mts: [...VIDEO, ...AUDIO, "-c:v", "libx264", "-c:a", "ac3", "-f", "mpegts"],
};

async function makeSample(ext: string): Promise<string> {
  const out = path.join(dir, `sample.${ext}`);
  const recipe = RECIPES[ext];
  if (!recipe) throw new Error(`no recipe for .${ext}`);
  if (recipe === "amr") {
    const frame = Buffer.concat([Buffer.from([0x3c]), Buffer.alloc(31)]);
    fs.writeFileSync(out, Buffer.concat([Buffer.from("#!AMR\n"), ...Array.from({ length: 100 }, () => frame)]));
  } else {
    await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...recipe, out]);
  }
  return out;
}

beforeAll(() => resetConfigForTests());
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("SEC-1 허용 목록 — 지원하는 업로드 형식은 그대로 처리된다", () => {
  it("모든 업로드 확장자에 생성 방법이 있다", () => {
    expect(Object.keys(RECIPES).sort()).toEqual([...AUDIO_EXTS, ...VIDEO_EXTS].sort());
  });

  for (const ext of [...AUDIO_EXTS, ...VIDEO_EXTS]) {
    it(`.${ext}: 업로드 허용 디먹서로 분석·오디오 추출`, async () => {
      const file = await makeSample(ext);
      const probe = await probeMedia(file, undefined, { formats: UPLOAD_DEMUXERS });
      expect(isAllowedFormat(probe.formatName, UPLOAD_DEMUXERS)).toBe(true);
      expect(probe.audio, `.${ext} 오디오 트랙`).not.toBeNull();
      expect(probe.durationMs ?? 0).toBeGreaterThan(1500);
      if ((VIDEO_EXTS as readonly string[]).includes(ext)) expect(probe.video).not.toBeNull();
      const out = path.join(dir, `audio-${ext}.mp3`);
      await extractAudio(file, out, { durationMs: probe.durationMs });
      expect(fs.statSync(out).size).toBeGreaterThan(1000);
      // 추출한 MP3 는 transcribe-job.ts 가 기본 허용 목록으로 다시 분석한다
      expect((await probeMedia(out)).formatName).toBe("mp3");
    }, 60_000);
  }

  it("생성 결과 이미지(visual-job.ts — 기본 허용 목록)는 크기를 읽고, 업로드 허용 목록에서는 거절된다", async () => {
    for (const ext of ["webp", "png", "jpg", "gif"]) {
      const file = path.join(dir, `image.${ext}`);
      await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=64x48:duration=1", "-frames:v", "1", file]);
      const probe = await probeMedia(file);
      expect([probe.video?.width, probe.video?.height], ext).toEqual([64, 48]);
      expect(isAllowedFormat(probe.formatName, SAFE_DEMUXERS)).toBe(true);
      await expect(probeMedia(file, undefined, { formats: UPLOAD_DEMUXERS })).rejects.toMatchObject({ code: "UNSUPPORTED_FORMAT" });
    }
    // Higgsfield 목이 돌려주는 결과물(webp 커버 이미지·mp4 영상 픽스처)
    const cover = await probeMedia(path.resolve("public/brand/covers/quotes-md.webp"));
    expect([cover.video?.width, cover.video?.height]).toEqual([720, 403]);
    const motion = await probeMedia(path.resolve("tests/fixtures/motion-loop.mp4"));
    expect(motion.video?.width).toBeGreaterThan(0);
  });
});

describe("브라우저 녹음기(MediaRecorder) WebM — 머리에 길이가 없어도 길이를 잰다", () => {
  it("바로 녹음(Chrome 이 녹음한 Opus WebM) 은 패킷을 끝까지 읽어 길이를 구하고 오디오를 꺼낸다", async () => {
    const file = path.resolve("tests/fixtures/live-recorder.weba");
    // ffprobe 만으로는 길이가 없다(N/A) — 예전에는 '0.5초 미만'으로 실패했다
    const { stdout } = await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]);
    expect(stdout.trim()).toBe("N/A");
    const probe = await probeMedia(file, undefined, { formats: UPLOAD_DEMUXERS });
    expect(probe.audio?.codec).toBe("opus");
    expect(probe.durationMs).toBeGreaterThan(6_000);
    expect(probe.durationMs).toBeLessThan(7_500);
    const out = path.join(dir, "live.mp3");
    await extractAudio(file, out, { durationMs: probe.durationMs });
    expect((await probeMedia(out)).durationMs).toBeGreaterThan(6_000);
  });

  it("화상 답변처럼 영상+소리 WebM 이 길이 없이 와도 길이를 구한다(스트림 복사로 끝까지 읽기)", async () => {
    const file = path.join(dir, "no-duration.webm");
    // 파이프로 쓰면(되감을 수 없는 출력) 녹음기처럼 길이·색인 없이 만들어진다
    const { stdout } = await run(
      "sh",
      ["-c", `ffmpeg -hide_banner -loglevel error -f lavfi -i testsrc=size=160x120:rate=25:duration=3 -f lavfi -i sine=frequency=440:duration=3:sample_rate=48000 -c:v libvpx -c:a libopus -f webm pipe:1 > "${file}" && ffprobe -v error -show_entries format=duration -of csv=p=0 "${file}"`],
    );
    expect(stdout.trim()).toBe("N/A");
    const probe = await probeMedia(file, undefined, { formats: UPLOAD_DEMUXERS });
    expect(probe.video).not.toBeNull();
    expect(probe.durationMs).toBeGreaterThan(2_500);
    expect(probe.durationMs).toBeLessThan(3_500);
  });
});

describe("SEC-1 업로드 검증 — MIME 은 형식을 정하지 못한다", () => {
  const max = 100 * 1024 * 1024;

  it("알 수 없는 확장자는 audio/* · video/* MIME 이어도 거절한다", () => {
    expect(validateUpload({ name: "x.m3u8", size: 1, type: "audio/mpeg" }, max)?.code).toBe("UNSUPPORTED_TYPE");
    expect(validateUpload({ name: "manifest.mpd", size: 10, type: "video/mp4" }, max)?.code).toBe("UNSUPPORTED_TYPE");
    expect(validateUpload({ name: "list.ffconcat", size: 10, type: "audio/wav" }, max)?.code).toBe("UNSUPPORTED_TYPE");
    expect(validateUpload({ name: "noext", size: 10, type: "audio/mpeg" }, max)?.code).toBe("UNSUPPORTED_TYPE");
    expect(guessKind("pwn.m3u8")).toBe("unknown");
    // 허용 확장자는 MIME 과 무관하게 확장자로 판단
    expect(validateUpload({ name: "x.mp4", size: 10, type: "text/html" }, max)).toBeNull();
    expect(guessKind("x.MP4")).toBe("video");
  });

  it("응답 Content-Type 은 확장자 표에서만 정한다", () => {
    expect(mediaMimeForExt("mp4")).toBe("video/mp4");
    expect(mediaMimeForExt("MOV")).toBe("video/quicktime");
    expect(mediaMimeForExt("mkv")).toBe("video/x-matroska");
    expect(mediaMimeForExt("mp3")).toBe("audio/mpeg");
    expect(mediaMimeForExt("m4a")).toBe("audio/mp4");
    expect(mediaMimeForExt("opus")).toBe("audio/ogg");
    expect(mediaMimeForExt("html")).toBe("application/octet-stream");
    expect(mediaMimeForExt("")).toBe("application/octet-stream");
    expect(mediaMimeForExt("toString")).toBe("application/octet-stream");
    for (const ext of [...AUDIO_EXTS, ...VIDEO_EXTS]) {
      expect(isMediaExt(ext)).toBe(true);
      expect(mediaMimeForExt(ext)).toMatch(/^(audio|video)\//);
    }
  });
});
