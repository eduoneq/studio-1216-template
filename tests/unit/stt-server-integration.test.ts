import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 실제 자체 호스팅 STT 서버(stt-server/, faster-whisper) 통합 테스트 — 앱의 실제 작업 파이프라인 사용:
 *   업로드된 원본 → media_process(ffprobe·16kHz 추출) → 자동 전사 시작(startTranscription) → transcribe 작업 → 전사본 저장
 *
 * 실행 (stt-server 를 먼저 띄운 뒤):
 *   STT_INTEGRATION_URL=http://127.0.0.1:8000/v1 npx vitest run tests/unit/stt-server-integration.test.ts
 * 환경 변수가 없으면 건너뛴다.
 */
const URL_ = process.env.STT_INTEGRATION_URL;

describe.runIf(Boolean(URL_))("자체 호스팅 STT 서버 통합 (faster-whisper)", () => {
  it("jfk-speech.mp3 를 실제로 전사한다 (업로드 → 분석 → 자동 전사 → 저장)", async () => {
    process.env.STT_BASE_URL = URL_!;
    process.env.STT_MODEL = process.env.STT_INTEGRATION_MODEL ?? "tiny";
    process.env.STT_LABEL = "자체 호스팅 Whisper";
    if (process.env.STT_INTEGRATION_KEY) process.env.STT_API_KEY = process.env.STT_INTEGRATION_KEY;
    else delete process.env.STT_API_KEY;
    const { resetConfigForTests } = await import("@/lib/server/config");
    resetConfigForTests();

    const { createProject } = await import("@/lib/projects/repo");
    const { createMediaSlot, getMedia, updateMedia } = await import("@/lib/media/repo");
    const { enqueueJob, getJob, latestJobFor } = await import("@/lib/jobs/queue");
    const { ensureDirFor, mediaDir } = await import("@/lib/server/storage");
    const { tick } = await import("@/lib/jobs/worker");
    const { getTranscriptDTO } = await import("@/lib/transcripts/repo");

    const project = createProject({ title: "자체 호스팅 STT 통합", glossary: "Americans, country" });
    const src = path.resolve(import.meta.dirname, "../fixtures/jfk-speech.mp3");
    const size = fs.statSync(src).size;
    const slot = createMediaSlot({ projectId: project.id, originalName: "jfk-speech.mp3", sizeBytes: size, mimeType: "audio/mpeg" });
    const rel = `${mediaDir(project.id, slot.id)}/original.mp3`;
    fs.copyFileSync(src, await ensureDirFor(rel));
    updateMedia(slot.id, { storagePath: rel, uploadedBytes: size, status: "processing" });
    enqueueJob({ type: "media_process", projectId: project.id, mediaId: slot.id, maxAttempts: 1, payload: { autoTranscribe: true, provider: "openai", language: "en" } });

    const deadline = Date.now() + 180_000;
    let state = "";
    while (Date.now() < deadline) {
      await tick();
      const tj = latestJobFor({ mediaId: slot.id, type: "transcribe" });
      state = `${getMedia(slot.id)?.status}/${tj?.status ?? "-"}`;
      if (tj && (tj.status === "completed" || tj.status === "failed")) break;
      if (getMedia(slot.id)?.status === "failed") break;
      await new Promise((r) => setTimeout(r, 250));
    }
    const job = latestJobFor({ mediaId: slot.id, type: "transcribe" });
    expect(getMedia(slot.id)?.status, state).toBe("ready");
    expect(job, "자동 전사 작업이 만들어지지 않았습니다").toBeTruthy();
    expect(getJob(job!.id)?.status, `${job?.errorCode} ${job?.errorMessage} ${job?.errorDetail ?? ""}`).toBe("completed");

    const t = getTranscriptDTO(slot.id)!;
    const text = t.segments.map((s) => s.text).join(" ");
    console.log(`[stt-server] ${t.provider}/${t.model} lang=${t.language} segments=${t.segments.length}: ${text}`);
    expect(t.source).toBe("stt");
    expect(t.isDemo).toBe(false);
    expect(t.hasTimestamps).toBe(true);
    expect(text.toLowerCase().replace(/[^a-z ]/g, "")).toContain("ask not what your country can do for you");
  });

  it("긴 녹음(약 2분 20초)을 무음 구간에서 나눠 실제로 전사하고 시간 정보를 이어 붙인다", async () => {
    process.env.STT_BASE_URL = URL_!;
    process.env.STT_MODEL = process.env.STT_INTEGRATION_MODEL ?? "tiny";
    process.env.STT_CHUNK_SECONDS = "60";
    const { resetConfigForTests } = await import("@/lib/server/config");
    resetConfigForTests();
    const { createProject } = await import("@/lib/projects/repo");
    const { createMediaSlot, updateMedia } = await import("@/lib/media/repo");
    const { claimNextJob, completeJob } = await import("@/lib/jobs/queue");
    const { ensureDirFor, mediaDir, resolveDataPath } = await import("@/lib/server/storage");
    const { runProcess, probeMedia } = await import("@/lib/media/ffmpeg");
    const { startTranscription } = await import("@/lib/stt/service");
    const { transcribeHandler } = await import("@/lib/stt/transcribe-job");
    const { getTranscriptDTO } = await import("@/lib/transcripts/repo");

    const project = createProject({ title: "자체 호스팅 STT 긴 녹음" });
    const slot = createMediaSlot({ projectId: project.id, originalName: "jfk-x11.mp3", sizeBytes: 1, mimeType: "audio/mpeg" });
    const audioRel = `${mediaDir(project.id, slot.id)}/audio.mp3`;
    const out = await ensureDirFor(audioRel);
    const src = path.resolve(import.meta.dirname, "../fixtures/jfk-speech.mp3");
    // (연설 11초 + 무음 1.5초) × 11 → 16kHz mono 48kbps (앱의 전사용 오디오 형식)
    const n = 11;
    const inputs: string[] = [];
    const labels: string[] = [];
    for (let i = 0; i < n; i += 1) {
      inputs.push("-i", src, "-f", "lavfi", "-t", "1.5", "-i", "anullsrc=r=16000:cl=mono");
      labels.push(`[${2 * i}:a]aresample=16000,aformat=channel_layouts=mono[s${i}];`, `[${2 * i + 1}:a]aformat=channel_layouts=mono[z${i}];`);
    }
    const concat = Array.from({ length: n }, (_, i) => `[s${i}][z${i}]`).join("");
    const r = await runProcess("ffmpeg", ["-hide_banner", "-nostdin", "-y", ...inputs, "-filter_complex", `${labels.join("")}${concat}concat=n=${n * 2}:v=0:a=1[out]`, "-map", "[out]", "-ac", "1", "-ar", "16000", "-c:a", "libmp3lame", "-b:a", "48k", out]);
    expect(r.code, r.stderr.slice(-500)).toBe(0);
    const probe = await probeMedia(resolveDataPath(audioRel));
    updateMedia(slot.id, { status: "ready", audioPath: audioRel, durationMs: probe.durationMs, kind: "audio" });

    const job = await startTranscription(slot.id, { provider: "openai", language: "en" });
    const claimed = claimNextJob("transcribe")!;
    expect(claimed.id).toBe(job.id);
    const stages: string[] = [];
    const result = await transcribeHandler.run({ job: claimed, signal: new AbortController().signal, progress: (_v, s) => s && stages.push(s), setExternalId: () => {} });
    completeJob(job.id, result ?? undefined);

    const t = getTranscriptDTO(slot.id)!;
    const text = t.segments.map((s) => s.text).join(" ");
    console.log(`[stt-server long] duration=${probe.durationMs}ms chunks=${String((result as { chunks: number }).chunks)} segments=${t.segments.length} stages=${[...new Set(stages)].join(" | ")}`);
    console.log(`[stt-server long] ${t.segments.map((s) => `${(s.startMs! / 1000).toFixed(1)}s ${s.text}`).join(" / ").slice(0, 1500)}`);
    expect((result as { chunks: number }).chunks).toBe(3);
    expect(stages.some((s) => /2\/3 구간/.test(s))).toBe(true);
    const starts = t.segments.map((s) => s.startMs!);
    expect([...starts].sort((a, b) => a - b)).toEqual(starts);
    expect(Math.max(...starts)).toBeGreaterThan(120_000);
    expect(Math.max(...starts)).toBeLessThan(probe.durationMs!);
    expect((text.toLowerCase().match(/country/g) ?? []).length).toBeGreaterThanOrEqual(2 * n - 2);
  });
});
