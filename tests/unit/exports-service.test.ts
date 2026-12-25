import fs from "node:fs";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { getDb } from "@/lib/db/client";
import { aiDrafts, exportsTable, qaEntries } from "@/lib/db/schema";
import { getExportAvailability } from "@/lib/exports/repo";
import { createExport, deleteExport, listExports, readExportPreview, type CreateExportInput } from "@/lib/exports/service";
import { createMediaSlot, updateMedia } from "@/lib/media/repo";
import { requireProject, toProjectDTO } from "@/lib/projects/repo";
import { AppError } from "@/lib/server/errors";
import { listRecentEvents } from "@/lib/server/events";
import { newId } from "@/lib/server/ids";
import { resolveDataPath } from "@/lib/server/storage";
import { getTranscriptDTO, saveTranscriptEdits, writeTranscriptFromStt } from "@/lib/transcripts/repo";
import type { DraftContent, DraftReviewState, QaCitation } from "@/lib/types";
import { SAMPLE_SEGMENTS, seedProject } from "./helpers";

async function expectAppError(p: Promise<unknown>, code: string, message?: string, status = 400): Promise<AppError> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(AppError);
    const err = e as AppError;
    expect(err.code).toBe(code);
    expect(err.status).toBe(status);
    if (message) expect(err.message).toContain(message);
    return err;
  }
  throw new Error(`expected AppError ${code}`);
}

const review = (summary = false): DraftReviewState => ({
  summary: { reviewed: summary, reviewedAt: summary ? Date.now() : null },
  keyQuotes: { reviewed: false, reviewedAt: null },
  questionnaire: { reviewed: false, reviewedAt: null },
});

function seedDraft(
  projectId: string,
  mediaId: string,
  opts: { status?: "generating" | "ready" | "failed"; empty?: boolean; isDemo?: boolean; /** 생성 시점에 기록된 근거 전사의 데모 여부 (없으면 예전 형식) */ sourceIsDemo?: boolean } = {},
) {
  const t = getTranscriptDTO(mediaId)!;
  const content: DraftContent = opts.empty
    ? { summary: null, keyQuotes: [], questionnaire: [] }
    : {
        summary: {
          headline: "지역 공방의 온라인 판로를 연 창업 이야기",
          overview: "김대표는 대학 시절 지역 공방들이 판로가 없어 문을 닫는 것을 보고 창업했다.",
          keyPoints: [{ id: "kp1", text: "판로 문제에서 출발", refs: [{ mediaId, segmentId: t.segments[1]!.id, startMs: 4200, endMs: 11800 }] }],
          topics: ["창업 계기"],
        },
        keyQuotes: [{ id: "kq1", quote: "자금보다 사람을 구하는 게 더 어려웠어요.", speaker: "김대표", context: "초기 어려움", refs: [{ mediaId, segmentId: t.segments[3]!.id, startMs: 17500, endMs: 26000 }] }],
        questionnaire: [{ id: "q1", question: "추천받은 분들과는 어떻게 일하나요?", category: "deepen", rationale: "인재 확보", refs: [] }],
      };
  const now = Date.now();
  getDb()
    .insert(aiDrafts)
    .values({
      id: newId("df"),
      projectId,
      status: opts.status ?? "ready",
      content,
      generatedContent: content,
      review: review(true),
      sources: [{ mediaId, transcriptId: t.id, version: t.version, ...(opts.sourceIsDemo === undefined ? {} : { isDemo: opts.sourceIsDemo }) }],
      provider: opts.isDemo ? "demo" : "anthropic",
      model: opts.isDemo ? null : "claude-opus-5-5",
      isDemo: Boolean(opts.isDemo),
      version: 1,
      generatedAt: now,
      createdAt: now,
      updatedAt: now,
    })
    .run();
}

function seedQa(projectId: string, mediaId: string, question: string, status: "completed" | "failed" = "completed", createdAt = Date.now(), sourceIsDemo?: boolean) {
  const t = getTranscriptDTO(mediaId)!;
  const citations: QaCitation[] = [{ mediaId, segmentIds: [t.segments[1]!.id], startMs: 4200, endMs: 11800, citedText: "지역 공방들이 온라인 판로가 없어", label: "interview-1.m4a · 00:04" }];
  getDb()
    .insert(qaEntries)
    .values({
      id: newId("qa"),
      projectId,
      question,
      presetKey: null,
      status,
      answer: status === "completed" ? { blocks: [{ text: "판로 문제가 계기였습니다.", citations }] } : null,
      answerText: status === "completed" ? "판로 문제가 계기였습니다." : null,
      citations: status === "completed" ? citations : [],
      sources: [{ mediaId, transcriptId: t.id, version: t.version, ...(sourceIsDemo === undefined ? {} : { isDemo: sourceIsDemo }) }],
      provider: "anthropic",
      model: "claude-opus-5-5",
      isDemo: false,
      errorCode: status === "failed" ? "LLM_ERROR" : null,
      errorMessage: status === "failed" ? "실패" : null,
      createdAt,
      updatedAt: createdAt,
    })
    .run();
}

const create = (input: Omit<CreateExportInput, "projectId">, projectId: string) => createExport({ projectId, ...input });

describe("내보내기 생성·보관 (S12-F06)", () => {
  it("creates a TXT transcript, stores it under exports/<projectId>/ and records it", async () => {
    const { project, media, transcript } = seedProject({ segments: SAMPLE_SEGMENTS });
    const dto = await create({ scope: "transcript", format: "txt", mediaId: media.id, options: { timestamps: true, speakers: true } }, project.id);

    expect(dto).toMatchObject({
      projectId: project.id,
      mediaId: media.id,
      scope: "transcript",
      format: "txt",
      title: "전사문 · interview-1.m4a",
      fileName: "테스트 인터뷰_전사문_interview-1.txt",
      mimeType: "text/plain; charset=utf-8",
      previewable: true,
      downloadUrl: `/api/exports/${dto.id}`,
      options: { timestamps: true, speakers: true, demo: false },
      sources: [{ mediaId: media.id, transcriptId: transcript!.id, version: 1 }],
    });
    const abs = resolveDataPath(`exports/${project.id}/${dto.id}.txt`);
    const bytes = fs.readFileSync(abs);
    expect(bytes.length).toBe(dto.sizeBytes);
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const text = bytes.toString("utf8");
    expect(text).toContain("[00:04] 김대표: 대학 때부터 지역 공방들이 온라인 판로가 없어 문을 닫는 걸 보고 플랫폼을 만들고 싶었습니다.");
    expect(text).toContain("인터뷰: 테스트 인터뷰");

    // DB 에는 상대 경로만
    const row = getDb().select().from(exportsTable).where(eq(exportsTable.id, dto.id)).get()!;
    expect(row.storagePath).toBe(`exports/${project.id}/${dto.id}.txt`);

    const json = await create({ scope: "transcript", format: "json" }, project.id);
    expect(json.fileName).toBe("테스트 인터뷰_전사문_interview-1.json");
    expect(listExports(project.id).map((e) => e.id)).toEqual([json.id, dto.id]);
    expect(toProjectDTO(requireProject(project.id)).stats.exportCount).toBe(2);
    expect(listRecentEvents(10, project.id).filter((e) => e.type === "export.created")).toHaveLength(2);
  });

  it("reopens a saved text document (preview) and refuses DOCX previews", async () => {
    const { project, media } = seedProject({ segments: SAMPLE_SEGMENTS });
    const srt = await create({ scope: "transcript", format: "srt", mediaId: media.id }, project.id);
    const preview = await readExportPreview(srt.id);
    expect(preview.format).toBe("srt");
    expect(preview.truncated).toBe(false);
    expect(preview.content.startsWith("1\n00:00:00,000 --> 00:00:04,200\n")).toBe(true);
    expect(preview.content).not.toContain("\r");
    expect(preview.content.charCodeAt(0)).not.toBe(0xfeff);

    const docx = await create({ scope: "transcript", format: "docx", mediaId: media.id }, project.id);
    expect(docx.previewable).toBe(false);
    expect(docx.mimeType).toBe("application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    await expectAppError(readExportPreview(docx.id), "PREVIEW_UNSUPPORTED", "DOCX", 409);
    expect(fs.readFileSync(resolveDataPath(`exports/${project.id}/${docx.id}.docx`)).subarray(0, 2).toString()).toBe("PK");
  });

  it("deletes the file and the record", async () => {
    const { project, media } = seedProject({ segments: SAMPLE_SEGMENTS });
    const dto = await create({ scope: "transcript", format: "vtt", mediaId: media.id }, project.id);
    const abs = resolveDataPath(`exports/${project.id}/${dto.id}.vtt`);
    expect(fs.existsSync(abs)).toBe(true);
    await deleteExport(dto.id);
    expect(fs.existsSync(abs)).toBe(false);
    expect(listExports(project.id)).toEqual([]);
    await expectAppError(deleteExport(dto.id), "NOT_FOUND", "내보낸 파일을 찾을 수 없어요", 404);
    expect(listRecentEvents(10, project.id).some((e) => e.type === "export.deleted")).toBe(true);
  });

  it("exports every transcript of the project when no file is chosen", async () => {
    const { project } = seedProject({ segments: SAMPLE_SEGMENTS });
    const slot = createMediaSlot({ projectId: project.id, originalName: "interview-2.m4a", sizeBytes: 10, mimeType: "audio/mp4" });
    updateMedia(slot.id, { status: "ready", durationMs: 60_000 });
    writeTranscriptFromStt({ projectId: project.id, mediaId: slot.id, source: "stt", provider: "test", model: null, language: "ko", isDemo: false, durationMs: 60_000, segments: [{ startMs: 0, endMs: 1000, speaker: null, text: "둘째 파일 문장" }] });
    const all = await create({ scope: "transcript", format: "txt" }, project.id);
    expect(all.title).toBe("전사문 · 녹음 2개 전체");
    expect(all.fileName).toBe("테스트 인터뷰_전사문_전체.txt");
    expect(all.mediaId).toBeNull();
    expect(all.sources).toHaveLength(2);
    const text = fs.readFileSync(resolveDataPath(`exports/${project.id}/${all.id}.txt`), "utf8");
    expect(text).toContain("■ interview-1.m4a");
    expect(text).toContain("■ interview-2.m4a");
    expect(text).toContain("둘째 파일 문장");
    // 자막은 파일 하나를 골라야 한다
    await expectAppError(create({ scope: "transcript", format: "srt" }, project.id), "SUBTITLE_NEEDS_FILE", "녹음을 하나 골라서");
  });

  it("labels demo transcripts in the file name, options and content", async () => {
    const { project } = seedProject();
    const slot = createMediaSlot({ projectId: project.id, originalName: "demo.mp3", sizeBytes: 10, mimeType: "audio/mpeg" });
    updateMedia(slot.id, { status: "ready", durationMs: 30_000 });
    writeTranscriptFromStt({ projectId: project.id, mediaId: slot.id, source: "demo", provider: "demo", model: null, language: "ko", isDemo: true, durationMs: 30_000, segments: [{ startMs: 0, endMs: 2000, speaker: "화자 1", text: "데모 문장입니다." }] });
    const dto = await create({ scope: "transcript", format: "txt", mediaId: slot.id }, project.id);
    expect(dto.fileName).toBe("테스트 인터뷰_전사문_demo_데모.txt");
    expect(dto.options.demo).toBe(true);
    expect(fs.readFileSync(resolveDataPath(`exports/${project.id}/${dto.id}.txt`), "utf8")).toContain("※ [데모]");
    const srt = await create({ scope: "transcript", format: "srt", mediaId: slot.id }, project.id);
    expect((await readExportPreview(srt.id)).content).toContain("[데모] 화자 1: 데모 문장입니다.");
  });
});

describe("검증 — 범위×형식·데이터 유무 (한국어 사유)", () => {
  it("rejects unsupported scope/format combinations", async () => {
    const { project, media } = seedProject({ segments: SAMPLE_SEGMENTS });
    await expectAppError(create({ scope: "transcript", format: "md", mediaId: media.id }, project.id), "BAD_FORMAT", "전사문은 TXT·SRT·VTT·DOCX·JSON 형식으로 내보낼 수 있어요.");
    await expectAppError(create({ scope: "report", format: "txt" }, project.id), "BAD_FORMAT", "정리 보고서는 DOCX·Markdown·JSON");
    await expectAppError(create({ scope: "drafts", format: "srt" }, project.id), "BAD_FORMAT", "정리는");
  });

  it("explains missing data", async () => {
    const { project, media } = seedProject({ segments: SAMPLE_SEGMENTS });
    await expectAppError(create({ scope: "drafts", format: "md" }, project.id), "NO_DRAFT", "아직 정리가 없어요");
    await expectAppError(create({ scope: "qa", format: "md" }, project.id), "NO_QA", "아직 질문하기 기록이 없어요");
    await expectAppError(create({ scope: "report", format: "docx", options: { includeTranscript: false } }, project.id), "EMPTY_REPORT", "보고서에 넣을 내용이 없어요");
    // 전사 전문을 넣으면 보고서를 만들 수 있다 (초안·질의는 '아직 없음'으로 표시)
    const report = await create({ scope: "report", format: "md", options: { includeTranscript: true } }, project.id);
    const md = (await readExportPreview(report.id)).content;
    expect(md).toContain("정리(요약·핵심 발언·다음 질문)를 아직 만들지 않았어요.");
    expect(md).toContain("질문하기 기록이 아직 없어요.");
    expect(md).toContain("## 전사문 전체");

    const noTranscript = seedProject();
    await expectAppError(create({ scope: "transcript", format: "txt", mediaId: noTranscript.media.id }, noTranscript.project.id), "NO_TRANSCRIPT", "이 녹음에는 아직 전사문이 없어요");
    await expectAppError(create({ scope: "transcript", format: "txt" }, noTranscript.project.id), "NO_TRANSCRIPT", "아직 전사문이 없어요");
    // 다른 프로젝트의 파일
    await expectAppError(create({ scope: "transcript", format: "txt", mediaId: media.id }, noTranscript.project.id), "NOT_FOUND", "이 인터뷰에서 녹음을 찾을 수 없어요", 404);
    await expectAppError(create({ scope: "transcript", format: "txt", mediaId: "../../etc" }, project.id), "BAD_ID", undefined, 400);
    await expectAppError(createExport({ projectId: "pj_doesnotexist0000", scope: "transcript", format: "txt" }), "NOT_FOUND", "인터뷰를 찾을 수 없어요", 404);
  });

  it("refuses subtitles when no sentence has a time", async () => {
    const { project, media } = seedProject({ segments: [{ startMs: null, endMs: null, speaker: null, text: "시간 정보가 없는 문장" }] });
    await expectAppError(create({ scope: "transcript", format: "srt", mediaId: media.id }, project.id), "NO_TIMESTAMPS", "문장 시간이 없어 자막을 만들 수 없어요");
    await expectAppError(create({ scope: "transcript", format: "vtt", mediaId: media.id }, project.id), "NO_TIMESTAMPS");
    // TXT 는 가능
    const txt = await create({ scope: "transcript", format: "txt", mediaId: media.id, options: { timestamps: true } }, project.id);
    expect((await readExportPreview(txt.id)).content).toContain("\n시간 정보가 없는 문장");
  });

  it("writes nothing when validation fails", async () => {
    const { project } = seedProject({ segments: SAMPLE_SEGMENTS });
    await expectAppError(create({ scope: "drafts", format: "docx" }, project.id), "NO_DRAFT");
    expect(listExports(project.id)).toEqual([]);
    expect(fs.existsSync(resolveDataPath(`exports/${project.id}`))).toBe(false);
  });
});

describe("AI 초안·근거 질의 내보내기 (ai_drafts·qa_entries 직접 조회)", () => {
  it("exports drafts with review status and the draft's source versions", async () => {
    const { project, media, transcript } = seedProject({ segments: SAMPLE_SEGMENTS });
    seedDraft(project.id, media.id);
    const dto = await create({ scope: "drafts", format: "md" }, project.id);
    expect(dto.title).toBe("정리 · 요약·핵심 발언·다음 질문");
    expect(dto.fileName).toBe("테스트 인터뷰_정리.md");
    expect(dto.sources).toEqual([{ mediaId: media.id, transcriptId: transcript!.id, version: 1 }]);
    const md = (await readExportPreview(dto.id)).content;
    expect(md).toContain("## 요약");
    expect(md).toContain("**검토 상태** · 검토 완료");
    expect(md).toContain("- 판로 문제에서 출발 [00:04]");
    expect(md).toContain("> — **김대표** · [00:17]");
    expect(md).toContain("### 심화 질문 (1)");
    expect(md).not.toContain("다시 만들기 권장");

    // 전사를 고치면 초안이 낡았다고 표시하고, 출처 시간은 현재 시간을 따른다
    const t = getTranscriptDTO(media.id)!;
    saveTranscriptEdits(media.id, { baseVersion: t.version, segments: t.segments.map((s, i) => ({ id: s.id, startMs: i === 1 ? 5000 : s.startMs, endMs: s.endMs, speaker: s.speaker, text: s.text })) });
    const again = (await readExportPreview((await create({ scope: "drafts", format: "md" }, project.id)).id)).content;
    expect(again).toContain("다시 만들기 권장");
    expect(again).toContain("- 판로 문제에서 출발 [00:05]");
  });

  it("explains drafts that are still generating or failed", async () => {
    const a = seedProject({ segments: SAMPLE_SEGMENTS });
    seedDraft(a.project.id, a.media.id, { status: "generating", empty: true });
    await expectAppError(create({ scope: "drafts", format: "md" }, a.project.id), "DRAFT_GENERATING", "정리를 만드는 중이에요");
    const b = seedProject({ segments: SAMPLE_SEGMENTS });
    seedDraft(b.project.id, b.media.id, { status: "failed", empty: true });
    await expectAppError(create({ scope: "drafts", format: "txt" }, b.project.id), "DRAFT_FAILED", "정리를 만들지 못해");
  });

  it("exports only completed Q&A, oldest first, with citations", async () => {
    const { project, media } = seedProject({ segments: SAMPLE_SEGMENTS });
    const t0 = Date.now() - 10_000;
    seedQa(project.id, media.id, "두 번째 질문", "completed", t0 + 2000);
    seedQa(project.id, media.id, "첫 번째 질문", "completed", t0);
    seedQa(project.id, media.id, "실패한 질문", "failed", t0 + 1000);
    const dto = await create({ scope: "qa", format: "md" }, project.id);
    expect(dto.title).toBe("질문하기 기록 · 2건");
    const md = (await readExportPreview(dto.id)).content;
    expect(md.indexOf("### Q1. 첫 번째 질문")).toBeGreaterThan(0);
    expect(md.indexOf("### Q2. 두 번째 질문")).toBeGreaterThan(md.indexOf("### Q1. 첫 번째 질문"));
    expect(md).not.toContain("실패한 질문");
    expect(md).toContain("판로 문제가 계기였습니다.[1]");
    expect(md).toContain("- [1] interview-1.m4a · 00:04 — “지역 공방들이 온라인 판로가 없어”");
  });

  it("builds a DOCX report from drafts + Q&A (+ transcript)", async () => {
    const { project, media } = seedProject({ segments: SAMPLE_SEGMENTS });
    seedDraft(project.id, media.id, { isDemo: true });
    seedQa(project.id, media.id, "창업 계기는?");
    const dto = await create({ scope: "report", format: "docx", options: { includeTranscript: true } }, project.id);
    expect(dto.title).toBe("정리 보고서 · 전사문 전체 포함");
    expect(dto.fileName).toBe("테스트 인터뷰_정리보고서_데모.docx");
    expect(dto.options).toEqual({ includeTranscript: true, timestamps: true, speakers: true, demo: true });
    const buf = fs.readFileSync(resolveDataPath(`exports/${project.id}/${dto.id}.docx`));
    expect(buf.subarray(0, 4).toString("binary")).toBe("PK\u0003\u0004");
    expect(buf.includes(Buffer.from("word/document.xml"))).toBe(true);
  });

  it("reports what can be exported for the UI", () => {
    const { project, media, transcript } = seedProject({ segments: SAMPLE_SEGMENTS });
    expect(getExportAvailability(project.id)).toEqual({
      transcripts: [
        { mediaId: media.id, mediaName: "interview-1.m4a", transcriptId: transcript!.id, version: 1, segmentCount: 5, hasTimestamps: true, isDemo: false, updatedAt: transcript!.updatedAt },
      ],
      draft: null,
      qa: { completed: 0, total: 0, demo: 0 },
    });
    seedDraft(project.id, media.id);
    seedQa(project.id, media.id, "질문");
    seedQa(project.id, media.id, "실패", "failed");
    const a = getExportAvailability(project.id);
    expect(a.draft).toEqual({ status: "ready", hasContent: true, isDemo: false, stale: false, reviewedSections: 1, errorMessage: null });
    expect(a.qa).toEqual({ completed: 1, total: 2, demo: 0 });
  });

  it("treats AI results built from a demo transcript as demo (UI and document agree)", async () => {
    const { project } = seedProject();
    const slot = createMediaSlot({ projectId: project.id, originalName: "demo.mp3", sizeBytes: 10, mimeType: "audio/mpeg" });
    updateMedia(slot.id, { status: "ready", durationMs: 60_000 });
    writeTranscriptFromStt({ projectId: project.id, mediaId: slot.id, source: "demo", provider: "demo", model: null, language: "ko", isDemo: true, durationMs: 60_000, segments: SAMPLE_SEGMENTS });
    seedDraft(project.id, slot.id); // 초안 자체는 실제 AI(데모 아님)
    seedQa(project.id, slot.id, "질문");
    const a = getExportAvailability(project.id);
    expect(a.draft?.isDemo).toBe(true);
    expect(a.qa.demo).toBe(1);
    const dto = await create({ scope: "drafts", format: "md" }, project.id);
    expect(dto.options.demo).toBe(true);
    expect(dto.fileName).toBe("테스트 인터뷰_정리_데모.md");
    expect((await readExportPreview(dto.id)).content).toContain("정리의 근거 전사문(데모)");
  });

  it("keeps the 데모 label of AI results made from a demo transcript after a real re-transcription (recorded basis)", async () => {
    const { project } = seedProject();
    const slot = createMediaSlot({ projectId: project.id, originalName: "demo.mp3", sizeBytes: 10, mimeType: "audio/mpeg" });
    updateMedia(slot.id, { status: "ready", durationMs: 60_000 });
    writeTranscriptFromStt({ projectId: project.id, mediaId: slot.id, source: "demo", provider: "demo", model: "demo", language: "ko", isDemo: true, durationMs: 60_000, segments: SAMPLE_SEGMENTS });
    // 실제 AI 가 데모 전사(v1)를 근거로 만든 초안·질의 — 생성 시점에 근거의 데모 여부가 기록된다
    seedDraft(project.id, slot.id, { sourceIsDemo: true });
    seedQa(project.id, slot.id, "질문", "completed", Date.now(), true);
    // 같은 파일을 실제 STT 로 다시 전사 → 전사본은 v2, 데모 아님 (초안은 '다시 생성 권장')
    writeTranscriptFromStt({ projectId: project.id, mediaId: slot.id, source: "stt", provider: "openai", model: "whisper-1", language: "ko", isDemo: false, durationMs: 60_000, segments: SAMPLE_SEGMENTS });

    const a = getExportAvailability(project.id);
    expect(a.transcripts[0]!.isDemo).toBe(false);
    expect(a.draft).toMatchObject({ isDemo: true, stale: true });
    expect(a.qa.demo).toBe(1);

    const dto = await create({ scope: "drafts", format: "md" }, project.id);
    expect(dto.options.demo).toBe(true);
    expect(dto.fileName).toBe("테스트 인터뷰_정리_데모.md");
    const md = (await readExportPreview(dto.id)).content;
    expect(md).toContain("# 테스트 인터뷰 — 정리 (데모)");
    expect(md).toContain("정리의 근거 전사문(데모)");
    expect(md).toContain("## 요약 (데모)");
    expect(md).toContain("다시 만들기 권장");

    const qa = await create({ scope: "qa", format: "md" }, project.id);
    expect(qa.options.demo).toBe(true);
    const qaMd = (await readExportPreview(qa.id)).content;
    expect(qaMd).toContain("질문하기의 근거 전사문(데모)");
    expect(qaMd).toContain("### Q1. 질문 (데모)");
    // 보관 문서의 근거에는 버전만 남는다
    expect(qa.sources).toEqual([{ mediaId: slot.id, transcriptId: a.transcripts[0]!.transcriptId, version: 1 }]);
  });

  it("does not label a real-transcript result as 데모 after a later demo re-transcription", async () => {
    const { project, media } = seedProject({ segments: SAMPLE_SEGMENTS });
    seedDraft(project.id, media.id, { sourceIsDemo: false });
    seedQa(project.id, media.id, "질문", "completed", Date.now(), false);
    writeTranscriptFromStt({ projectId: project.id, mediaId: media.id, source: "demo", provider: "demo", model: "demo", language: "ko", isDemo: true, durationMs: 120_000, segments: SAMPLE_SEGMENTS });
    const a = getExportAvailability(project.id);
    expect(a.draft?.isDemo).toBe(false);
    expect(a.qa.demo).toBe(0);
    const dto = await create({ scope: "drafts", format: "md" }, project.id);
    expect(dto.options.demo).toBe(false);
    expect(dto.fileName).toBe("테스트 인터뷰_정리.md");
    // 전사 전문을 넣으면 그 전사본(지금 데모)만 데모로 표시된다
    const report = await create({ scope: "report", format: "md", options: { includeTranscript: true } }, project.id);
    const md = (await readExportPreview(report.id)).content;
    expect(md).toContain("| 데모 | 포함 — 전사문(interview-1.m4a) |");
    expect(md).not.toContain("정리의 근거 전사문(데모)");
    expect(md).toContain("## 요약\n");
  });

  it("writes STT display names (not internal ids or language codes) in document headers", async () => {
    const { enqueueJob, completeJob } = await import("@/lib/jobs/queue");
    const { project } = seedProject();
    const slot = createMediaSlot({ projectId: project.id, originalName: "server.mp3", sizeBytes: 10, mimeType: "audio/mpeg" });
    updateMedia(slot.id, { status: "ready", durationMs: 60_000 });
    writeTranscriptFromStt({ projectId: project.id, mediaId: slot.id, source: "stt", provider: "openai", model: "whisper-large-v3-turbo", language: "ko", isDemo: false, durationMs: 60_000, segments: SAMPLE_SEGMENTS });
    // 전사 당시 서버 STT 의 표시 이름이 작업 결과에 기록되어 있으면 그 이름을 쓴다
    const job = enqueueJob({ type: "transcribe", projectId: project.id, mediaId: slot.id, provider: "openai", payload: {} });
    completeJob(job.id, { provider: "openai", label: "Groq Whisper", model: "whisper-large-v3-turbo" });
    const txt = fs.readFileSync(resolveDataPath(`exports/${project.id}/${(await create({ scope: "transcript", format: "txt", mediaId: slot.id }, project.id)).id}.txt`), "utf8");
    expect(txt).toContain("전사문: v1 · 문장 5개 · Groq Whisper · whisper-large-v3-turbo · 한국어");
    expect(txt).not.toContain("openai");

    const demo = createMediaSlot({ projectId: project.id, originalName: "demo.mp3", sizeBytes: 10, mimeType: "audio/mpeg" });
    updateMedia(demo.id, { status: "ready", durationMs: 60_000 });
    writeTranscriptFromStt({ projectId: project.id, mediaId: demo.id, source: "demo", provider: "demo", model: "demo", language: "ko", isDemo: true, durationMs: 60_000, segments: SAMPLE_SEGMENTS.slice(0, 2) });
    const demoTxt = (await readExportPreview((await create({ scope: "transcript", format: "txt", mediaId: demo.id }, project.id)).id)).content;
    expect(demoTxt).toContain("전사문: v1 · 문장 2개 · 데모 받아쓰기 · 한국어");
    expect(demoTxt).not.toContain("demo · demo");
  });
});
