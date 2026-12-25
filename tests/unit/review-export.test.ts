import fs from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { unzipSync } from "fflate";
import { eq } from "drizzle-orm";

vi.mock("next/server", () => ({ connection: async () => undefined }));

import { GET as listRoute } from "@/app/api/projects/[projectId]/review/route";
import { POST as exportRoute } from "@/app/api/projects/[projectId]/review/export/route";
import { POST as zipRoute } from "@/app/api/projects/[projectId]/review/zip/route";
import { getDb } from "@/lib/db/client";
import { aiDrafts, exportsTable, mediaFiles } from "@/lib/db/schema";
import { insertExportRow } from "@/lib/exports/repo";
import { listApprovedQuotesForVisuals, listReviewItems, registerReviewItem, reviewItems, saveReviewBundle, unregisterReviewItem, type ReviewItem } from "@/lib/review";
import type { ReviewCopyResponse, ReviewListResponse, ReviewZipResponse } from "@/lib/review/catalog";
import { newId } from "@/lib/server/ids";
import { resolveDataPath } from "@/lib/server/storage";
import { getTranscriptDTO } from "@/lib/transcripts/repo";
import type { DraftContent, DraftSection, ExportDTO } from "@/lib/types";
import { SAMPLE_SEGMENTS, seedProject } from "./helpers";

const p = (projectId: string) => ({ params: Promise.resolve({ projectId }) });
const post = (body?: unknown) =>
  new Request("http://127.0.0.1/api/review", { method: "POST", headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });

async function call<T>(res: Promise<Response>): Promise<{ status: number; json: T & { error?: { code: string; message: string } } }> {
  const r = await res;
  return { status: r.status, json: (await r.json()) as T & { error?: { code: string; message: string } } };
}

const list = (projectId: string) => call<ReviewListResponse>(listRoute(new Request("http://127.0.0.1/api/review"), p(projectId)));
const save = (projectId: string, itemId: string) => call<{ export: ExportDTO }>(exportRoute(post({ itemId }), p(projectId)));
const copy = (projectId: string, itemId: string) => call<ReviewCopyResponse>(exportRoute(post({ itemId, mode: "copy" }), p(projectId)));
const zip = (projectId: string) => call<ReviewZipResponse>(zipRoute(post(), p(projectId)));

function seedDraft(projectId: string, mediaId: string) {
  const t = getTranscriptDTO(mediaId)!;
  const content: DraftContent = {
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
      status: "ready",
      content,
      generatedContent: content,
      review: { summary: { reviewed: false, reviewedAt: null }, keyQuotes: { reviewed: false, reviewedAt: null }, questionnaire: { reviewed: false, reviewedAt: null } },
      sources: [{ mediaId, transcriptId: t.id, version: t.version }],
      provider: "anthropic",
      model: "claude-opus-5-5",
      isDemo: false,
      version: 1,
      generatedAt: now,
      createdAt: now,
      updatedAt: now,
    })
    .run();
}

function approve(projectId: string, section: DraftSection, at = Date.now()) {
  const row = getDb().select().from(aiDrafts).where(eq(aiDrafts.projectId, projectId)).get()!;
  const review = { ...(row.review as Record<DraftSection, { reviewed: boolean; reviewedAt: number | null }>), [section]: { reviewed: true, reviewedAt: at } };
  getDb().update(aiDrafts).set({ review }).where(eq(aiDrafts.projectId, projectId)).run();
}

/** 무음 빼기를 한 것처럼: 컷 결과물 행(설정) + 저장한 무음 분석 — ffmpeg 없이 */
function seedCut(projectId: string, mediaId: string) {
  getDb()
    .update(mediaFiles)
    .set({ silenceCache: { "-35": { silences: [{ startMs: 11_800, endMs: 13_800 }], analyzedAt: Date.now(), minDetectMs: 300 } } })
    .where(eq(mediaFiles.id, mediaId))
    .run();
  insertExportRow({
    id: newId("ex"),
    projectId,
    mediaId,
    format: "xml",
    scope: "cut",
    title: "무음 빼기 · interview-1.m4a",
    fileName: "x_무음뺌_interview-1.xml",
    storagePath: `exports/${projectId}/none.xml`,
    mimeType: "application/xml; charset=utf-8",
    sizeBytes: 0,
    options: { noiseDb: -35, minSilenceMs: 800, paddingMs: 200, removedMs: 1600, keptMs: 118_400, cutCount: 1 },
    sources: [],
    createdAt: Date.now(),
  });
}

function reviewRows(projectId: string) {
  return getDb().select().from(exportsTable).where(eq(exportsTable.projectId, projectId)).all().filter((r) => r.scope === "review");
}

/** ZIP 중앙 디렉터리의 이름·UTF-8 표시(0x800) */
function zipNames(buf: Buffer): Array<{ name: string; utf8: boolean }> {
  let eocd = buf.length - 22;
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  const out: Array<{ name: string; utf8: boolean }> = [];
  for (let i = 0; i < count; i++) {
    const flags = buf.readUInt16LE(off + 8);
    const n = buf.readUInt16LE(off + 28);
    const e = buf.readUInt16LE(off + 30);
    const c = buf.readUInt16LE(off + 32);
    out.push({ name: buf.subarray(off + 46, off + 46 + n).toString("utf8"), utf8: (flags & 0x800) === 0x800 });
    off += 46 + n + e + c;
  }
  return out;
}

describe("검수·내보내기 등록부", () => {
  it("순서(order → 등록 순), 같은 id 는 바꾸기, 잘못된 id 는 거절, 상태 읽기 실패는 그 항목만 '아직 없음'", async () => {
    const { project } = seedProject({ title: "등록부 시험", segments: SAMPLE_SEGMENTS });
    const base: Omit<ReviewItem, "id" | "order" | "getApproval"> = { label: "시험", format: "md", group: "시험", render: () => ({ fileName: "a.md", mime: "text/markdown", body: "a" }) };
    registerReviewItem({ ...base, id: "test.b", order: 1, getApproval: () => ({ approved: true, approvedAt: 1 }) });
    registerReviewItem({ ...base, id: "test.a", order: 1, getApproval: () => null });
    registerReviewItem({ ...base, id: "test.c", order: 0, kind: "include", getApproval: () => ({ approved: true, approvedAt: null }) });
    registerReviewItem({ ...base, id: "test.d", order: 2, getApproval: () => ({ approved: false, approvedAt: null, reason: "아직이에요" }) });
    registerReviewItem({
      ...base,
      id: "test.e",
      order: 3,
      getApproval: () => {
        throw new Error("db down");
      },
    });
    try {
      const ids = reviewItems().map((i) => i.id);
      expect(ids.filter((id) => id.startsWith("test."))).toEqual(["test.c", "test.b", "test.a", "test.d", "test.e"]);
      // 기본 항목은 준비 4개(리서치 리포트 · 원고 · 질문지 자리 · 사전 인터뷰 노트) → 정리 3개 → 촬영본 편집 3개 → 자막 2개 순서
      expect(ids.filter((id) => !id.startsWith("test."))).toEqual(["research.report", "script.draft", "questionnaire", "preInterview.notes", "drafts.summary", "drafts.keyQuotes", "drafts.questionnaire", "edit.cutList", "edit.shortform", "edit.texts", "subtitles.original", "subtitles.cut"]);

      const states = Object.fromEntries((await listReviewItems(project.id)).map((e) => [e.item.id, { state: e.state, exportable: e.exportable, problem: e.problem }]));
      expect(states["test.a"]).toEqual({ state: "missing", exportable: false, problem: null });
      expect(states["test.b"]).toEqual({ state: "approved", exportable: true, problem: null });
      expect(states["test.c"]).toEqual({ state: "included", exportable: true, problem: null });
      expect(states["test.d"]).toEqual({ state: "pending", exportable: false, problem: null });
      expect(states["test.e"]!.state).toBe("missing");
      expect(states["test.e"]!.problem).toContain("상태를 읽지 못했어요");

      // 같은 id 로 다시 등록하면 앞의 정의를 바꾼다 (자리는 유지, 순서는 새 order)
      registerReviewItem({ ...base, id: "test.a", label: "바뀐 항목", order: 9, getApproval: () => null });
      expect(reviewItems().find((i) => i.id === "test.a")!.label).toBe("바뀐 항목");
      expect(reviewItems().filter((i) => i.id === "test.a")).toHaveLength(1);
      expect(() => registerReviewItem({ ...base, id: "Bad Id", order: 0, getApproval: () => null })).toThrow();
    } finally {
      for (const id of ["test.a", "test.b", "test.c", "test.d", "test.e"]) unregisterReviewItem(id);
    }
  });
});

describe("검수·내보내기 (정리·자막)", () => {
  it("승인 전: 목록은 '승인 전'·사유·승인하는 곳, 저장·복사·묶음은 API 에서도 409 이고 파일을 만들지 않는다", async () => {
    const { project, media } = seedProject({ title: "승인 전 시험", segments: SAMPLE_SEGMENTS });
    seedDraft(project.id, media.id);

    const res = await list(project.id);
    expect(res.status).toBe(200);
    expect(res.json.notice).toBe("각 단계에서 승인한 결과만 내보낼 수 있습니다. 게시는 담당자가 직접 합니다.");
    const byId = Object.fromEntries(res.json.items.map((i) => [i.id, i]));
    for (const id of ["drafts.summary", "drafts.keyQuotes", "drafts.questionnaire"]) {
      expect(byId[id]).toMatchObject({ state: "pending", exportable: false, format: "md", group: "정리", place: { tab: "drafts", label: "정리 탭에서 승인하기" } });
      expect(byId[id]!.reason).toContain("검토 완료");
    }
    expect(byId["subtitles.original"]).toMatchObject({ state: "included", exportable: true, kind: "include", format: "srt", note: "interview-1.m4a 기준" });
    expect(byId["subtitles.cut"]).toMatchObject({ state: "missing", exportable: false });
    expect(res.json.bundle).toMatchObject({ ready: false, approvedCount: 0, includedCount: 1 });
    expect(res.json.bundle.reason).toContain("승인한 결과가 아직 없어요");

    const blocked = await save(project.id, "drafts.summary");
    expect(blocked.status).toBe(409);
    expect(blocked.json.error?.code).toBe("NOT_APPROVED");
    expect(blocked.json.error?.message).toContain("'요약' 항목은 아직 승인 전이에요");
    expect((await copy(project.id, "drafts.keyQuotes")).json.error?.code).toBe("NOT_APPROVED");
    const noZip = await zip(project.id);
    expect(noZip.status).toBe(409);
    expect(noZip.json.error?.code).toBe("NOTHING_APPROVED");
    expect((await save(project.id, "subtitles.cut")).json.error?.code).toBe("REVIEW_ITEM_EMPTY");
    const unknown = await save(project.id, "unregistered.example");
    expect(unknown.status).toBe(404);
    expect(unknown.json.error?.code).toBe("REVIEW_ITEM_NOT_FOUND");
    expect(reviewRows(project.id)).toHaveLength(0);
    expect(listApprovedQuotesForVisuals(project.id)).toEqual([]);
  });

  it("승인 후: 구역 하나만 담은 .md 를 저장(내보낸 파일 목록·디스크)·복사하고, 원본 자막은 승인 없이 저장한다", async () => {
    const { project, media } = seedProject({ title: "승인 후 시험", segments: SAMPLE_SEGMENTS });
    seedDraft(project.id, media.id);
    const at = Date.UTC(2026, 11, 23, 5, 0);
    approve(project.id, "summary", at);

    const res = await list(project.id);
    const summary = res.json.items.find((i) => i.id === "drafts.summary")!;
    expect(summary).toMatchObject({ state: "approved", exportable: true, approvedAt: at, reason: null, copyable: true });
    expect(res.json.items.find((i) => i.id === "drafts.keyQuotes")!.state).toBe("pending");
    expect(res.json.bundle).toMatchObject({ ready: true, approvedCount: 1, includedCount: 1 });

    const saved = await save(project.id, "drafts.summary");
    expect(saved.status).toBe(201);
    const exp = saved.json.export;
    expect(exp).toMatchObject({ scope: "review", format: "md", fileName: "승인 후 시험_정리_요약.md", title: "검수 · 요약" });
    const row = reviewRows(project.id)[0]!;
    expect(row.options).toMatchObject({ reviewItem: "drafts.summary", kind: "approval", approvedAt: at });
    const md = fs.readFileSync(resolveDataPath(row.storagePath), "utf8");
    expect(md).toContain("# 승인 후 시험 — 정리 · 요약");
    expect(md).toContain("## 요약");
    expect(md).toContain("지역 공방의 온라인 판로를 연 창업 이야기");
    expect(md).not.toContain("## 핵심 발언");
    expect(md).not.toContain("## 다음 질문");
    expect(md).toContain("정리 · 요약");

    const copied = await copy(project.id, "drafts.summary");
    expect(copied.status).toBe(200);
    expect(copied.json.fileName).toBe("승인 후 시험_정리_요약.md");
    expect(copied.json.text.startsWith("﻿")).toBe(false);
    expect(copied.json.text).toContain("## 요약");

    const srt = await save(project.id, "subtitles.original");
    expect(srt.status).toBe(201);
    expect(srt.json.export).toMatchObject({ scope: "review", format: "srt", fileName: "승인 후 시험_전사문_interview-1.srt", mediaId: media.id });
    const srtText = (await copy(project.id, "subtitles.original")).json.text;
    expect(srtText).toContain("00:00:04,200 --> 00:00:11,800");

    // 핵심 발언을 승인하면 비주얼 쪽이 읽을 수 있다
    expect(listApprovedQuotesForVisuals(project.id)).toEqual([]);
    approve(project.id, "keyQuotes", at);
    expect(listApprovedQuotesForVisuals(project.id)).toEqual([
      expect.objectContaining({ id: "kq1", quote: "자금보다 사람을 구하는 게 더 어려웠어요.", speaker: "김대표", approvedAt: at, isDemo: false }),
    ]);
    expect((await list(project.id)).json.items.find((i) => i.id === "drafts.keyQuotes")).toMatchObject({ state: "approved", visuals: true });
  });

  it("컷 반영 자막: 마지막 무음 빼기 설정과 저장한 무음 분석으로 시간을 옮긴다 (ffmpeg 없이)", async () => {
    const { project, media } = seedProject({ title: "컷 반영 시험", segments: SAMPLE_SEGMENTS });
    seedCut(project.id, media.id);
    const cut = (await list(project.id)).json.items.find((i) => i.id === "subtitles.cut")!;
    expect(cut).toMatchObject({ state: "included", exportable: true, format: "srt" });
    expect(cut.note).toBe("무음 빼기 설정 기준 (최소 무음 0.8초 · 여백 0.2초) · interview-1.m4a");

    const text = (await copy(project.id, "subtitles.cut")).json.text;
    // 11.8~13.8초 무음에서 앞뒤 0.2초를 남기고 1.6초를 뺐다 → 17.5초 문장은 15.9초로
    expect(text).toContain("00:00:00,000 --> 00:00:04,200");
    expect(text).toContain("00:00:15,900 --> 00:00:24,400");
    const saved = await save(project.id, "subtitles.cut");
    expect(saved.json.export.fileName).toBe("컷 반영 시험_무음뺌_interview-1.srt");
  });

  it("전체 묶음: 승인한 항목 + 자막 2종만 담고(이름 NFC·UTF-8 표시), 인터뷰이름_전체묶음_YYMMDD.zip 으로 내보낸 파일에 남는다", async () => {
    const title = "김대표 인터뷰".normalize("NFD");
    const { project, media } = seedProject({ title, segments: SAMPLE_SEGMENTS });
    seedDraft(project.id, media.id);
    seedCut(project.id, media.id);
    approve(project.id, "summary");
    approve(project.id, "questionnaire");

    const now = Date.UTC(2026, 11, 23, 15, 30); // 한국 시간 12-24
    const r = await saveReviewBundle(project.id, now);
    expect(r.export).toMatchObject({ scope: "review", format: "zip", fileName: "김대표 인터뷰_전체묶음_261224.zip", mimeType: "application/zip" });
    expect(r.itemIds).toEqual(["drafts.summary", "drafts.questionnaire", "subtitles.original", "subtitles.cut"]);
    expect(r.skipped).toEqual([]);

    const row = reviewRows(project.id).find((x) => x.format === "zip")!;
    const buf = fs.readFileSync(resolveDataPath(row.storagePath));
    const names = zipNames(buf);
    expect(names.map((n) => n.name)).toEqual(["김대표 인터뷰_정리_요약.md", "김대표 인터뷰_정리_다음질문.md", "김대표 인터뷰_전사문_interview-1.srt", "김대표 인터뷰_무음뺌_interview-1.srt"]);
    for (const n of names) {
      expect(n.utf8).toBe(true);
      expect(n.name).toBe(n.name.normalize("NFC"));
    }
    const files = unzipSync(new Uint8Array(buf));
    const summary = new TextDecoder().decode(files["김대표 인터뷰_정리_요약.md"]);
    expect(summary).toContain("## 요약");
    expect(Object.keys(files).some((n) => n.includes("핵심발언"))).toBe(false);
    expect(new TextDecoder().decode(files["김대표 인터뷰_무음뺌_interview-1.srt"])).toContain("00:00:15,900 --> 00:00:24,400");

    // API 로도 같은 결과 (201) — 목록의 묶음 이름과 같은 규칙
    const viaApi = await zip(project.id);
    expect(viaApi.status).toBe(201);
    expect(viaApi.json.export.fileName).toMatch(/^김대표 인터뷰_전체묶음_\d{6}\.zip$/);
    expect((await list(project.id)).json.bundle.fileName).toBe(viaApi.json.export.fileName);
  });

  it("함께 담기 항목이 만들어지지 않으면 묶음에서 빼고 알린다 — 승인한 항목은 그대로", async () => {
    const { project, media } = seedProject({ title: "건너뛰기 시험", segments: SAMPLE_SEGMENTS });
    seedDraft(project.id, media.id);
    approve(project.id, "summary");
    registerReviewItem({
      id: "test.broken",
      label: "깨진 자막",
      format: "srt",
      group: "자막",
      order: 999,
      kind: "include",
      getApproval: () => ({ approved: true, approvedAt: null }),
      render: () => {
        throw new (class extends Error {})("boom");
      },
    });
    try {
      // AppError 가 아닌 실패는 숨기지 않는다
      await expect(saveReviewBundle(project.id)).rejects.toThrow("boom");
    } finally {
      unregisterReviewItem("test.broken");
    }
    const { AppError } = await import("@/lib/server/errors");
    registerReviewItem({
      id: "test.broken",
      label: "깨진 자막",
      format: "srt",
      group: "자막",
      order: 999,
      kind: "include",
      getApproval: () => ({ approved: true, approvedAt: null }),
      render: () => {
        throw new AppError("NO_CUES_AFTER_CUT", "남는 자막 문장이 없어요.", { status: 400 });
      },
    });
    try {
      const r = await saveReviewBundle(project.id);
      expect(r.itemIds).toEqual(["drafts.summary", "subtitles.original"]);
      expect(r.skipped).toEqual([{ id: "test.broken", label: "깨진 자막", reason: "남는 자막 문장이 없어요." }]);
    } finally {
      unregisterReviewItem("test.broken");
    }
  });
});
