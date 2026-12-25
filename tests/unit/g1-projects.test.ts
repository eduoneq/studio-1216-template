import { describe, expect, it } from "vitest";
import { BRAND_COVERS, DEFAULT_COVER_POOL, defaultCoverKey } from "@/lib/brand";
import { projectStage } from "@/lib/client/project-stage";
import { getDb, getSqlite } from "@/lib/db/client";
import { qaEntries } from "@/lib/db/schema";
import { enqueueJob, failJob } from "@/lib/jobs/queue";
import { createMediaSlot, updateMedia } from "@/lib/media/repo";
import { createProject, likePattern, listProjects, requireProject, toProjectDTO } from "@/lib/projects/repo";
import { newId } from "@/lib/server/ids";
import { getSystemStatus } from "@/lib/server/system";
import { writeTranscriptFromStt } from "@/lib/transcripts/repo";
import { SAMPLE_SEGMENTS, seedProject } from "./helpers";

describe("correctness-5 프로젝트 검색 — %·_·\\ 는 글자 그대로 찾는다", () => {
  it("'김대표_1차 인터뷰 100%' 를 _·% 가 든 검색어로 찾는다", () => {
    const target = createProject({ title: "김대표_1차 인터뷰 100%", interviewee: "김대표" });
    createProject({ title: "김대표x1차 다른 인터뷰" });
    const ids = (q: string) => listProjects({ q }).map((p) => p.id);
    expect(ids("김대표")).toContain(target.id);
    expect(ids("김대표_1차")).toEqual([target.id]);
    expect(ids("100%")).toEqual([target.id]);
    expect(ids("_1")).toEqual([target.id]);
    // 와일드카드로 쓰이지 않는다: '김대표x1차' 는 '김대표_1차' 로 찾히지 않고, '%' 하나로 모든 프로젝트가 나오지 않는다
    expect(ids("김대표_1차")).not.toContain(listProjects({ q: "김대표x1차" })[0]!.id);
    expect(ids("%")).toEqual([target.id]);
  });

  it("역슬래시도 글자 그대로", () => {
    const p = createProject({ title: "경로 C:\\인터뷰\\녹음" });
    expect(listProjects({ q: "C:\\인터뷰" }).map((x) => x.id)).toEqual([p.id]);
    expect(likePattern("a%b_c\\d")).toBe("%a\\%b\\_c\\\\d%");
  });
});

describe("stepper-misreports-status 프로젝트 통계", () => {
  function addQa(projectId: string, status: "queued" | "processing" | "completed" | "failed") {
    const now = Date.now();
    getDb()
      .insert(qaEntries)
      .values({ id: newId("qa"), projectId, question: "질문", status, createdAt: now, updatedAt: now })
      .run();
  }

  it("질의: 완료·실패 수를 따로 센다 (실패만 있으면 완료 0)", () => {
    const { project } = seedProject();
    addQa(project.id, "failed");
    let s = toProjectDTO(requireProject(project.id)).stats;
    expect([s.qaCount, s.qaCompletedCount, s.qaFailedCount]).toEqual([1, 0, 1]);
    addQa(project.id, "processing");
    addQa(project.id, "completed");
    s = toProjectDTO(requireProject(project.id)).stats;
    expect([s.qaCount, s.qaCompletedCount, s.qaFailedCount]).toEqual([3, 1, 1]);
  });

  it("전사: 최신 전사 작업이 실패했고 전사본이 없으면 실패로 센다 (그 뒤 성공하면 빠진다)", async () => {
    const { project, media } = seedProject();
    const fail = (mediaId: string) => {
      const job = enqueueJob({ type: "transcribe", projectId: project.id, mediaId, maxAttempts: 1, payload: {} });
      failJob(job.id, { code: "STT_AUTH", message: "STT API 키가 올바르지 않습니다." });
      return job;
    };
    fail(media.id);
    let s = toProjectDTO(requireProject(project.id)).stats;
    expect([s.transcribedCount, s.failedTranscriptionCount]).toEqual([0, 1]);

    // 두 번째 파일: 실패 후 전사본이 생기면(다시 시도 성공) 실패로 세지 않는다
    const slot = createMediaSlot({ projectId: project.id, originalName: "b.m4a", sizeBytes: 10 });
    updateMedia(slot.id, { status: "ready", durationMs: 60_000, kind: "audio" });
    fail(slot.id);
    await new Promise((r) => setTimeout(r, 5));
    writeTranscriptFromStt({ projectId: project.id, mediaId: slot.id, source: "stt", provider: "test", model: null, language: "ko", isDemo: false, durationMs: 60_000, segments: SAMPLE_SEGMENTS.slice(0, 2) });
    s = toProjectDTO(requireProject(project.id)).stats;
    expect([s.transcribedCount, s.failedTranscriptionCount]).toEqual([1, 1]);

    // 성공한 전사본이 있어도 그 뒤 다시 전사가 실패하면 실패로 보인다 (transcriptionStateFor 와 같은 규칙)
    await new Promise((r) => setTimeout(r, 5));
    fail(slot.id);
    s = toProjectDTO(requireProject(project.id)).stats;
    expect(s.failedTranscriptionCount).toBe(2);
    expect(getSqlite().prepare(`SELECT COUNT(*) AS n FROM jobs WHERE project_id = ? AND type = 'transcribe'`).get(project.id)).toEqual({ n: 3 });
  });

  it("상태 칩: 올리는 중·준비 중은 '녹음 준비 중', 받아쓰기 작업이 도는 동안만 '받아쓰는 중'", () => {
    const { project, media } = seedProject();
    const stage = () => projectStage(toProjectDTO(requireProject(project.id)).stats);
    // 준비가 끝난 녹음 하나 + 막 올리는 녹음 하나 → 받아쓰는 중이 아니다
    const slot = createMediaSlot({ projectId: project.id, originalName: "b.m4a", sizeBytes: 10 });
    updateMedia(slot.id, { status: "uploading" });
    let s = toProjectDTO(requireProject(project.id)).stats;
    expect([s.processingCount, s.transcribingCount]).toEqual([1, 0]);
    expect(stage()).toMatchObject({ label: "녹음 준비 중", live: true });
    // 받아쓰기 작업이 대기열에 들어가면 받아쓰는 중 (브라우저 Whisper 도 같은 작업을 쓴다)
    const job = enqueueJob({ type: "transcribe", projectId: project.id, mediaId: media.id, maxAttempts: 1, payload: {} });
    s = toProjectDTO(requireProject(project.id)).stats;
    expect(s.transcribingCount).toBe(1);
    expect(stage()).toMatchObject({ label: "받아쓰는 중", live: true });
    // 작업이 끝나 실패하면 더 이상 받아쓰는 중이 아니다
    failJob(job.id, { code: "STT_AUTH", message: "STT API 키가 올바르지 않습니다." });
    updateMedia(slot.id, { status: "ready", durationMs: 1_000, kind: "audio" });
    s = toProjectDTO(requireProject(project.id)).stats;
    expect([s.processingCount, s.transcribingCount, s.failedTranscriptionCount]).toEqual([0, 0, 1]);
    expect(stage().label).toBe("받아쓰기 실패");
  });
});

describe("기본 커버 — 인터뷰에 어울리는 이미지", () => {
  it("기본 커버 후보는 정해진 8장이고 모두 브랜드 라이브러리에 있다", () => {
    expect([...DEFAULT_COVER_POOL]).toEqual(["mic", "quotes", "headphones", "script", "recorder", "chairs", "mugs", "pencil"]);
    const keys = new Set(BRAND_COVERS.map((c) => c.key));
    for (const k of DEFAULT_COVER_POOL) expect(keys.has(k)).toBe(true);
    const picked = new Set(Array.from({ length: 400 }, (_, i) => defaultCoverKey(`pj_seed${i}`)));
    for (const k of picked) expect(DEFAULT_COVER_POOL as readonly string[]).toContain(k);
    // 예전 코발트 커버 키는 더 이상 기본값으로 뽑히지 않는다
    for (const legacy of ["keycap", "servers", "blocks", "key", "ring"]) expect(picked.has(legacy)).toBe(false);
    expect(defaultCoverKey("pj_same")).toBe(defaultCoverKey("pj_same"));
  });
});

describe("browser-whisper-privacy-claim 설정 화면 문구", () => {
  it("브라우저 Whisper 설명은 '서버로 나가지 않는다'고 하지 않고, 파일이 서버에 보관됨을 밝힌다", async () => {
    const status = await getSystemStatus();
    const browser = status.stt.providers.find((p) => p.id === "browser")!;
    expect(browser.detail).not.toMatch(/서버[·ㆍ]?\s*외부로 나가지 않/);
    expect(browser.detail).toContain("외부 STT 서비스로 음성을 보내지 않");
    // 해요체로 바뀌어도 사실은 그대로: 외부 STT 로는 보내지 않지만, 올린 파일은 이 서버에 남는다
    expect(browser.detail).toContain("업로드한 파일은 이 서버에 보관돼요");
  });
});
