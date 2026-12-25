import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

/**
 * 로컬 Postgres 가 STUDIO_PG_URL 로 열려 있을 때만 실행한다.
 * `npm test` 는 이 변수를 넣지 않으므로 건너뛴다.
 */
const url = process.env.STUDIO_PG_URL;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "studio-pg-"));

describe.skipIf(!url)("Postgres 드라이버 왕복", () => {
  afterAll(async () => {
    const { closeDbForTests } = await import("@/lib/db/client");
    closeDbForTests();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("프로젝트·전사 수정·데모 초안·근거 질의·TXT 보관을 저장한다", async () => {
    process.env.DATABASE_URL = url;
    process.env.DATA_DIR = dir;
    process.env.STT_DEMO_DELAY_MS = "0";
    process.env.JOB_WORKER_ENABLED = "false";
    const { resetConfigForTests } = await import("@/lib/server/config");
    resetConfigForTests();
    const { closeDbForTests } = await import("@/lib/db/client");
    closeDbForTests();

    const { getSqlite } = await import("@/lib/db/client");
    getSqlite().exec("TRUNCATE projects CASCADE");

    const { createProject } = await import("@/lib/projects/repo");
    const { createMediaSlot, updateMedia } = await import("@/lib/media/repo");
    const { writeTranscriptFromStt, getTranscriptDTO, saveTranscriptEdits } = await import("@/lib/transcripts/repo");
    const { mediaDir, ensureDirFor } = await import("@/lib/server/storage");
    const { startDraftGeneration } = await import("@/lib/ai/repo");
    const { askQuestion } = await import("@/lib/ai/repo");
    const { draftsHandler } = await import("@/lib/ai/drafts-job");
    const { qaHandler } = await import("@/lib/ai/qa-job");
    const { claimNextJob, completeJob } = await import("@/lib/jobs/queue");
    const { createExport } = await import("@/lib/exports/service");
    const { readExportPreview } = await import("@/lib/exports/service");

    const project = createProject({ title: "Postgres 왕복", interviewee: "김인터뷰" });
    const slot = createMediaSlot({ projectId: project.id, originalName: "talk.mp3", sizeBytes: 128, mimeType: "audio/mpeg" });
    const rel = `${mediaDir(project.id, slot.id)}/audio.mp3`;
    await fs.promises.writeFile(await ensureDirFor(rel), Buffer.from("not-audio"));
    const media = updateMedia(slot.id, { status: "ready", durationMs: 12_000, audioPath: rel, kind: "audio", storagePath: rel });
    writeTranscriptFromStt({
      projectId: project.id,
      mediaId: media.id,
      source: "demo",
      provider: "demo",
      model: "demo",
      language: "ko",
      isDemo: true,
      durationMs: 12_000,
      segments: [
        { startMs: 0, endMs: 4000, speaker: "인터뷰어", text: "처음 질문입니다." },
        { startMs: 4000, endMs: 9000, speaker: "김인터뷰", text: "공방에서 시작했습니다." },
      ],
    });

    const saved = saveTranscriptEdits(media.id, {
      baseVersion: 1,
      segments: [
        { id: getTranscriptDTO(media.id)!.segments[0]!.id, startMs: 100, endMs: 3500, speaker: "인터뷰어", text: "시간을 고친 질문입니다." },
        { id: getTranscriptDTO(media.id)!.segments[1]!.id, startMs: 3500, endMs: 9000, speaker: "김인터뷰", text: "공방에서 시작했습니다." },
      ],
    });
    expect(saved.version).toBe(2);
    const again = getTranscriptDTO(media.id)!;
    expect(again.segments[0]).toMatchObject({ text: "시간을 고친 질문입니다.", startMs: 100, endMs: 3500 });
    expect(again.isDemo).toBe(true);

    const draft = startDraftGeneration(project.id, { sections: ["summary", "keyQuotes", "questionnaire"] });
    expect(draft.isDemo).toBe(true);
    const draftJob = claimNextJob("ai_drafts");
    expect(draftJob?.projectId).toBe(project.id);
    await draftsHandler.run({ job: draftJob!, signal: AbortSignal.timeout(30_000), progress() {}, setExternalId() {} });
    completeJob(draftJob!.id, { ok: true });

    const qa = askQuestion(project.id, { question: "어디서 시작했나요?" });
    expect(qa.entry.isDemo).toBe(true);
    const qaJob = claimNextJob("qa");
    expect(qaJob?.projectId).toBe(project.id);
    await qaHandler.run({ job: qaJob!, signal: AbortSignal.timeout(30_000), progress() {}, setExternalId() {} });
    completeJob(qaJob!.id, { ok: true });

    const exported = await createExport({ projectId: project.id, scope: "transcript", format: "txt", mediaId: media.id });
    const preview = await readExportPreview(exported.id);
    expect(preview.content).toContain("시간을 고친 질문입니다.");
    expect(preview.content).toContain("데모");

    // 촬영본 편집(media_edits): 처음 만들기(충돌 무시) · version 지킴 갱신 · 승인 · 데모 AI 작업
    const { updateEditLines, setEditApproval, ensureEditRow, getEditApproval } = await import("@/lib/media/edit/repo");
    const { startEditAi, getEditState } = await import("@/lib/media/edit/service");
    const { editAiHandler } = await import("@/lib/media/edit/ai-job");
    const first = ensureEditRow(media);
    expect(ensureEditRow(media).id).toBe(first.id);
    const ids = getEditState(media.id).edit.lines.map((l) => l.id);
    const marked = updateEditLines(media.id, { changes: [{ id: ids[0]!, cut: true }] });
    expect(marked.version).toBe(2);
    const approved = setEditApproval(media.id, { key: "cut", approved: true, version: marked.version });
    expect(approved.approvals.cut).toBeGreaterThan(0);
    startEditAi(media.id, "scripts");
    const editJob = claimNextJob("edit_ai");
    await editAiHandler.run({ job: editJob!, signal: AbortSignal.timeout(30_000), progress() {}, setExternalId() {} });
    completeJob(editJob!.id, { ok: true });
    expect(getEditState(media.id).edit.scripts?.blog).toContain("[데모]");
    expect(getEditApproval(project.id)[0]).toMatchObject({ mediaId: media.id, cutLines: 1, hasScripts: true });
  });
});
