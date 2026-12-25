import fs from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { autoSttProvider } from "@/lib/interview/live";
import { createInvite, joinInvite, openAnswer, saveSession } from "@/lib/interview/repo";
import { updateMedia } from "@/lib/media/repo";
import { createProject, requireProject, toProjectDTO } from "@/lib/projects/repo";
import { resetConfigForTests } from "@/lib/server/config";
import { ensureDirFor, mediaDir } from "@/lib/server/storage";
import { importBrowserTranscript, startTranscription } from "@/lib/stt/service";

const ENV_KEYS = ["STT_API_KEY", "OPENAI_API_KEY", "STT_BASE_URL", "STT_DEFAULT_PROVIDER", "STT_DEMO_ENABLED"] as const;

function setEnv(env: Partial<Record<(typeof ENV_KEYS)[number], string>>) {
  for (const k of ENV_KEYS) delete process.env[k];
  Object.assign(process.env, env);
  resetConfigForTests();
}

/** 응답자 1명이 질문 2개에 답한 상태 — 답변 녹화는 준비 완료(오디오 추출까지) */
async function answeredRun() {
  const project = createProject({ title: "화상 답변 받아쓰기" });
  const session = saveSession(project.id, {
    title: "사전 인터뷰",
    intro: "",
    followupEnabled: false,
    followupMax: 1,
    questions: [
      { prompt: "창업한 계기는 무엇인가요?", limitSec: 60 },
      { prompt: "가장 어려웠던 점은요?", limitSec: 60 },
    ],
  });
  const invite = createInvite(session.id, { days: 1, once: true });
  const { run } = joinInvite(invite.token, "김응답", true);
  const media: string[] = [];
  for (const [i, prompt] of ["창업한 계기는 무엇인가요?", "가장 어려웠던 점은요?"].entries()) {
    const { mediaId } = openAnswer({ token: invite.token, runId: run.id, prompt, limitSec: 60, kind: "script", questionId: null, attempt: 1, sizeBytes: 100 });
    const rel = `${mediaDir(project.id, mediaId)}/audio.mp3`;
    fs.writeFileSync(await ensureDirFor(rel), Buffer.from("ID3fake"));
    updateMedia(mediaId, { status: "ready", audioPath: rel, durationMs: 10_000 + i, kind: "video" });
    media.push(mediaId);
  }
  return { project, media };
}

describe("화상 답변 — 데모 전사를 붙이지 않는다", () => {
  afterEach(() => setEnv({}));

  it("서버 받아쓰기가 없으면 서버가 답변을 받아쓰지 않는다 (데모 아님)", () => {
    setEnv({});
    expect(autoSttProvider()).toBeNull();
  });

  it("관리자가 기본 방법을 데모로 정한 배포에서만 데모 전사", () => {
    setEnv({ STT_DEFAULT_PROVIDER: "demo" });
    expect(autoSttProvider()).toBe("demo");
    setEnv({ STT_DEFAULT_PROVIDER: "demo", STT_DEMO_ENABLED: "false" });
    expect(autoSttProvider()).toBeNull();
  });

  it("서버 받아쓰기가 있으면 그걸로", () => {
    setEnv({ STT_API_KEY: "sk-test" });
    expect(autoSttProvider()).toBe("openai");
  });
});

describe("화상 답변 — 브라우저 Whisper 로 받아쓰면 서버 받아쓰기와 같은 흐름", () => {
  afterEach(() => setEnv({}));

  it("질문 문장을 첫 구간으로 붙이고, 답변이 모두 받아써지면 정리를 시작한다", async () => {
    setEnv({});
    const { project, media } = await answeredRun();
    const draftStatus = () => toProjectDTO(requireProject(project.id)).stats.draftStatus;

    const job1 = await startTranscription(media[0]!, { provider: "browser", language: "ko", model: "onnx-community/whisper-base" });
    const { transcript } = await importBrowserTranscript(media[0]!, {
      jobId: job1.id,
      model: "onnx-community/whisper-base",
      language: "ko",
      segments: [{ startMs: 1200, endMs: 6000, text: "공방들이 문을 닫는 걸 보고 시작했어요" }],
    });
    expect(transcript.isDemo).toBe(false);
    expect(transcript.segments[0]).toMatchObject({ speaker: "질문", text: "창업한 계기는 무엇인가요?", startMs: 0 });
    expect(transcript.segments[1]).toMatchObject({ text: "공방들이 문을 닫는 걸 보고 시작했어요" });
    // 두 번째 답변이 아직이라 정리는 시작하지 않는다
    expect(draftStatus()).toBe("none");

    const job2 = await startTranscription(media[1]!, { provider: "browser", language: "ko", model: "onnx-community/whisper-base" });
    await importBrowserTranscript(media[1]!, {
      jobId: job2.id,
      model: "onnx-community/whisper-base",
      language: "ko",
      segments: [{ startMs: 800, endMs: 5000, text: "사람을 구하는 일이었어요" }],
    });
    expect(draftStatus()).toBe("generating");
  });
});
