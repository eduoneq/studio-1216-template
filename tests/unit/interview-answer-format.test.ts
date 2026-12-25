import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// 라우트의 apiRoute() 는 요청 범위에서만 동작하는 connection() 을 부른다 — 단위 테스트에서는 바로 통과시킨다
vi.mock("next/server", () => ({ connection: async () => undefined }));

import { POST as answersRoute } from "@/app/api/i/[token]/runs/[runId]/answers/route";
import { PUT as answerFileRoute } from "@/app/api/i/[token]/runs/[runId]/answers/[answerId]/file/route";
import { GET as mediaFileRoute } from "@/app/api/media/[mediaId]/file/route";
import { getSqlite } from "@/lib/db/client";
import { claimNextJob } from "@/lib/jobs/queue";
import type { JobContext } from "@/lib/jobs/types";
import { clipUpload, makeFollowup } from "@/lib/interview/live";
import { completeAnswer, requireAnswerFormat } from "@/lib/interview/public";
import { createInvite, finishRun, getRun, joinInvite, openAnswer, saveSession } from "@/lib/interview/repo";
import { mediaProcessHandler } from "@/lib/media/process-job";
import { getMedia, updateMedia } from "@/lib/media/repo";
import { createProject } from "@/lib/projects/repo";
import { resetConfigForTests } from "@/lib/server/config";
import { AppError } from "@/lib/server/errors";
import { blobKey, ensureDirFor, mediaDir, resolveDataPath } from "@/lib/server/storage";

/**
 * 화상 답변 녹화 형식 — WebM 을 못 하는 브라우저(iOS 18.4 미만 Safari 등)는 MP4 로 녹화한다.
 * 서버는 허용 목록(webm·mp4)만 받고, 저장 경로·원본 이름·재생 Content-Type·꼬리질문 받아쓰기 파일 이름이 실제 형식을 따른다.
 */

const base = "http://127.0.0.1";
const p = <T extends Record<string, string>>(params: T) => ({ params: Promise.resolve(params) });
const MP4 = path.resolve(import.meta.dirname, "../fixtures/video-with-audio.mp4");
const ENV_KEYS = ["BLOB_READ_WRITE_TOKEN", "STT_API_KEY", "STT_BASE_URL", "LLM_PROVIDER", "ANTHROPIC_API_KEY"] as const;

function openRun() {
  const project = createProject({ title: "녹화 형식" });
  const session = saveSession(project.id, {
    title: "사전 인터뷰",
    intro: "",
    followupEnabled: false,
    followupMax: 1,
    questions: [{ prompt: "오늘 무엇을 하셨나요?", limitSec: 60 }],
  });
  const invite = createInvite(session.id, { days: 1, once: true });
  const { run } = joinInvite(invite.token, "김응답", true);
  return { project, token: invite.token, runId: run.id };
}

async function postAnswer(token: string, runId: string, body: Record<string, unknown>) {
  const res = await answersRoute(
    new Request(`${base}/api/i/${token}/runs/${runId}/answers`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: base },
      body: JSON.stringify({ prompt: "오늘 무엇을 하셨나요?", limitSec: 60, kind: "script", questionId: null, attempt: 1, ...body }),
    }),
    p({ token, runId }),
  );
  return { status: res.status, json: (await res.json()) as Record<string, unknown> & { error?: { code: string; message: string } } };
}

function mediaCount(projectId: string): number {
  return (getSqlite().prepare("SELECT COUNT(*) AS n FROM media_files WHERE project_id = ?").get(projectId) as { n: number }).n;
}

function ctxFor(jobId: string | null): JobContext {
  const job = claimNextJob("media_process", Date.now() + 60_000);
  if (!job || (jobId && job.id !== jobId)) throw new Error("media_process job not claimed");
  return { job, signal: new AbortController().signal, progress: () => undefined, setExternalId: () => undefined };
}

beforeEach(() => {
  getSqlite().prepare(`UPDATE jobs SET status = 'canceled' WHERE status IN ('queued', 'processing')`).run();
});

afterEach(() => {
  for (const k of ENV_KEYS) delete process.env[k];
  resetConfigForTests();
  vi.unstubAllGlobals();
});

describe("서버 녹화 형식 허용 목록", () => {
  it("webm·mp4 만 받고, 값이 없으면 webm(형식을 보내지 않던 예전 화면)", () => {
    expect(requireAnswerFormat(undefined)).toBe("webm");
    expect(requireAnswerFormat(null)).toBe("webm");
    expect(requireAnswerFormat("")).toBe("webm");
    expect(requireAnswerFormat("webm")).toBe("webm");
    expect(requireAnswerFormat("mp4")).toBe("mp4");
    expect(requireAnswerFormat(" MP4 ")).toBe("mp4");
    for (const bad of ["mov", "mkv", "m3u8", "html", "mp4/../x", "video/mp4", 4, {}, ["mp4"]]) {
      let caught: unknown = null;
      try {
        requireAnswerFormat(bad);
      } catch (err) {
        caught = err;
      }
      expect(caught, String(bad)).toBeInstanceOf(AppError);
      expect((caught as AppError).code).toBe("UNSUPPORTED_RECORDING");
      expect((caught as AppError).status).toBe(415);
    }
  });

  it("허용 목록 밖 형식은 415 로 거절하고 받을 자리(녹음 슬롯)를 만들지 않는다", async () => {
    const { project, token, runId } = openRun();
    const before = mediaCount(project.id);
    const res = await postAnswer(token, runId, { size: 10, format: "mov" });
    expect(res.status).toBe(415);
    expect(res.json.error?.code).toBe("UNSUPPORTED_RECORDING");
    expect(res.json.error?.message).toContain("녹화 형식");
    expect(mediaCount(project.id)).toBe(before);
  });

  it("openAnswer 도 허용 목록 밖 형식을 받지 않는다", () => {
    const { token, runId } = openRun();
    expect(() =>
      openAnswer({ token, runId, prompt: "오늘 무엇을 하셨나요?", limitSec: 60, kind: "script", questionId: null, attempt: 1, sizeBytes: 10, format: "mov" as never }),
    ).toThrow(/녹화 형식/);
  });
});

describe("MP4 답변이 저장·재생·준비까지 이어진다", () => {
  it("형식을 보내지 않으면 지금처럼 webm 으로 받는다", async () => {
    const { token, runId } = openRun();
    const res = await postAnswer(token, runId, { size: 10 });
    expect(res.status).toBe(201);
    expect(res.json.format).toBe("webm");
    const media = getMedia(String(res.json.mediaId))!;
    expect(media.ext).toBe("webm");
    expect(media.originalName).toBe("질문1-김응답.webm");
  });

  it("Blob 저장소를 쓰면 올릴 경로가 original.mp4 이고, 토큰 발급(/api/blob/upload)이 확인하는 경로와 같다", async () => {
    process.env.BLOB_READ_WRITE_TOKEN = "vercel_blob_rw_unit_test";
    const { project, token, runId } = openRun();
    const res = await postAnswer(token, runId, { size: 10, format: "mp4" });
    expect(res.status).toBe(201);
    expect(res.json.uploadMode).toBe("blob");
    const mediaId = String(res.json.mediaId);
    const media = getMedia(mediaId)!;
    expect(res.json.blobPath).toBe(blobKey(`${mediaDir(project.id, mediaId)}/original.mp4`));
    // /api/blob/upload 의 onBeforeGenerateToken 은 media.ext 로 기대 경로를 만든다
    expect(res.json.blobPath).toBe(blobKey(`${mediaDir(media.projectId, media.id)}/original.${media.ext}`));
  });

  it("PUT 업로드 → original.mp4 저장 → 재생 Content-Type video/mp4 → 준비(분석·오디오 추출) 완료", async () => {
    const bytes = fs.readFileSync(MP4);
    const { project, token, runId } = openRun();
    const created = await postAnswer(token, runId, { size: bytes.length, format: "mp4" });
    expect(created.status).toBe(201);
    expect(created.json.format).toBe("mp4");
    expect(created.json.uploadMode).toBe("put");
    const mediaId = String(created.json.mediaId);
    const answerId = String(created.json.answerId);
    const slot = getMedia(mediaId)!;
    expect(slot.originalName).toBe("질문1-김응답.mp4");
    expect(slot.ext).toBe("mp4");
    expect(slot.mimeType).toBe("video/mp4");
    expect(slot.kind).toBe("video");

    const put = await answerFileRoute(
      new Request(`${base}${String(created.json.uploadUrl)}`, { method: "PUT", headers: { "content-type": "video/mp4", origin: base }, body: bytes }),
      p({ token, runId, answerId }),
    );
    expect(put.status).toBe(200);
    const stored = getMedia(mediaId)!;
    expect(stored.storagePath).toBe(`${mediaDir(project.id, mediaId)}/original.mp4`);
    expect(fs.statSync(resolveDataPath(stored.storagePath!)).size).toBe(bytes.length);

    // 서버 준비 단계: ffprobe(허용 디먹서) → 받아쓰기용 audio.mp3 추출
    const job = getSqlite().prepare("SELECT id FROM jobs WHERE media_id = ? AND type = 'media_process' AND status = 'queued'").get(mediaId) as { id: string } | undefined;
    expect(job).toBeTruthy();
    await mediaProcessHandler.run(ctxFor(job!.id));
    const ready = getMedia(mediaId)!;
    expect(ready.status).toBe("ready");
    expect(ready.kind).toBe("video");
    expect(ready.audioPath).toBe(`${mediaDir(project.id, mediaId)}/audio.mp3`);
    expect(ready.durationMs).toBeGreaterThan(500);

    const file = await mediaFileRoute(new Request(`${base}/api/media/${mediaId}/file`), p({ mediaId }));
    expect(file.status).toBe(200);
    expect(file.headers.get("content-type")).toBe("video/mp4");
    const download = await mediaFileRoute(new Request(`${base}/api/media/${mediaId}/file?download=1`), p({ mediaId }));
    expect(decodeURIComponent(download.headers.get("content-disposition") ?? "")).toContain(".mp4");
  });
});

describe("꼬리질문 받아쓰기 — 원본을 보낼 때 파일 이름이 실제 형식을 따른다", () => {
  it("clipUpload: 저장된 확장자로 파일 이름·형식을 정한다", () => {
    expect(clipUpload("mp4")).toEqual({ fileName: "answer.mp4", type: "video/mp4" });
    expect(clipUpload("webm")).toEqual({ fileName: "answer.webm", type: "video/webm" });
    expect(clipUpload("")).toEqual({ fileName: "answer.webm", type: "video/webm" });
  });

  it("MP4 답변은 answer.mp4(video/mp4)로 STT 에 보낸다", async () => {
    Object.assign(process.env, { STT_API_KEY: "unit-stt", STT_BASE_URL: "http://stt.unit.test/v1", LLM_PROVIDER: "anthropic", ANTHROPIC_API_KEY: "unit-anthropic" });
    resetConfigForTests();
    const { token, runId } = openRun();
    const { mediaId } = openAnswer({ token, runId, prompt: "오늘 무엇을 하셨나요?", limitSec: 60, kind: "script", questionId: null, attempt: 1, sizeBytes: 10, format: "mp4" });
    const media = getMedia(mediaId)!;
    const rel = `${mediaDir(media.projectId, mediaId)}/original.${media.ext}`;
    fs.copyFileSync(MP4, await ensureDirFor(rel));
    updateMedia(mediaId, { storagePath: rel, status: "processing" });

    const sent: Array<{ url: string; fileName: string | null; type: string | null }> = [];
    vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.endsWith("/audio/transcriptions")) {
        const file = (init?.body as FormData).get("file") as File;
        sent.push({ url, fileName: file.name, type: file.type });
        return Response.json({ text: "오늘은 공방에서 일했어요." });
      }
      return Response.json({ content: [{ text: "공방에서 어떤 일을 하셨나요?" }] });
    });
    const followup = await makeFollowup("오늘 무엇을 하셨나요?", mediaId);
    expect(sent).toEqual([{ url: "http://stt.unit.test/v1/audio/transcriptions", fileName: "answer.mp4", type: "video/mp4" }]);
    expect(followup).toBe("공방에서 어떤 일을 하셨나요?");
  });
});

describe("응답을 못 받고 다시 보낸 요청 — 같은 결과를 돌려준다(인터뷰이가 막히지 않게)", () => {
  it("'다 올렸어요'를 이미 받은 답변에 다시 보내면 409 대신 그대로 성공", async () => {
    const { token, runId } = openRun();
    const opened = openAnswer({ token, runId, prompt: "오늘 무엇을 하셨나요?", limitSec: 60, kind: "script", questionId: null, attempt: 1, sizeBytes: 10, format: "mp4" });
    updateMedia(opened.mediaId, { status: "processing" });
    await expect(completeAnswer(token, runId, opened.answer.id, 10)).resolves.toEqual({ ok: true });
    updateMedia(opened.mediaId, { status: "ready" });
    await expect(completeAnswer(token, runId, opened.answer.id, 10)).resolves.toEqual({ ok: true });
    expect(getMedia(opened.mediaId)?.status).toBe("ready");
  });

  it("마치기를 다시 보내면 끝난 참여를 그대로 돌려주고, 다른 링크로는 여전히 거절한다", () => {
    const { token, runId } = openRun();
    const first = finishRun(token, runId);
    expect(first.status).toBe("completed");
    const again = finishRun(token, runId);
    expect(again.status).toBe("completed");
    expect(again.completedAt).toBe(first.completedAt);
    expect(getRun(runId)?.status).toBe("completed");
    const other = openRun();
    expect(() => finishRun(other.token, runId)).toThrow(AppError);
  });
});
