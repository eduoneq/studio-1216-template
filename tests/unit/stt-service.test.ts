import fs from "node:fs";
import http from "node:http";
import zlib from "node:zlib";
import type { AddressInfo } from "node:net";
import { beforeEach, describe, expect, it } from "vitest";
import { getJob } from "@/lib/jobs/queue";
import { cancelJob } from "@/lib/jobs/cancel";
import { createMediaSlot, transcriptionStateFor, updateMedia } from "@/lib/media/repo";
import { createProject } from "@/lib/projects/repo";
import { resetConfigForTests } from "@/lib/server/config";
import { AppError } from "@/lib/server/errors";
import { listRecentEvents } from "@/lib/server/events";
import { ensureDirFor, mediaDir } from "@/lib/server/storage";
import { sttFetch } from "@/lib/stt/http-fetch";
import { failBrowserJob, importBrowserTranscript, reportBrowserProgress, startTranscription } from "@/lib/stt/service";
import { getTranscriptDTO } from "@/lib/transcripts/repo";

function setEnv(env: Record<string, string | undefined>) {
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  resetConfigForTests();
}

async function readyMedia(opts: { withAudio?: boolean; glossary?: string; durationMs?: number } = {}) {
  const project = createProject({ title: "전사 시작 검증", glossary: opts.glossary ?? "" });
  const slot = createMediaSlot({ projectId: project.id, originalName: "인터뷰.m4a", sizeBytes: 100, mimeType: "audio/mp4" });
  const rel = `${mediaDir(project.id, slot.id)}/audio.mp3`;
  if (opts.withAudio !== false) fs.writeFileSync(await ensureDirFor(rel), Buffer.from("ID3fake"));
  const media = updateMedia(slot.id, { status: "ready", audioPath: rel, durationMs: opts.durationMs ?? 20_000, kind: "audio" });
  return { project, media };
}

async function expectAppError(p: Promise<unknown>, code: string, status?: number): Promise<AppError> {
  const e = (await p.catch((x: unknown) => x)) as AppError;
  expect(e).toBeInstanceOf(AppError);
  expect(e.code).toBe(code);
  if (status !== undefined) expect(e.status).toBe(status);
  return e;
}

beforeEach(() => {
  setEnv({ STT_BASE_URL: undefined, STT_API_KEY: undefined, STT_DEFAULT_PROVIDER: undefined, STT_BROWSER_ENABLED: undefined, STT_DEMO_ENABLED: undefined, STT_LANGUAGE: undefined });
});

describe("startTranscription (S12-F02 계약)", () => {
  it("준비되지 않은 파일·오디오 없는 파일은 409", async () => {
    const project = createProject({ title: "x" });
    const pending = createMediaSlot({ projectId: project.id, originalName: "a.mp3", sizeBytes: 10, mimeType: "audio/mpeg" });
    await expectAppError(startTranscription(pending.id), "MEDIA_NOT_READY", 409);
    const { media } = await readyMedia({ withAudio: false });
    await expectAppError(startTranscription(media.id, { provider: "demo" }), "AUDIO_NOT_READY", 409);
  });

  it("서버 STT 미설정이면 openai 요청은 STT_NOT_CONFIGURED, 제공자 없는 요청(자동 전사)은 브라우저 작업을 만들지 않는다", async () => {
    const { media } = await readyMedia();
    await expectAppError(startTranscription(media.id, { provider: "openai" }), "STT_NOT_CONFIGURED", 400);
    // 기본 제공자가 browser 일 때 제공자 없이 부르면(업로드 후 자동 전사 등) 실행할 브라우저가 없으므로 거부
    await expectAppError(startTranscription(media.id), "STT_PROVIDER_REQUIRED", 400);
    const job = await startTranscription(media.id, { provider: "browser" });
    expect(job.provider).toBe("browser");
    expect(job.status).toBe("processing");
    expect(job.heartbeatAt).not.toBeNull();
    expect(job.payload).toMatchObject({ language: "ko", model: "onnx-community/whisper-base" });
  });

  it("STT 가 설정되면 기본 제공자는 openai — 대기열(queued), 용어 힌트·언어를 payload 에 담는다", async () => {
    setEnv({ STT_BASE_URL: "http://127.0.0.1:9/v1", STT_API_KEY: "k" });
    const { media } = await readyMedia({ glossary: "053meta" });
    const job = await startTranscription(media.id, { language: "en" });
    expect(job.provider).toBe("openai");
    expect(job.status).toBe("queued");
    expect(job.maxAttempts).toBe(2);
    expect(job.payload).toEqual({ language: "en", glossary: "053meta", model: "whisper-1" });
    expect(transcriptionStateFor(media.id).status).toBe("queued");
    expect(listRecentEvents(5, media.projectId).find((e) => e.type === "transcribe.started")?.message).toContain("인터뷰.m4a 받아쓰기를 시작했어요");
    // 진행 중이면 중복 시작 불가
    const dup = await expectAppError(startTranscription(media.id, { provider: "demo" }), "TRANSCRIBE_ACTIVE", 409);
    expect(dup.detail).toBe(job.id);
  });

  it("언어 코드·모델 이름 검증, 꺼진 제공자 거부", async () => {
    const { media } = await readyMedia();
    await expectAppError(startTranscription(media.id, { provider: "demo", language: "korean!" }), "BAD_LANGUAGE", 400);
    await expectAppError(startTranscription(media.id, { provider: "browser", model: "../../etc" }), "BAD_MODEL", 400);
    setEnv({ STT_DEMO_ENABLED: "false", STT_BROWSER_ENABLED: "false" });
    await expectAppError(startTranscription(media.id, { provider: "demo" }), "STT_DEMO_DISABLED");
    await expectAppError(startTranscription(media.id, { provider: "browser" }), "STT_BROWSER_DISABLED");
  });
});

describe("브라우저 Whisper 작업 수명 주기", () => {
  it("진행 보고(생존 신호) → 결과 등록 → 완료, 전사본은 source=browser", async () => {
    const { media } = await readyMedia({ durationMs: 11_000 });
    const job = await startTranscription(media.id, { provider: "browser", language: "en", model: "onnx-community/whisper-tiny" });
    const before = getJob(job.id)!.heartbeatAt!;
    await new Promise((r) => setTimeout(r, 5));
    const p = reportBrowserProgress(job.id, { progress: 0.4, stage: "브라우저에서 받아쓰는 중 (1/1 부분 · WASM)" });
    expect(p.progress).toBeCloseTo(0.4);
    expect(p.stage).toBe("브라우저에서 받아쓰는 중 (1/1 부분 · WASM)");
    expect(p.heartbeatAt!).toBeGreaterThan(before);

    const { job: done, transcript } = await importBrowserTranscript(media.id, {
      jobId: job.id,
      model: "onnx-community/whisper-tiny",
      language: "en",
      device: "wasm",
      elapsedMs: 4200,
      segments: [
        { startMs: 0, endMs: 8000, text: " And so my fellow Americans, ask not what your country can do for you" },
        { startMs: 8000, endMs: null, text: " ask what you can do for your country." },
      ],
    });
    expect(done.status).toBe("completed");
    expect(transcript.source).toBe("browser");
    expect(transcript.provider).toBe("browser");
    expect(transcript.model).toBe("onnx-community/whisper-tiny");
    expect(transcript.segments[1]).toMatchObject({ startMs: 8000, endMs: 11_000 });
    expect(transcriptionStateFor(media.id)).toMatchObject({ status: "completed" });
    // 끝난 작업에는 더 보고할 수 없다
    expect(() => reportBrowserProgress(job.id, { progress: 0.5 })).toThrow(/이미 끝난/);
  });

  it("실패 보고는 사유를 남긴다 (BROWSER_STT_FAILED)", async () => {
    const { media } = await readyMedia();
    const job = await startTranscription(media.id, { provider: "browser" });
    const failed = await failBrowserJob(job.id, { message: "Whisper 모델 파일을 내려받지 못했어요.", detail: "TypeError: Failed to fetch" });
    expect(failed.status).toBe("failed");
    expect(failed.errorCode).toBe("BROWSER_STT_FAILED");
    expect(failed.errorMessage).toBe("브라우저에서 받아쓰지 못했어요. Whisper 모델 파일을 내려받지 못했어요.");
    expect(failed.errorDetail).toContain("Failed to fetch");
    const st = transcriptionStateFor(media.id);
    expect(st.status).toBe("failed");
    expect(st.job?.error?.message).toContain("내려받지 못했어요");
    // 탭 닫힘 코드 유지
    const job2 = await startTranscription(media.id, { provider: "browser" });
    expect((await failBrowserJob(job2.id, { message: "탭이 닫힘", code: "BROWSER_TAB_CLOSED" })).errorCode).toBe("BROWSER_TAB_CLOSED");
  });

  it("빈 결과 등록은 422 + 작업에 '말소리를 찾지 못했어요' 사유", async () => {
    const { media } = await readyMedia();
    const job = await startTranscription(media.id, { provider: "browser" });
    const e = await expectAppError(importBrowserTranscript(media.id, { jobId: job.id, model: "m/whisper", language: "ko", segments: [{ startMs: 0, endMs: 100, text: "  " }] }), "STT_EMPTY", 422);
    expect(e.message).toContain("말소리를 찾지 못했어요");
    expect(getJob(job.id)?.status).toBe("failed");
    expect(getTranscriptDTO(media.id)).toBeNull();
  });

  it("다른 파일·취소된 작업·서버 작업에는 결과를 등록할 수 없다", async () => {
    setEnv({ STT_BASE_URL: "http://127.0.0.1:9/v1" });
    const a = await readyMedia();
    const b = await readyMedia();
    const job = await startTranscription(a.media.id, { provider: "browser" });
    const seg = [{ startMs: 0, endMs: 1000, text: "문장" }];
    await expectAppError(importBrowserTranscript(b.media.id, { jobId: job.id, model: "m/x", language: "ko", segments: seg }), "JOB_MEDIA_MISMATCH", 400);
    await cancelJob(job.id);
    await expectAppError(importBrowserTranscript(a.media.id, { jobId: job.id, model: "m/x", language: "ko", segments: seg }), "JOB_NOT_ACTIVE", 409);
    const server = await startTranscription(b.media.id, { provider: "openai" });
    await expectAppError(importBrowserTranscript(b.media.id, { jobId: server.id, model: "m/x", language: "ko", segments: seg }), "NOT_BROWSER_JOB", 400);
    expect(() => reportBrowserProgress(server.id, { progress: 0.1 })).toThrow(AppError);
  });
});

describe("STT 전용 fetch (긴 처리 시간 허용)", () => {
  it("FormData 업로드·gzip 응답 해제·취소를 지원한다", async () => {
    let seen: { method?: string; type?: string; len?: string; body?: string } = {};
    const srv = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        seen = { method: req.method, type: req.headers["content-type"], len: req.headers["content-length"], body: Buffer.concat(chunks).toString("utf8") };
        if (req.url === "/slow") return; // 응답하지 않음
        res.writeHead(200, { "content-type": "application/json", "content-encoding": "gzip", "x-request-id": "r1" });
        res.end(zlib.gzipSync(JSON.stringify({ ok: true, text: "안녕하세요" })));
      });
    });
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
    const port = (srv.address() as AddressInfo).port;
    try {
      const fd = new FormData();
      fd.append("model", "whisper-1");
      fd.append("file", new Blob([Buffer.from("audio-bytes")], { type: "audio/mpeg" }), "chunk.mp3");
      const res = await sttFetch(`http://127.0.0.1:${port}/v1/audio/transcriptions`, { method: "POST", body: fd });
      expect(res.status).toBe(200);
      expect(res.headers.get("x-request-id")).toBe("r1");
      expect(await res.json()).toEqual({ ok: true, text: "안녕하세요" });
      expect(seen.method).toBe("POST");
      expect(seen.type).toMatch(/^multipart\/form-data; boundary=/);
      expect(Number(seen.len)).toBe(Buffer.byteLength(seen.body!));
      expect(seen.body).toContain('name="model"');
      expect(seen.body).toContain('filename="chunk.mp3"');

      const ctl = new AbortController();
      setTimeout(() => ctl.abort(), 100);
      await expect(sttFetch(`http://127.0.0.1:${port}/slow`, { method: "POST", body: "x", signal: ctl.signal })).rejects.toMatchObject({ name: "AbortError" });
    } finally {
      srv.closeAllConnections();
      await new Promise<void>((r) => srv.close(() => r()));
    }
  });
});
