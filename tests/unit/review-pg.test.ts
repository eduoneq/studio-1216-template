import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

/**
 * 검수·내보내기를 실제 Postgres 에서 확인한다 — 정리 검토 상태(JSON)·무음 분석(JSON)·내보낸 파일(범위 review, 형식 zip).
 * 로컬 Postgres 가 STUDIO_PG_URL 로 열려 있을 때만 실행한다(`npm test` 는 건너뜀).
 */
const url = process.env.STUDIO_PG_URL;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "studio-pg-review-"));

describe.skipIf(!url)("Postgres — 검수·내보내기", () => {
  afterAll(async () => {
    const { closeDbForTests } = await import("@/lib/db/client");
    closeDbForTests();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("승인 전 409, 승인 후 저장·컷 반영 자막·전체 묶음이 exports 에 남는다", async () => {
    process.env.DATABASE_URL = url;
    process.env.DATA_DIR = dir;
    process.env.JOB_WORKER_ENABLED = "false";
    const { resetConfigForTests } = await import("@/lib/server/config");
    resetConfigForTests();
    const { closeDbForTests, getDb, getSqlite } = await import("@/lib/db/client");
    closeDbForTests();
    getSqlite().exec("TRUNCATE projects CASCADE");

    const { eq } = await import("drizzle-orm");
    const { aiDrafts, mediaFiles } = await import("@/lib/db/schema");
    const { createProject } = await import("@/lib/projects/repo");
    const { createMediaSlot, updateMedia } = await import("@/lib/media/repo");
    const { writeTranscriptFromStt, getTranscriptDTO } = await import("@/lib/transcripts/repo");
    const { insertExportRow, listExportRows } = await import("@/lib/exports/repo");
    const { newId } = await import("@/lib/server/ids");
    const { AppError } = await import("@/lib/server/errors");
    const review = await import("@/lib/review");

    const project = createProject({ title: "PG 검수" });
    const slot = createMediaSlot({ projectId: project.id, originalName: "interview-1.m4a", sizeBytes: 1000, mimeType: "audio/mp4" });
    const media = updateMedia(slot.id, { status: "ready", durationMs: 60_000, audioPath: `media/${project.id}/${slot.id}/audio.mp3`, kind: "audio" });
    writeTranscriptFromStt({
      projectId: project.id,
      mediaId: media.id,
      source: "stt",
      provider: "test",
      model: "test-model",
      language: "ko",
      isDemo: false,
      durationMs: 60_000,
      segments: [
        { startMs: 0, endMs: 4000, speaker: "인터뷰어", text: "첫 질문입니다." },
        { startMs: 6000, endMs: 9000, speaker: "김대표", text: "첫 답입니다." },
      ],
    });
    const t = getTranscriptDTO(media.id)!;
    const content = { summary: { headline: "한 줄", overview: "개요", keyPoints: [], topics: [] }, keyQuotes: [], questionnaire: [] };
    const now = Date.now();
    getDb()
      .insert(aiDrafts)
      .values({
        id: newId("df"),
        projectId: project.id,
        status: "ready",
        content,
        generatedContent: content,
        review: { summary: { reviewed: false, reviewedAt: null }, keyQuotes: { reviewed: false, reviewedAt: null }, questionnaire: { reviewed: false, reviewedAt: null } },
        sources: [{ mediaId: media.id, transcriptId: t.id, version: t.version }],
        provider: "anthropic",
        model: "claude-opus-5-5",
        isDemo: false,
        version: 1,
        generatedAt: now,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    // 승인 전
    await expect(review.saveReviewItem(project.id, "drafts.summary")).rejects.toMatchObject({ code: "NOT_APPROVED", status: 409 });
    await expect(review.saveReviewBundle(project.id)).rejects.toBeInstanceOf(AppError);

    // 승인 + 무음 빼기 흔적
    getDb()
      .update(aiDrafts)
      .set({ review: { summary: { reviewed: true, reviewedAt: now }, keyQuotes: { reviewed: false, reviewedAt: null }, questionnaire: { reviewed: false, reviewedAt: null } } })
      .where(eq(aiDrafts.projectId, project.id))
      .run();
    getDb()
      .update(mediaFiles)
      .set({ silenceCache: { "-35": { silences: [{ startMs: 4000, endMs: 6000 }], analyzedAt: now, minDetectMs: 300 } } })
      .where(eq(mediaFiles.id, media.id))
      .run();
    insertExportRow({
      id: newId("ex"),
      projectId: project.id,
      mediaId: media.id,
      format: "xml",
      scope: "cut",
      title: "무음 빼기",
      fileName: "x.xml",
      storagePath: `exports/${project.id}/none.xml`,
      mimeType: "application/xml; charset=utf-8",
      sizeBytes: 0,
      options: { noiseDb: -35, minSilenceMs: 800, paddingMs: 200 },
      sources: [],
      createdAt: now,
    });

    const list = await review.getReviewOverview(project.id);
    expect(Object.fromEntries(list.items.map((i) => [i.id, i.state]))).toEqual({
      "research.report": "missing",
      "script.draft": "missing",
      questionnaire: "missing",
      "preInterview.notes": "missing",
      "drafts.summary": "approved",
      "drafts.keyQuotes": "missing",
      "drafts.questionnaire": "missing",
      "edit.cutList": "missing",
      "edit.shortform": "missing",
      "edit.texts": "missing",
      "subtitles.original": "included",
      "subtitles.cut": "included",
    });
    const saved = await review.saveReviewItem(project.id, "drafts.summary");
    expect(saved).toMatchObject({ scope: "review", format: "md", fileName: "PG 검수_정리_요약.md" });
    const bundle = await review.saveReviewBundle(project.id);
    expect(bundle.itemIds).toEqual(["drafts.summary", "subtitles.original", "subtitles.cut"]);
    const rows = listExportRows(project.id).filter((r) => r.scope === "review");
    expect(rows.map((r) => r.format).sort()).toEqual(["md", "zip"]);
    expect(rows.find((r) => r.format === "zip")!.options).toMatchObject({ reviewItems: bundle.itemIds });
  });
});
