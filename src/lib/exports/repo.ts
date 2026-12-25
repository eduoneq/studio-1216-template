import "server-only";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { basedOnDemoSources } from "@/lib/ai/shared";
import { getDb, getSqlite } from "@/lib/db/client";
import { aiDrafts, exportsTable, jobs, qaEntries, type ExportRow, type ProjectRow } from "@/lib/db/schema";
import { getConfig } from "@/lib/server/config";
import { AppError } from "@/lib/server/errors";
import { areSourcesStale, loadProjectTranscripts, type LoadedTranscript } from "@/lib/transcripts/repo";
import type { ExportDTO, ExportScope } from "@/lib/types";
import { EXPORT_FORMAT_INFO, type ExportAvailability, type ExportAvailableTranscript } from "./catalog";
import {
  DRAFT_SECTIONS,
  cleanText,
  isDraftContentEmpty,
  normalizeAnswer,
  normalizeCitations,
  normalizeDraftContent,
  normalizeReview,
  normalizeSources,
  type ExportContext,
  type ExportDraft,
  type ExportQaEntry,
  type ExportTranscript,
} from "./model";
import { resolveTimeZone } from "./time";
import { loadResearchForExport, researchAvailability } from "@/lib/research/repo";

/**
 * S12-F06 보관 문서(exports) 저장소 + 내보내기 데이터 수집.
 * AI 초안·근거 질의는 다른 기능이 만든 표(ai_drafts·qa_entries)를 직접 읽고, 아직 없으면 null/빈 목록으로 다룬다.
 */

export function toExportDTO(row: ExportRow): ExportDTO {
  return {
    id: row.id,
    projectId: row.projectId,
    mediaId: row.mediaId,
    format: row.format,
    scope: row.scope,
    title: row.title,
    fileName: row.fileName,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    options: row.options ?? {},
    sources: row.sources ?? [],
    createdAt: row.createdAt,
    downloadUrl: `/api/exports/${row.id}`,
    previewable: EXPORT_FORMAT_INFO[row.format]?.previewable ?? false,
  };
}

/** 최신순 */
export function listExportRows(projectId: string): ExportRow[] {
  return getDb().select().from(exportsTable).where(eq(exportsTable.projectId, projectId)).orderBy(desc(exportsTable.createdAt), sql`rowid DESC`).all();
}

export function getExportRow(id: string): ExportRow | undefined {
  return getDb().select().from(exportsTable).where(eq(exportsTable.id, id)).get();
}

export function requireExportRow(id: string): ExportRow {
  const row = getExportRow(id);
  if (!row) throw new AppError("NOT_FOUND", "내보낸 파일을 찾을 수 없어요. 이미 지웠을 수 있어요.", { status: 404 });
  return row;
}

export function insertExportRow(row: ExportRow): void {
  getDb().insert(exportsTable).values(row).run();
}

export function deleteExportRow(id: string): void {
  getDb().delete(exportsTable).where(eq(exportsTable.id, id)).run();
}

// ───────────────────────── 데이터 수집 ─────────────────────────

/**
 * 서버 STT(openai)로 만든 전사본의 표시 이름(STT_LABEL) — 전사 작업 결과에 기록된 당시 이름, 없으면 현재 설정.
 * (문서에는 내부 id "openai" 대신 파일·전사 탭과 같은 이름이 들어간다)
 */
function sttLabelFor(l: LoadedTranscript): string | null {
  if (l.transcript.provider !== "openai") return null;
  const job = getDb()
    .select({ result: jobs.result })
    .from(jobs)
    .where(and(eq(jobs.type, "transcribe"), eq(jobs.mediaId, l.media.id), eq(jobs.status, "completed")))
    .orderBy(desc(jobs.createdAt))
    .limit(1)
    .get();
  const label = (job?.result as { label?: unknown } | null | undefined)?.label;
  return typeof label === "string" && label.trim() ? label.trim() : getConfig().stt.openai.label;
}

function toExportTranscript(l: LoadedTranscript): ExportTranscript {
  return {
    mediaId: l.media.id,
    mediaName: l.media.originalName,
    durationMs: l.transcript.durationMs ?? l.media.durationMs,
    transcriptId: l.transcript.id,
    version: l.transcript.version,
    source: l.transcript.source,
    provider: l.transcript.provider,
    model: l.transcript.model,
    sttLabel: sttLabelFor(l),
    language: l.transcript.language,
    isDemo: l.transcript.isDemo,
    hasTimestamps: l.segments.some((s) => s.startMs !== null),
    updatedAt: l.transcript.updatedAt,
    segments: l.segments.map((s) => ({
      id: s.id,
      idx: s.idx,
      startMs: s.startMs,
      endMs: s.endMs,
      speaker: s.speaker,
      text: cleanText(s.text).replace(/\s+/g, " ").trim(),
      edited: s.edited,
    })),
  };
}

function readDraftRow(projectId: string) {
  try {
    return getDb().select().from(aiDrafts).where(eq(aiDrafts.projectId, projectId)).get();
  } catch (err) {
    throw new AppError("DRAFT_UNREADABLE", "정리 데이터를 읽을 수 없어요.", { status: 500, detail: (err as Error).message });
  }
}

export function loadExportDraft(projectId: string): ExportDraft | null {
  const row = readDraftRow(projectId);
  if (!row) return null;
  const sources = normalizeSources(row.sources);
  return {
    id: row.id,
    status: row.status,
    content: normalizeDraftContent(row.content),
    review: normalizeReview(row.review),
    sources,
    stale: areSourcesStale(sources),
    isDemo: Boolean(row.isDemo),
    provider: row.provider,
    model: row.model,
    version: row.version,
    generatedAt: row.generatedAt,
    updatedAt: row.updatedAt,
  };
}

/** 완료된 근거 질의 (오래된 순 — 문서에서 Q1, Q2 … 순서) */
export function loadExportQa(projectId: string): ExportQaEntry[] {
  let rows;
  try {
    rows = getDb()
      .select()
      .from(qaEntries)
      .where(and(eq(qaEntries.projectId, projectId), eq(qaEntries.status, "completed")))
      .orderBy(asc(qaEntries.createdAt), sql`rowid ASC`)
      .all();
  } catch (err) {
    throw new AppError("QA_UNREADABLE", "질문하기 기록을 읽을 수 없어요.", { status: 500, detail: (err as Error).message });
  }
  return rows.map((r) => ({
    id: r.id,
    question: cleanText(r.question).trim(),
    presetKey: r.presetKey,
    answer: normalizeAnswer(r.answer, r.answerText, r.citations),
    answerText: cleanText(r.answerText ?? "").trim(),
    citations: normalizeCitations(r.citations),
    sources: normalizeSources(r.sources),
    isDemo: Boolean(r.isDemo),
    provider: r.provider,
    model: r.model,
    createdAt: r.createdAt,
  }));
}

/**
 * 내보내기에 쓸 데이터 묶음.
 *  - 전사본 범위 + mediaId: 그 파일만 / 그 외: 프로젝트의 모든 전사본 (초안·질의 출처 시간 조회에도 쓴다)
 */
export function loadExportContext(project: ProjectRow, sel: { scope: ExportScope; mediaId: string | null }, now = Date.now()): ExportContext {
  const loaded = loadProjectTranscripts(project.id, sel.scope === "transcript" && sel.mediaId ? [sel.mediaId] : undefined);
  const wantsDraft = sel.scope === "drafts" || sel.scope === "report";
  const wantsQa = sel.scope === "qa" || sel.scope === "report";
  return {
    project: {
      id: project.id,
      title: cleanText(project.title).trim(),
      description: cleanText(project.description),
      interviewee: cleanText(project.interviewee).trim(),
      interviewer: cleanText(project.interviewer).trim(),
      interviewDate: project.interviewDate,
      tags: project.tags ?? [],
    },
    generatedAt: now,
    timeZone: resolveTimeZone(process.env.STUDIO_TIMEZONE),
    transcripts: loaded.map(toExportTranscript),
    draft: wantsDraft ? loadExportDraft(project.id) : null,
    qa: wantsQa ? loadExportQa(project.id) : [],
    research: sel.scope === "research" ? loadResearchForExport(project.id) : null,
  };
}

// ───────────────────────── 화면용: 내보낼 수 있는 것 ─────────────────────────

function safeJson(text: string | null): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function getExportAvailability(projectId: string): ExportAvailability {
  const sqlite = getSqlite();
  const rows = sqlite
    .prepare(
      `SELECT t.id AS transcriptId, t.media_id AS mediaId, t.version AS version, t.is_demo AS isDemo,
              t.has_timestamps AS hasTimestamps, t.updated_at AS updatedAt, m.original_name AS mediaName,
              (SELECT COUNT(*) FROM transcript_segments s WHERE s.transcript_id = t.id) AS segmentCount
         FROM transcripts t JOIN media_files m ON m.id = t.media_id
        WHERE t.project_id = ?
        ORDER BY m.position ASC, m.created_at ASC`,
    )
    .all(projectId) as Array<Omit<ExportAvailableTranscript, "isDemo" | "hasTimestamps"> & { isDemo: number; hasTimestamps: number }>;
  const transcripts: ExportAvailableTranscript[] = rows
    .filter((r) => r.segmentCount > 0)
    .map((r) => ({ ...r, isDemo: Boolean(r.isDemo), hasTimestamps: Boolean(r.hasTimestamps) }));
  // 데모 전사를 근거로 만든 AI 결과도 문서에서는 '데모'로 표시된다 (document.ts·화면 DTO 와 같은 기준:
  // 생성 시점에 기록한 근거의 isDemo, 기록이 없는 예전 결과만 현재 전사본 상태)
  const demoTranscriptIds = new Set(rows.filter((r) => r.isDemo).map((r) => r.transcriptId));
  const basedOnDemo = (sources: ReturnType<typeof normalizeSources>) => basedOnDemoSources(sources, (id) => demoTranscriptIds.has(id));

  let draft: ExportAvailability["draft"] = null;
  const d = readDraftRow(projectId);
  if (d) {
    const review = normalizeReview(d.review);
    const sources = normalizeSources(d.sources);
    draft = {
      status: d.status,
      hasContent: !isDraftContentEmpty(normalizeDraftContent(d.content)),
      isDemo: Boolean(d.isDemo) || basedOnDemo(sources),
      stale: areSourcesStale(sources),
      reviewedSections: DRAFT_SECTIONS.filter((k) => review[k].reviewed).length,
      errorMessage: d.errorMessage,
    };
  }

  const qaRows = sqlite.prepare(`SELECT status, is_demo AS isDemo, sources FROM qa_entries WHERE project_id = ?`).all(projectId) as Array<{
    status: string;
    isDemo: number;
    sources: string | null;
  }>;
  const completed = qaRows.filter((r) => r.status === "completed");
  const qa = {
    total: qaRows.length,
    completed: completed.length,
    demo: completed.filter((r) => Boolean(r.isDemo) || basedOnDemo(normalizeSources(safeJson(r.sources)))).length,
  };

  // 사전 리서치가 없으면 키를 비워 둔다(undefined) — 예전 응답 모양 그대로
  return { transcripts, draft, qa, research: researchAvailability(projectId) ?? undefined };
}
