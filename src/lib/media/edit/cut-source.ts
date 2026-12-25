import "server-only";
import type { MediaEditRow, MediaRow, ProjectRow } from "@/lib/db/schema";
import { loadExportContext } from "@/lib/exports/repo";
import type { ExportTranscript } from "@/lib/exports/model";
import type { CutMode } from "@/lib/media/silence/options";
import { timedLines, type EditLine } from "./model";
import { getEditRow, normalizeLines, toEditDTO } from "./repo";
import { AppError } from "@/lib/server/errors";

/**
 * 컷 계획(무음 빼기 · 줄 삭제)에 쓸 자막 줄 — 무음 빼기 서비스가 읽는다.
 */

export interface CutSubtitleSource {
  /** 편집 목록 줄 (전사문이면 지금 전사문, 불러왔으면 불러온 줄) */
  lines: EditLine[];
  row: MediaEditRow | null;
  /** 자막 변환기에 넣을 머리 정보 */
  transcript: Omit<ExportTranscript, "segments"> | null;
  isDemo: boolean;
  sources: Array<{ mediaId: string; transcriptId: string; version: number }>;
  timeZone: string;
  generatedAt: number;
}

/**
 * 자막·삭제 줄 원본.
 *  - 무음만: 불러온 자막이 있으면 그 줄, 아니면 지금 전사문(이 기능 전과 같은 결과)
 *  - 줄 삭제가 들어가면: 편집 목록 그대로. 전사문 목록인데 그 뒤 전사문이 바뀌었으면 승인한 목록과 달라질 수 있어 막는다
 */
export function cutSubtitleSource(project: ProjectRow, media: MediaRow, mode: CutMode): CutSubtitleSource {
  const ctx = loadExportContext(project, { scope: "transcript", mediaId: media.id });
  const t = ctx.transcripts[0] ?? null;
  const row = getEditRow(media.id) ?? null;
  const base = { row, timeZone: ctx.timeZone, generatedAt: ctx.generatedAt };
  if (row && row.source === "import") {
    const lines = normalizeLines(row.lines);
    return {
      ...base,
      lines,
      transcript: {
        mediaId: media.id,
        mediaName: `${media.originalName} · 불러온 자막`,
        durationMs: media.durationMs,
        transcriptId: `import:${row.id}`,
        version: row.linesRev,
        source: "manual",
        provider: "import",
        model: null,
        language: t?.language ?? null,
        isDemo: false,
        hasTimestamps: timedLines(lines).length > 0,
        updatedAt: row.updatedAt,
      },
      isDemo: false,
      sources: [],
    };
  }
  if (mode !== "silence" && row) {
    const dto = toEditDTO(row);
    if (dto.transcriptChanged) {
      throw new AppError("EDIT_STALE", "승인한 뒤 전사문이 바뀌었어요. ‘전사문에서 다시 불러오기’로 목록을 맞추고 다시 승인해 주세요.", { status: 409 });
    }
  }
  if (!t) return { ...base, lines: [], transcript: null, isDemo: false, sources: [] };
  const { segments, ...head } = t;
  const fromTranscript: EditLine[] = segments.map((s) => ({ id: s.id, startMs: s.startMs, endMs: s.endMs, speaker: s.speaker, text: s.text, cut: false, reason: null, by: null }));
  const lines = mode !== "silence" && row ? normalizeLines(row.lines) : fromTranscript;
  return { ...base, lines, transcript: head, isDemo: t.isDemo, sources: [{ mediaId: t.mediaId, transcriptId: t.transcriptId, version: t.version }] };
}

/** 편집 줄 → 자막 변환기 입력 (deleted: 삭제 표시 줄을 뺄지) */
export function linesToTranscript(src: CutSubtitleSource, opts: { dropCut: boolean }): ExportTranscript | null {
  if (!src.transcript) return null;
  const lines = opts.dropCut ? src.lines.filter((l) => !l.cut) : src.lines;
  return {
    ...src.transcript,
    segments: lines.map((l, i) => ({ id: l.id, idx: i, startMs: l.startMs, endMs: l.endMs, speaker: l.speaker, text: l.text, edited: false })),
  };
}

