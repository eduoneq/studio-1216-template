import "server-only";
import { and, asc, desc, eq, inArray, lt, sql } from "drizzle-orm";
import { getDb, getSqlite } from "@/lib/db/client";
import {
  mediaFiles,
  transcriptRevisions,
  transcriptSegments,
  transcripts,
  type MediaRow,
  type SegmentRow,
  type TranscriptRow,
} from "@/lib/db/schema";
import { AppError } from "@/lib/server/errors";
import { newId } from "@/lib/server/ids";
import type { RevisionDTO, SaveTranscriptInput, SegmentDTO, TranscriptDTO, TranscriptSource, TranscriptSummary } from "@/lib/types";

/** STT 제공자가 반환한 구간을 정규화한 형태 */
export interface NormalizedSegment {
  startMs: number | null;
  endMs: number | null;
  speaker: string | null;
  text: string;
  confidence?: number | null;
}

const MAX_MS = 48 * 3600 * 1000;
const REVISION_KEEP = 50;

export function toSegmentDTO(r: SegmentRow): SegmentDTO {
  return { id: r.id, idx: r.idx, startMs: r.startMs, endMs: r.endMs, speaker: r.speaker, text: r.text, confidence: r.confidence, edited: r.edited };
}

export function getTranscriptRowByMedia(mediaId: string): TranscriptRow | undefined {
  return getDb().select().from(transcripts).where(eq(transcripts.mediaId, mediaId)).get();
}

function countSegments(transcriptId: string): number {
  const r = getSqlite().prepare("SELECT COUNT(*) AS n FROM transcript_segments WHERE transcript_id = ?").get(transcriptId) as { n: number };
  return r.n;
}

export function toTranscriptSummary(t: TranscriptRow, segmentCount?: number): TranscriptSummary {
  return {
    id: t.id,
    provider: t.provider,
    model: t.model,
    language: t.language,
    isDemo: t.isDemo,
    version: t.version,
    segmentCount: segmentCount ?? countSegments(t.id),
    hasTimestamps: t.hasTimestamps,
    updatedAt: t.updatedAt,
  };
}

export function getTranscriptSummaryByMedia(mediaId: string): TranscriptSummary | null {
  const t = getTranscriptRowByMedia(mediaId);
  return t ? toTranscriptSummary(t) : null;
}

export function getSegments(transcriptId: string): SegmentRow[] {
  return getDb().select().from(transcriptSegments).where(eq(transcriptSegments.transcriptId, transcriptId)).orderBy(asc(transcriptSegments.idx)).all();
}

export function getTranscriptDTO(mediaId: string): TranscriptDTO | null {
  const t = getTranscriptRowByMedia(mediaId);
  if (!t) return null;
  const segs = getSegments(t.id);
  return {
    ...toTranscriptSummary(t, segs.length),
    mediaId: t.mediaId,
    projectId: t.projectId,
    source: t.source,
    durationMs: t.durationMs,
    createdAt: t.createdAt,
    segments: segs.map(toSegmentDTO),
  };
}

function cleanText(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

function snapshot(transcriptId: string, version: number, reason: RevisionDTO["reason"], segs: SegmentRow[], now: number): void {
  const db = getDb();
  db.insert(transcriptRevisions)
    .values({
      id: newId("rev"),
      transcriptId,
      version,
      reason,
      segments: segs.map((s) => ({ id: s.id, startMs: s.startMs, endMs: s.endMs, speaker: s.speaker, text: s.text, edited: s.edited })),
      createdAt: now,
    })
    .run();
  // 오래된 스냅샷 정리
  const old = db
    .select({ id: transcriptRevisions.id })
    .from(transcriptRevisions)
    .where(eq(transcriptRevisions.transcriptId, transcriptId))
    .orderBy(desc(transcriptRevisions.createdAt))
    .offset(REVISION_KEEP)
    .limit(1000)
    .all();
  if (old.length) db.delete(transcriptRevisions).where(inArray(transcriptRevisions.id, old.map((o) => o.id))).run();
}

/**
 * STT 결과로 전사본을 생성하거나 교체한다 (S12-F02).
 * 기존 전사본이 있으면 교체 전 상태를 수정 이력(retranscribe)으로 남긴다.
 */
export function writeTranscriptFromStt(input: {
  projectId: string;
  mediaId: string;
  source: TranscriptSource;
  provider: string;
  model: string | null;
  language: string | null;
  isDemo: boolean;
  durationMs: number | null;
  segments: NormalizedSegment[];
}): TranscriptDTO {
  const db = getDb();
  const now = Date.now();
  const segs = input.segments
    .map((s) => ({ ...s, text: cleanText(s.text) }))
    .filter((s) => s.text.length > 0)
    .map((s) => ({
      ...s,
      startMs: s.startMs === null || !Number.isFinite(s.startMs) ? null : Math.max(0, Math.round(s.startMs)),
      endMs: s.endMs === null || !Number.isFinite(s.endMs) ? null : Math.max(0, Math.round(s.endMs)),
    }))
    .map((s) => (s.startMs !== null && s.endMs !== null && s.endMs < s.startMs ? { ...s, endMs: s.startMs } : s));
  if (segs.length === 0) {
    throw new AppError("STT_EMPTY", "녹음에서 말소리를 찾지 못했어요. 조용하거나 알아들을 수 없는 소리일 수 있어요.");
  }
  const hasTimestamps = segs.some((s) => s.startMs !== null);

  getSqlite().transaction(() => {
    const existing = getTranscriptRowByMedia(input.mediaId);
    let transcriptId: string;
    let version: number;
    if (existing) {
      const prev = getSegments(existing.id);
      if (prev.length) snapshot(existing.id, existing.version, "retranscribe", prev, now);
      db.delete(transcriptSegments).where(eq(transcriptSegments.transcriptId, existing.id)).run();
      transcriptId = existing.id;
      version = existing.version + 1;
      db.update(transcripts)
        .set({
          source: input.source,
          provider: input.provider,
          model: input.model,
          language: input.language,
          isDemo: input.isDemo,
          version,
          hasTimestamps,
          durationMs: input.durationMs,
          updatedAt: now,
        })
        .where(eq(transcripts.id, existing.id))
        .run();
    } else {
      transcriptId = newId("tr");
      version = 1;
      db.insert(transcripts)
        .values({
          id: transcriptId,
          projectId: input.projectId,
          mediaId: input.mediaId,
          source: input.source,
          provider: input.provider,
          model: input.model,
          language: input.language,
          isDemo: input.isDemo,
          version,
          hasTimestamps,
          durationMs: input.durationMs,
          createdAt: now,
          updatedAt: now,
        })
        .run();
    }
    const rows: SegmentRow[] = segs.map((s, i) => ({
      id: newId("sg"),
      transcriptId,
      idx: i,
      startMs: s.startMs,
      endMs: s.endMs,
      speaker: s.speaker ? s.speaker.slice(0, 60) : null,
      text: s.text,
      confidence: s.confidence ?? null,
      edited: false,
    }));
    for (let i = 0; i < rows.length; i += 500) db.insert(transcriptSegments).values(rows.slice(i, i + 500)).run();
    snapshot(transcriptId, version, "initial", rows, now + 1);
  })();

  return getTranscriptDTO(input.mediaId)!;
}

export interface SegmentValidationIssue {
  index: number;
  message: string;
}

export function validateSegments(segments: SaveTranscriptInput["segments"], durationMs: number | null): SegmentValidationIssue[] {
  const issues: SegmentValidationIssue[] = [];
  const limit = durationMs ? durationMs + 2_000 : MAX_MS;
  segments.forEach((s, i) => {
    if (!cleanText(s.text)) issues.push({ index: i, message: `${i + 1}번째 문장이 비어 있어요` });
    for (const [k, v] of [
      ["시작", s.startMs],
      ["끝", s.endMs],
    ] as const) {
      if (v === null) continue;
      if (!Number.isFinite(v) || v < 0) issues.push({ index: i, message: `${i + 1}번째 문장의 ${k} 시간이 올바르지 않아요` });
      else if (v > limit) issues.push({ index: i, message: `${i + 1}번째 문장의 ${k} 시간이 녹음 길이를 넘어요` });
    }
    if (s.startMs !== null && s.endMs !== null && s.endMs < s.startMs) {
      issues.push({ index: i, message: `${i + 1}번째 문장의 끝 시간이 시작 시간보다 빨라요` });
    }
  });
  return issues;
}

/**
 * 담당자 수정 저장 (S12-F03). baseVersion 이 현재 버전과 다르면 409(다른 곳에서 먼저 저장됨).
 * 저장 직전 상태를 수정 이력으로 남겨 되돌릴 수 있게 한다.
 */
export function saveTranscriptEdits(mediaId: string, input: SaveTranscriptInput, reason: "save" | "restore" = "save"): TranscriptDTO {
  const db = getDb();
  const t = getTranscriptRowByMedia(mediaId);
  if (!t) throw new AppError("NO_TRANSCRIPT", "아직 전사문이 없어요. 녹음 탭에서 받아쓰기를 먼저 해 주세요", { status: 404 });
  if (input.baseVersion !== t.version) {
    throw new AppError("VERSION_CONFLICT", "다른 곳에서 먼저 저장한 내용이 있어요. 새로고침한 뒤 다시 고쳐 주세요", {
      status: 409,
      detail: `base=${input.baseVersion} current=${t.version}`,
    });
  }
  if (input.segments.length === 0) throw new AppError("EMPTY_TRANSCRIPT", "문장이 하나 이상 있어야 해요", { status: 400 });
  if (input.segments.length > 20_000) throw new AppError("TOO_MANY_SEGMENTS", "문장이 너무 많아요", { status: 400 });
  const media = db.select({ durationMs: mediaFiles.durationMs }).from(mediaFiles).where(eq(mediaFiles.id, mediaId)).get();
  const issues = validateSegments(input.segments, media?.durationMs ?? null);
  if (issues.length) {
    throw new AppError("INVALID_SEGMENTS", issues[0]!.message, { status: 400, detail: issues.map((x) => x.message).join("\n") });
  }

  const now = Date.now();
  getSqlite().transaction(() => {
    const prev = getSegments(t.id);
    const prevById = new Map(prev.map((p) => [p.id, p]));
    snapshot(t.id, t.version, reason, prev, now);
    db.delete(transcriptSegments).where(eq(transcriptSegments.transcriptId, t.id)).run();
    const used = new Set<string>();
    const rows: SegmentRow[] = input.segments.map((s, i) => {
      const old = s.id ? prevById.get(s.id) : undefined;
      const id = old && !used.has(old.id) ? old.id : newId("sg");
      used.add(id);
      const text = cleanText(s.text);
      const startMs = s.startMs === null ? null : Math.round(s.startMs);
      const endMs = s.endMs === null ? null : Math.round(s.endMs);
      const speaker = s.speaker?.trim() ? s.speaker.trim().slice(0, 60) : null;
      const changed = !old || old.text !== text || old.startMs !== startMs || old.endMs !== endMs || old.speaker !== speaker;
      return {
        id,
        transcriptId: t.id,
        idx: i,
        startMs,
        endMs,
        speaker,
        text,
        confidence: old && !changed ? old.confidence : null,
        edited: (old?.edited ?? false) || changed,
      };
    });
    for (let i = 0; i < rows.length; i += 500) db.insert(transcriptSegments).values(rows.slice(i, i + 500)).run();
    db.update(transcripts)
      .set({ version: t.version + 1, hasTimestamps: rows.some((r) => r.startMs !== null), updatedAt: now })
      .where(eq(transcripts.id, t.id))
      .run();
  })();
  return getTranscriptDTO(mediaId)!;
}

export function listRevisions(mediaId: string): RevisionDTO[] {
  const t = getTranscriptRowByMedia(mediaId);
  if (!t) return [];
  return getDb()
    .select()
    .from(transcriptRevisions)
    .where(eq(transcriptRevisions.transcriptId, t.id))
    .orderBy(desc(transcriptRevisions.createdAt))
    .all()
    .map((r) => ({ id: r.id, version: r.version, reason: r.reason, segmentCount: r.segments.length, createdAt: r.createdAt }));
}

export function getRevisionSegments(mediaId: string, revisionId: string): SegmentDTO[] {
  const t = getTranscriptRowByMedia(mediaId);
  if (!t) throw new AppError("NO_TRANSCRIPT", "아직 전사문이 없어요", { status: 404 });
  const rev = getDb()
    .select()
    .from(transcriptRevisions)
    .where(and(eq(transcriptRevisions.id, revisionId), eq(transcriptRevisions.transcriptId, t.id)))
    .get();
  if (!rev) throw new AppError("NOT_FOUND", "이 버전을 버전 기록에서 찾을 수 없어요", { status: 404 });
  return rev.segments.map((s, i) => ({ ...s, idx: i, confidence: null }));
}

export function restoreRevision(mediaId: string, revisionId: string, baseVersion: number): TranscriptDTO {
  const segs = getRevisionSegments(mediaId, revisionId);
  return saveTranscriptEdits(
    mediaId,
    { baseVersion, segments: segs.map((s) => ({ id: s.id, startMs: s.startMs, endMs: s.endMs, speaker: s.speaker, text: s.text })) },
    "restore",
  );
}

/** 화자 이름 일괄 변경 (예: "SPEAKER_00" → "인터뷰어") */
export function renameSpeaker(mediaId: string, from: string, to: string, baseVersion: number): TranscriptDTO {
  const dto = getTranscriptDTO(mediaId);
  if (!dto) throw new AppError("NO_TRANSCRIPT", "아직 전사문이 없어요", { status: 404 });
  return saveTranscriptEdits(mediaId, {
    baseVersion,
    segments: dto.segments.map((s) => ({ id: s.id, startMs: s.startMs, endMs: s.endMs, text: s.text, speaker: s.speaker === from ? to || null : s.speaker })),
  });
}

/** AI(F04·F05)·내보내기(F06)용: 프로젝트의 완료된 전사본 묶음 */
export interface LoadedTranscript {
  media: MediaRow;
  transcript: TranscriptRow;
  segments: SegmentRow[];
}

export function loadProjectTranscripts(projectId: string, mediaIds?: string[]): LoadedTranscript[] {
  const db = getDb();
  const mediaRows = db
    .select()
    .from(mediaFiles)
    .where(and(eq(mediaFiles.projectId, projectId), mediaIds?.length ? inArray(mediaFiles.id, mediaIds) : undefined))
    .orderBy(asc(mediaFiles.position), asc(mediaFiles.createdAt))
    .all();
  const out: LoadedTranscript[] = [];
  for (const m of mediaRows) {
    const t = getTranscriptRowByMedia(m.id);
    if (!t) continue;
    const segs = getSegments(t.id);
    if (segs.length) out.push({ media: m, transcript: t, segments: segs });
  }
  return out;
}

/**
 * 지금 데모 전사본(is_demo)인 전사본 id — AI 결과의 근거 기록에 데모 여부(SourceRef.isDemo)가 없는
 * 예전 행을 판단할 때만 쓴다 (규칙: `isDemoSource`, src/lib/ai/shared.ts).
 */
export function demoTranscriptIds(projectId: string): Set<string> {
  const rows = getDb()
    .select({ id: transcripts.id })
    .from(transcripts)
    .where(and(eq(transcripts.projectId, projectId), eq(transcripts.isDemo, true)))
    .all();
  return new Set(rows.map((r) => r.id));
}

/** 근거 전사본(SourceRef[])이 이후 수정되었는지 */
export function areSourcesStale(sources: Array<{ transcriptId: string; version: number }>): boolean {
  if (!sources.length) return false;
  const rows = getDb()
    .select({ id: transcripts.id, version: transcripts.version })
    .from(transcripts)
    .where(inArray(transcripts.id, sources.map((s) => s.transcriptId)))
    .all();
  const byId = new Map(rows.map((r) => [r.id, r.version]));
  return sources.some((s) => byId.get(s.transcriptId) !== s.version);
}

export { lt, sql };
