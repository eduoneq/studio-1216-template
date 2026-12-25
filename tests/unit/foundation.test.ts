import { describe, expect, it } from "vitest";
import { formatTimestamp, parseTimestamp, formatDuration } from "@/lib/format";
import { validateUpload, guessKind } from "@/lib/media/formats";
import { getTranscriptDTO, listRevisions, restoreRevision, saveTranscriptEdits, validateSegments, areSourcesStale } from "@/lib/transcripts/repo";
import { claimNextJob, completeJob, enqueueJob, failJob, getJob, recoverInterruptedJobs, failAbandonedClientJobs, toJobDTO } from "@/lib/jobs/queue";
import { transcriptionStateFor, toMediaDTO, getMedia } from "@/lib/media/repo";
import { createSessionValue, verifySessionValue } from "@/lib/server/auth";
import { resetConfigForTests } from "@/lib/server/config";
import { resolveDataPath } from "@/lib/server/storage";
import { AppError } from "@/lib/server/errors";
import { seedProject, SAMPLE_SEGMENTS } from "./helpers";

describe("타임코드", () => {
  it("formats and parses timestamps", () => {
    expect(formatTimestamp(0)).toBe("00:00");
    expect(formatTimestamp(65_400)).toBe("01:05");
    expect(formatTimestamp(3_723_000)).toBe("1:02:03");
    expect(formatTimestamp(65_430, { withMs: true })).toBe("01:05.43");
    expect(formatTimestamp(null)).toBe("--:--");
    expect(parseTimestamp("01:05")).toBe(65_000);
    expect(parseTimestamp("1:02:03.5")).toBe(3_723_500);
    expect(parseTimestamp("12.25")).toBe(12_250);
    expect(parseTimestamp("2m3s")).toBe(123_000);
    expect(parseTimestamp("1:75")).toBeNull();
    expect(parseTimestamp("abc")).toBeNull();
    expect(formatDuration(3_725_000)).toBe("1시간 2분");
    expect(formatDuration(200_000)).toBe("3분 20초");
  });
});

describe("업로드 검증 (S12-F01)", () => {
  const max = 100 * 1024 * 1024;
  it("accepts audio and video", () => {
    expect(validateUpload({ name: "인터뷰.m4a", size: 1000 }, max)).toBeNull();
    expect(validateUpload({ name: "clip.MOV", size: 1000 }, max)).toBeNull();
    expect(guessKind("a.mp4")).toBe("video");
    expect(guessKind("a.opus")).toBe("audio");
  });
  it("rejects with a Korean reason", () => {
    expect(validateUpload({ name: "notes.txt", size: 10 }, max)?.code).toBe("UNSUPPORTED_TYPE");
    expect(validateUpload({ name: "notes.txt", size: 10 }, max)?.message).toContain("지원하지 않는 파일 형식");
    expect(validateUpload({ name: "a.mp3", size: 0 }, max)?.code).toBe("EMPTY_FILE");
    expect(validateUpload({ name: "a.mp3", size: max + 1 }, max)?.code).toBe("TOO_LARGE");
  });
});

describe("저장소 경로 보호", () => {
  it("blocks path traversal", () => {
    resetConfigForTests();
    expect(() => resolveDataPath("../etc/passwd")).toThrow(AppError);
    expect(resolveDataPath("media/a/b.mp3")).toContain("media");
  });
});

describe("전사 저장·버전 (S12-F03)", () => {
  it("saves edits, bumps version, keeps revisions, restores", () => {
    const { media, transcript } = seedProject({ segments: SAMPLE_SEGMENTS });
    expect(transcript!.version).toBe(1);
    expect(transcript!.segments).toHaveLength(5);

    const segs = transcript!.segments.map((s) => ({ id: s.id, startMs: s.startMs, endMs: s.endMs, speaker: s.speaker, text: s.text }));
    segs[1] = { ...segs[1]!, text: "대학 시절부터 지역 공방들이 판로가 없어 문을 닫는 것을 보고 플랫폼을 만들고 싶었습니다.", startMs: 4300 };
    const saved = saveTranscriptEdits(media.id, { baseVersion: 1, segments: segs });
    expect(saved.version).toBe(2);
    expect(saved.segments[1]!.text).toContain("대학 시절부터");
    expect(saved.segments[1]!.startMs).toBe(4300);
    expect(saved.segments[1]!.edited).toBe(true);
    expect(saved.segments[0]!.edited).toBe(false);
    // 같은 id 유지
    expect(saved.segments[1]!.id).toBe(transcript!.segments[1]!.id);

    // 다시 열기 = 다시 읽기
    const reopened = getTranscriptDTO(media.id)!;
    expect(reopened.segments[1]!.text).toContain("대학 시절부터");
    expect(reopened.segments[1]!.startMs).toBe(4300);

    // 낡은 버전으로 저장 → 충돌
    expect(() => saveTranscriptEdits(media.id, { baseVersion: 1, segments: segs })).toThrow(/다른 곳에서 먼저 저장/);

    const revs = listRevisions(media.id);
    expect(revs.length).toBeGreaterThanOrEqual(2);
    const initial = revs.find((r) => r.reason === "initial")!;
    const restored = restoreRevision(media.id, initial.id, 2);
    expect(restored.version).toBe(3);
    expect(restored.segments[1]!.text).toBe(SAMPLE_SEGMENTS[1]!.text);
    expect(areSourcesStale([{ transcriptId: restored.id, version: 2 }])).toBe(true);
    expect(areSourcesStale([{ transcriptId: restored.id, version: 3 }])).toBe(false);
  });

  it("validates times and empty text", () => {
    const issues = validateSegments(
      [
        { startMs: 1000, endMs: 500, speaker: null, text: "a" },
        { startMs: null, endMs: null, speaker: null, text: "   " },
        { startMs: 0, endMs: 999_999, speaker: null, text: "b" },
      ],
      10_000,
    );
    expect(issues.map((i) => i.index)).toEqual([0, 1, 2]);
  });
});

describe("작업 대기열", () => {
  it("claims, completes, fails and derives transcription state", () => {
    const { project, media } = seedProject();
    const job = enqueueJob({ type: "transcribe", projectId: project.id, mediaId: media.id, provider: "demo", maxAttempts: 2 });
    expect(transcriptionStateFor(media.id).status).toBe("queued");
    const claimed = claimNextJob("transcribe");
    expect(claimed?.id).toBe(job.id);
    expect(claimed?.attempts).toBe(1);
    expect(transcriptionStateFor(media.id).status).toBe("processing");
    failJob(job.id, { code: "STT_AUTH", message: "STT API 키가 올바르지 않습니다." });
    const st = transcriptionStateFor(media.id);
    expect(st.status).toBe("failed");
    expect(st.job?.error?.message).toContain("API 키");
    expect(toMediaDTO(getMedia(media.id)!).transcription.status).toBe("failed");

    const j2 = enqueueJob({ type: "transcribe", projectId: project.id, mediaId: media.id, provider: "demo" });
    claimNextJob("transcribe");
    expect(recoverInterruptedJobs()).toBe(1);
    expect(getJob(j2.id)?.status).toBe("queued");
    claimNextJob("transcribe");
    completeJob(j2.id, { ok: true });
    expect(toJobDTO(getJob(j2.id)!).status).toBe("completed");
  });

  it("never lets the server claim browser jobs and fails abandoned ones", () => {
    const { project, media } = seedProject();
    const j = enqueueJob({ type: "transcribe", projectId: project.id, mediaId: media.id, provider: "browser", startProcessing: true });
    expect(claimNextJob("transcribe")).toBeUndefined();
    const failed = failAbandonedClientJobs(120_000, Date.now() + 10 * 60_000);
    expect(failed.map((f) => f.id)).toContain(j.id);
    expect(getJob(j.id)?.errorCode).toBe("BROWSER_ABANDONED");
  });
});

describe("접근 비밀번호 세션", () => {
  it("signs and verifies session cookies", () => {
    process.env.STUDIO_PASSWORD = "secret-1216";
    resetConfigForTests();
    const v = createSessionValue();
    expect(verifySessionValue(v)).toBe(true);
    expect(verifySessionValue(v.replace(/.$/, (c) => (c === "a" ? "b" : "a")))).toBe(false);
    expect(verifySessionValue("123.abc")).toBe(false);
    expect(verifySessionValue(createSessionValue(Date.now() - 31 * 24 * 3600 * 1000))).toBe(false);
    delete process.env.STUDIO_PASSWORD;
    resetConfigForTests();
    expect(verifySessionValue(null)).toBe(true);
  });
});
