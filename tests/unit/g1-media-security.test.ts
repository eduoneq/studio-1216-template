import { execFileSync } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { extractAudio, probeMedia } from "@/lib/media/ffmpeg";
import { mediaProcessHandler } from "@/lib/media/process-job";
import { createMediaSlot, getMedia, updateMedia } from "@/lib/media/repo";
import { createProject } from "@/lib/projects/repo";
import type { JobContext } from "@/lib/jobs/types";
import { claimNextJob, enqueueJob, getJob } from "@/lib/jobs/queue";
import { getSqlite } from "@/lib/db/client";
import { getConfig, resetConfigForTests } from "@/lib/server/config";
import { AppError, describeError } from "@/lib/server/errors";
import { redactServerPaths } from "@/lib/server/redact";
import { ensureDirFor, mediaDir, resolveDataPath } from "@/lib/server/storage";

/**
 * SEC-1 — 업로드 원본에 FFmpeg 를 돌릴 때 다른 파일·URL 을 여는 디먹서(HLS·DASH·concat …)를 막는다.
 * 조작한 재생 목록·매니페스트가 가리키는 "다른 파일"은 FIFO 로 만들어, FFmpeg 가 열려고 하면(읽기) 바로 알 수 있게 한다.
 * HTTP 를 가리키는 DASH 매니페스트는 로컬 HTTP 서버로 요청이 오는지 본다(SSRF).
 */

const outside = fs.mkdtempSync(path.join(os.tmpdir(), "studio1216-outside-"));
let server: http.Server;
let port = 0;
const hits: string[] = [];

beforeAll(async () => {
  resetConfigForTests();
  server = http.createServer((req, res) => {
    hits.push(req.url ?? "");
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  port = (server.address() as AddressInfo).port;
});

beforeEach(() => {
  // 테스트마다 대기열을 비운다 (claimNextJob 은 가장 오래된 작업을 집는다)
  getSqlite().prepare(`UPDATE jobs SET status = 'canceled' WHERE status IN ('queued', 'processing')`).run();
});

afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  fs.rmSync(outside, { recursive: true, force: true });
});

/** FIFO 를 만들고, 누군가 읽으려고 열면 표시한다 (쓰기 쪽을 바로 닫아 읽는 쪽은 EOF 를 받는다 — 멈추지 않는다) */
function fifoTrap(p: string) {
  execFileSync("mkfifo", [p]);
  let opened = false;
  const timer = setInterval(() => {
    try {
      const fd = fs.openSync(p, fs.constants.O_WRONLY | fs.constants.O_NONBLOCK);
      opened = true;
      fs.closeSync(fd);
    } catch {
      /* ENXIO — 읽는 쪽 없음 */
    }
  }, 5);
  return {
    get opened() {
      return opened;
    },
    stop() {
      clearInterval(timer);
    },
  };
}

function ctxFor(jobId: string): JobContext {
  const job = claimNextJob("media_process", Date.now() + 60_000);
  if (!job || job.id !== jobId) throw new Error("media_process job not claimed");
  return { job, signal: new AbortController().signal, progress: () => undefined, setExternalId: () => undefined };
}

/** 업로드가 끝난 상태(원본 저장됨)의 파일 레코드를 만든다 */
async function storedUpload(fileName: string, body: string): Promise<{ mediaId: string; abs: string; dir: string; jobId: string }> {
  const project = createProject({ title: "보안 검증" });
  const slot = createMediaSlot({ projectId: project.id, originalName: fileName, sizeBytes: Buffer.byteLength(body), mimeType: "audio/mpeg" });
  const dir = mediaDir(project.id, slot.id);
  const ext = path.extname(fileName).slice(1);
  const rel = `${dir}/original.${ext}`;
  const abs = await ensureDirFor(rel);
  await fsp.writeFile(abs, body);
  updateMedia(slot.id, { status: "processing", storagePath: rel, uploadedBytes: Buffer.byteLength(body) });
  const job = enqueueJob({ type: "media_process", projectId: project.id, mediaId: slot.id, maxAttempts: 1, payload: {} });
  return { mediaId: slot.id, abs, dir, jobId: job.id };
}

async function expectRejected(promise: Promise<unknown>): Promise<AppError> {
  const err = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err, "FFmpeg 가 조작된 재생 목록을 열었습니다").toBeInstanceOf(AppError);
  return err as AppError;
}

const hlsPlaylist = (segment: string) => `#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:4\n#EXTINF:3.4,\n${segment}\n#EXT-X-ENDLIST\n`;
const dashManifest = (baseUrl: string) => `<?xml version="1.0" encoding="UTF-8"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="PT3S" minBufferTime="PT1S" profiles="urn:mpeg:dash:profile:isoff-on-demand:2011">
  <Period>
    <AdaptationSet mimeType="audio/mp4">
      <Representation id="a" bandwidth="64000" codecs="mp4a.40.2">
        <BaseURL>${baseUrl}</BaseURL>
      </Representation>
    </AdaptationSet>
  </Period>
</MPD>
`;

describe("SEC-1 업로드 원본의 재생 목록·매니페스트 차단", () => {
  it("HLS 재생 목록(.m3u8)이 가리키는 서버의 다른 파일을 읽지 않고, 분명한 사유로 실패한다", async () => {
    const trap = fifoTrap(path.join(outside, "hls-secret.mp3"));
    try {
      const up = await storedUpload("pwn.m3u8", hlsPlaylist(path.join(outside, "hls-secret.mp3")));
      const err = await expectRejected(mediaProcessHandler.run(ctxFor(up.jobId)) as Promise<unknown>);
      expect(err.code).toBe("UNSUPPORTED_FORMAT");
      expect(err.message).toContain("재생 목록");
      expect(trap.opened).toBe(false);
      expect(fs.existsSync(resolveDataPath(`${up.dir}/audio.mp3`))).toBe(false);
      // 실패 사유가 파일 레코드에 남고, 서버 절대 경로는 보이지 않는다
      await mediaProcessHandler.onFail!(getJob(up.jobId)!, { code: err.code, message: err.message, detail: err.detail });
      const m = getMedia(up.mediaId)!;
      expect(m.status).toBe("failed");
      expect(m.errorCode).toBe("UNSUPPORTED_FORMAT");
      expect(m.errorDetail ?? "").not.toContain(getConfig().dataDir);
    } finally {
      trap.stop();
    }
  });

  it("MP3 로 이름을 바꾼 HLS 재생 목록: '지원하지 않는 파일 형식(hls)' 사유가 남고 다른 파일을 열지 않는다", async () => {
    const trap = fifoTrap(path.join(outside, "hls-renamed-secret.mp3"));
    try {
      const up = await storedUpload("renamed.mp3", hlsPlaylist(path.join(outside, "hls-renamed-secret.mp3")));
      const err = await expectRejected(mediaProcessHandler.run(ctxFor(up.jobId)) as Promise<unknown>);
      // FFmpeg 6.1+ 는 확장자가 m3u8 이 아니면 HLS 로 감지하지 않아 다른 디먹서로 열다 실패하고, 이전 버전은 허용 목록에서 거절한다
      // — 어느 쪽이든 읽지 않고, 화면 사유도 같다(기술 상세: 감지된 형식: hls)
      expect(err.code).toBe("UNSUPPORTED_FORMAT");
      expect(err.message).toContain("지원하지 않는 파일 형식이에요");
      expect(err.detail).toContain("감지된 형식: hls");
      expect(trap.opened).toBe(false);
      expect(fs.existsSync(resolveDataPath(`${up.dir}/audio.mp3`))).toBe(false);
    } finally {
      trap.stop();
    }
  });

  it("MP4 로 이름을 바꾼 DASH 매니페스트: 로컬 파일을 열지 않는다", async () => {
    const trap = fifoTrap(path.join(outside, "dash-secret.m4a"));
    try {
      const up = await storedUpload("interview.mp4", dashManifest(path.join(outside, "dash-secret.m4a")));
      const err = await expectRejected(mediaProcessHandler.run(ctxFor(up.jobId)) as Promise<unknown>);
      expect(err.code).toBe("UNSUPPORTED_FORMAT");
      expect(trap.opened).toBe(false);
      expect(fs.existsSync(resolveDataPath(`${up.dir}/audio.mp3`))).toBe(false);
    } finally {
      trap.stop();
    }
  });

  it("MP4 로 이름을 바꾼 DASH 매니페스트: 내부 HTTP 주소로 요청을 보내지 않는다 (SSRF)", async () => {
    const before = hits.length;
    const up = await storedUpload("meeting.mp4", dashManifest(`http://127.0.0.1:${port}/internal-secret.mp4`));
    const err = await expectRejected(probeMedia(up.abs));
    expect(err.code).toBe("UNSUPPORTED_FORMAT");
    await expectRejected(extractAudio(up.abs, path.join(path.dirname(up.abs), "audio.mp3")));
    expect(hits.slice(before)).toEqual([]);
  });

  it("WAV 로 이름을 바꾼 ffconcat 연결 목록: 같은 폴더의 다른 파일도 열지 않는다", async () => {
    const up = await storedUpload("call.wav", "ffconcat version 1.0\nfile concat-secret.mp3\n");
    const trap = fifoTrap(path.join(path.dirname(up.abs), "concat-secret.mp3"));
    try {
      const err = await expectRejected(mediaProcessHandler.run(ctxFor(up.jobId)) as Promise<unknown>);
      expect(err.code).toBe("UNSUPPORTED_FORMAT");
      expect(trap.opened).toBe(false);
    } finally {
      trap.stop();
    }
  });

  it("오디오 추출도 같은 허용 목록을 쓴다 (분석을 건너뛰어도 재생 목록을 열지 않는다)", async () => {
    const trap = fifoTrap(path.join(outside, "extract-secret.mp3"));
    try {
      const up = await storedUpload("direct.m3u8", hlsPlaylist(path.join(outside, "extract-secret.mp3")));
      const err = await expectRejected(extractAudio(up.abs, path.join(path.dirname(up.abs), "audio.mp3"), { durationMs: 3400 }));
      expect(err.code).toBe("AUDIO_EXTRACT_FAILED");
      expect(err.detail ?? "").not.toContain(getConfig().dataDir);
      expect(trap.opened).toBe(false);
      expect(fs.existsSync(path.join(path.dirname(up.abs), "audio.mp3"))).toBe(false);
    } finally {
      trap.stop();
    }
  });
});

describe("SEC-1 오류 상세에 서버 절대 경로를 남기지 않는다", () => {
  it("알려진 파일은 이름만, DATA_DIR 아래 경로는 상대 경로로", () => {
    const dataDir = getConfig().dataDir;
    const input = path.join(dataDir, "media/pj_a/md_b/original.mp3");
    expect(redactServerPaths(`${input}: Invalid data found when processing input`, [input])).toBe("original.mp3: Invalid data found when processing input");
    expect(redactServerPaths(`rename '${dataDir}/media/x/a.part' -> '${dataDir}/media/x/a'`)).toBe("rename 'media/x/a.part' -> 'media/x/a'");
    expect(redactServerPaths(`cwd ${dataDir}`)).toBe("cwd DATA_DIR");
  });

  it("예기치 못한 오류(INTERNAL)의 상세도 경로를 지운다 — 작업 실패 사유로 화면에 보인다", () => {
    const dataDir = getConfig().dataDir;
    const d = describeError(new Error(`ENOENT: no such file or directory, open '${dataDir}/media/pj_a/md_b/audio.mp3'`));
    expect(d.code).toBe("INTERNAL");
    expect(d.detail).not.toContain(dataDir);
    expect(d.detail).toContain("'media/pj_a/md_b/audio.mp3'");
  });
});
