import "server-only";
import { and, desc, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { mediaEdits, mediaFiles, type MediaEditRow, type MediaRow } from "@/lib/db/schema";
import { hasActiveJob } from "@/lib/jobs/queue";
import { requireMedia } from "@/lib/media/repo";
import { touchProject } from "@/lib/projects/repo";
import { AppError } from "@/lib/server/errors";
import { logEvent } from "@/lib/server/events";
import { newId } from "@/lib/server/ids";
import { getTranscriptDTO, getTranscriptSummaryByMedia } from "@/lib/transcripts/repo";
import { uncheckedFacts } from "./facts";
import { fitToDuration, IMPORT_FORMAT_LABEL, parseImport } from "./import";
import {
  APPROVAL_LABEL,
  MAX_SCRIPT_CHARS,
  SCRIPT_KINDS,
  clearMarks,
  isCutReason,
  toggleLine,
  type ApprovalKey,
  type EditAiKind,
  type EditAiResultMeta,
  type EditApprovalSummary,
  type EditApproveBody,
  type EditDTO,
  type EditImportBody,
  type EditLine,
  type EditLinesBody,
  type EditScripts,
  type EditScriptsBody,
  type Highlight,
} from "./model";

/**
 * 촬영본 편집 저장 (media_edits, 녹음당 1행).
 *  - 행이 없으면 전사문에서 바로 만든 목록을 보여 준다(저장하지 않음). 처음 바꿀 때 행을 만든다.
 *  - 저장은 version 으로 지킨다: 읽고 → 바꾸고 → 'version 이 그대로일 때만' 쓴다(다르면 몇 번 다시).
 *  - 내용이 바뀌면 그 승인은 풀린다: 줄 표시·불러오기·AI 표시 → 컷, 숏폼 후보 다시 → 숏폼, 원고 저장·다시 → 원고
 */

export const EDIT_CONFLICT_MESSAGE = "다른 곳에서 먼저 저장한 내용이 있어요. 새로고침한 뒤 다시 고쳐 주세요.";

/** edit_ai 작업의 targetId — 편집 행 + 종류 (종류마다 하나씩 돌 수 있다) */
export function editAiTarget(editId: string, kind: EditAiKind): string {
  return `${editId}:${kind}`;
}

// ───────────────────────── 읽기 ─────────────────────────

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

/** 저장된 줄 JSON 을 방어적으로 정리 (다른 버전이 쓴 값이 섞여도 깨지지 않게) */
export function normalizeLines(raw: unknown): EditLine[] {
  if (!Array.isArray(raw)) return [];
  const out: EditLine[] = [];
  for (const r of raw) {
    if (!r || typeof r !== "object") continue;
    const o = r as Record<string, unknown>;
    const id = str(o.id);
    if (!id) continue;
    const by = o.by === "ai" || o.by === "demo" || o.by === "user" ? o.by : null;
    const cut = o.cut === true;
    out.push({ id, startMs: num(o.startMs), endMs: num(o.endMs), speaker: str(o.speaker) || null, text: str(o.text), cut, reason: cut && isCutReason(o.reason) ? o.reason : null, by: cut || by === "user" ? by : null });
  }
  return out;
}

function normalizeHighlights(raw: unknown): Highlight[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((r) => {
    const o = (r ?? {}) as Record<string, unknown>;
    const startMs = num(o.startMs);
    const endMs = num(o.endMs);
    if (!str(o.id) || startMs === null || endMs === null || endMs <= startMs) return [];
    return [{ id: str(o.id), title: str(o.title), reason: str(o.reason), startLine: num(o.startLine) ?? 0, endLine: num(o.endLine) ?? 0, startMs, endMs }];
  });
}

function normalizeScripts(raw: unknown): EditScripts | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  return { blog: str(o.blog), newsletter: str(o.newsletter), thread: str(o.thread) };
}

function normalizeMeta(raw: unknown): EditAiResultMeta | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  return { at: num(o.at) ?? 0, provider: str(o.provider), model: str(o.model) || null, isDemo: o.isDemo === true, dropped: num(o.dropped) ?? 0 };
}

function scriptsMetaOf(raw: unknown): (EditAiResultMeta & { facts: string[] }) | null {
  const meta = normalizeMeta(raw);
  if (!meta) return null;
  const facts = Array.isArray((raw as { facts?: unknown }).facts) ? ((raw as { facts: unknown[] }).facts.filter((f) => typeof f === "string") as string[]) : [];
  return { ...meta, facts };
}

export function getEditRow(mediaId: string): MediaEditRow | undefined {
  return getDb().select().from(mediaEdits).where(eq(mediaEdits.mediaId, mediaId)).get();
}

export function getEditRowById(id: string): MediaEditRow | undefined {
  return getDb().select().from(mediaEdits).where(eq(mediaEdits.id, id)).get();
}

/** 전사문 문장 → 편집 줄 (keep: 같은 문장 id 의 이전 표시를 이어받는다) */
function linesFromTranscript(mediaId: string, keep: readonly EditLine[] = []): { lines: EditLine[]; transcriptId: string | null; version: number | null; isDemo: boolean } {
  const t = getTranscriptDTO(mediaId);
  if (!t) return { lines: [], transcriptId: null, version: null, isDemo: false };
  const prev = new Map(keep.map((l) => [l.id, l]));
  const lines = t.segments
    .filter((s) => s.text.trim())
    .map((s): EditLine => {
      const p = prev.get(s.id);
      return { id: s.id, startMs: s.startMs, endMs: s.endMs, speaker: s.speaker, text: s.text, cut: p?.cut ?? false, reason: p?.reason ?? null, by: p?.by ?? null };
    });
  return { lines, transcriptId: t.id, version: t.version, isDemo: t.isDemo };
}

export function toEditDTO(row: MediaEditRow): EditDTO {
  const summary = row.source === "transcript" ? getTranscriptSummaryByMedia(row.mediaId) : null;
  return {
    id: row.id,
    mediaId: row.mediaId,
    source: row.source,
    sourceName: row.sourceName,
    transcriptVersion: row.transcriptVersion,
    transcriptChanged: Boolean(summary && (summary.id !== row.transcriptId || summary.version !== row.transcriptVersion)),
    sourceIsDemo: Boolean(summary?.isDemo),
    lines: normalizeLines(row.lines),
    linesRev: row.linesRev,
    version: row.version,
    cutMeta: normalizeMeta(row.cutMeta),
    highlights: normalizeHighlights(row.highlights),
    highlightsMeta: normalizeMeta(row.highlightsMeta),
    scripts: normalizeScripts(row.scripts),
    scriptsVersion: row.scriptsVersion,
    scriptsMeta: scriptsMetaOf(row.scriptsMeta),
    approvals: { cut: row.cutApprovedAt, highlights: row.highlightsApprovedAt, scripts: row.scriptsApprovedAt },
    updatedAt: row.updatedAt,
  };
}

/** 아직 저장 전 — 전사문에서 바로 만든 목록 */
function virtualEditDTO(media: MediaRow): EditDTO {
  const t = linesFromTranscript(media.id);
  return {
    id: null,
    mediaId: media.id,
    source: "transcript",
    sourceName: null,
    transcriptVersion: t.version,
    transcriptChanged: false,
    sourceIsDemo: t.isDemo,
    lines: t.lines,
    linesRev: 0,
    version: 0,
    cutMeta: null,
    highlights: [],
    highlightsMeta: null,
    scripts: null,
    scriptsVersion: 0,
    scriptsMeta: null,
    approvals: { cut: null, highlights: null, scripts: null },
    updatedAt: null,
  };
}

export function getEditDTO(mediaId: string): EditDTO {
  const media = requireMedia(mediaId);
  const row = getEditRow(media.id);
  return row ? toEditDTO(row) : virtualEditDTO(media);
}

/** 편집 행이 없으면 전사문에서 만든다 */
export function ensureEditRow(media: MediaRow): MediaEditRow {
  const existing = getEditRow(media.id);
  if (existing) return existing;
  const t = linesFromTranscript(media.id);
  const now = Date.now();
  const row = {
    id: newId("ed"),
    projectId: media.projectId,
    mediaId: media.id,
    source: "transcript" as const,
    sourceName: null,
    transcriptId: t.transcriptId,
    transcriptVersion: t.version,
    lines: t.lines as unknown[],
    linesRev: 1,
    highlights: [] as unknown[],
    scriptsVersion: 0,
    version: 1,
    createdAt: now,
    updatedAt: now,
  };
  // 두 요청이 동시에 처음 만들면 하나만 들어간다(media_id 고유 색인).
  // 충돌 대상은 적지 않는다 — SQLite 방언이 만드는 `on conflict ("표"."열")` 은 Postgres 에서 문법 오류다
  getDb().insert(mediaEdits).values(row).onConflictDoNothing().run();
  return getEditRow(media.id)!;
}

// ───────────────────────── 쓰기 (version 지킴) ─────────────────────────

type EditPatch = Partial<Omit<MediaEditRow, "id" | "projectId" | "mediaId" | "createdAt" | "version">>;

/**
 * 읽고 → 바꾸고 → version 이 그대로일 때만 쓴다. 그 사이 다른 저장이 끼면 새로 읽어 다시(최대 5번).
 * mutate 가 null 을 돌려주면 바꿀 것이 없다는 뜻(쓰지 않는다).
 */
export function updateEditRow(editId: string, mutate: (row: MediaEditRow) => EditPatch | null): MediaEditRow {
  for (let attempt = 0; attempt < 5; attempt++) {
    const row = getEditRowById(editId);
    if (!row) throw new AppError("NOT_FOUND", "편집 내용을 찾지 못했어요. 새로고침해 주세요.", { status: 404 });
    const patch = mutate(row);
    if (!patch) return row;
    const res = getDb()
      .update(mediaEdits)
      .set({ ...patch, version: row.version + 1, updatedAt: Date.now() })
      .where(and(eq(mediaEdits.id, row.id), eq(mediaEdits.version, row.version)))
      .run();
    if (res.changes > 0) {
      touchProject(row.projectId);
      return getEditRowById(editId)!;
    }
  }
  throw new AppError("VERSION_CONFLICT", EDIT_CONFLICT_MESSAGE, { status: 409 });
}

/** 줄 유지/삭제 바꾸기 · 삭제 표시 모두 해제 — 바뀌면 컷 승인이 풀린다 */
export function updateEditLines(mediaId: string, body: EditLinesBody): EditDTO {
  const media = requireMedia(mediaId);
  const changes = Array.isArray(body.changes) ? body.changes.filter((c) => c && typeof c.id === "string" && typeof c.cut === "boolean") : [];
  if (!body.clearAll && !changes.length) throw new AppError("NOTHING_TO_SAVE", "바꿀 줄이 없어요.", { status: 400 });
  const row = ensureEditRow(media);
  const saved = updateEditRow(row.id, (r) => {
    const lines = normalizeLines(r.lines);
    let next = body.clearAll ? clearMarks(lines) : lines;
    if (changes.length) {
      const want = new Map(changes.map((c) => [c.id, c.cut]));
      const unknown = changes.filter((c) => !lines.some((l) => l.id === c.id));
      if (unknown.length === changes.length && !body.clearAll) {
        throw new AppError("EDIT_LINE_NOT_FOUND", "목록이 바뀌어 그 줄을 찾지 못했어요. 새로고침해 주세요.", { status: 409 });
      }
      next = next.map((l) => (want.has(l.id) ? toggleLine(l, want.get(l.id)!) : l));
    }
    const changed = JSON.stringify(next) !== JSON.stringify(lines);
    if (!changed) return null;
    return { lines: next as unknown[], cutApprovedAt: null };
  });
  return toEditDTO(saved);
}

/** 자막·텍스트 불러오기 / 전사문에서 다시 불러오기 — 목록이 바뀌면 컷 승인이 풀리고 숏폼 후보는 지운다 */
export function importEditLines(mediaId: string, body: EditImportBody): { edit: EditDTO; message: string } {
  const media = requireMedia(mediaId);
  for (const kind of ["cuts", "highlights"] as const) {
    const row = getEditRow(media.id);
    if (row && hasActiveJob({ type: "edit_ai", targetId: editAiTarget(row.id, kind) })) {
      throw new AppError("EDIT_AI_RUNNING", "AI가 지금 목록을 보는 중이에요. 끝난 뒤 다시 불러와 주세요.", { status: 409 });
    }
  }
  let next: { lines: EditLine[]; source: "transcript" | "import"; sourceName: string | null; transcriptId: string | null; transcriptVersion: number | null };
  let message: string;
  if (body.from === "transcript") {
    const current = getEditRow(media.id);
    const t = linesFromTranscript(media.id, current ? (current.source === "transcript" ? normalizeLines(current.lines) : []) : []);
    if (!t.lines.length) throw new AppError("NO_TRANSCRIPT", "이 녹음에는 아직 전사문이 없어요. 받아쓰기를 마치거나 자막·텍스트를 불러와 주세요.", { status: 400 });
    next = { lines: t.lines, source: "transcript", sourceName: null, transcriptId: t.transcriptId, transcriptVersion: t.version };
    message = `전사문에서 자막 ${t.lines.length}줄을 불러왔어요`;
  } else {
    const parsed = parseImport(typeof body.text === "string" ? body.text : "");
    if (!parsed.ok) throw new AppError(parsed.code, parsed.message, { status: 400 });
    const fitted = fitToDuration(parsed.lines, media.durationMs ?? 0);
    if (!fitted) throw new AppError("IMPORT_OUT_OF_RANGE", "불러온 자막 시간이 모두 녹음 길이를 넘어요. 이 녹음의 자막이 맞는지 확인해 주세요.", { status: 400 });
    const name = typeof body.fileName === "string" && body.fileName.trim() ? body.fileName.trim().slice(0, 120) : `붙여 넣은 ${IMPORT_FORMAT_LABEL[parsed.format]}`;
    next = { lines: fitted.lines, source: "import", sourceName: name, transcriptId: null, transcriptVersion: null };
    message = `${IMPORT_FORMAT_LABEL[parsed.format]}에서 자막 ${fitted.lines.length}줄을 불러왔어요${fitted.skipped ? ` · 녹음 길이를 넘는 ${fitted.skipped}줄은 뺐어요` : ""}`;
  }
  const row = ensureEditRow(media);
  const saved = updateEditRow(row.id, (r) => {
    const before = normalizeLines(r.lines);
    const sameIds = before.length === next.lines.length && before.every((l, i) => l.id === next.lines[i]!.id);
    return {
      source: next.source,
      sourceName: next.sourceName,
      transcriptId: next.transcriptId,
      transcriptVersion: next.transcriptVersion,
      lines: next.lines as unknown[],
      linesRev: r.linesRev + 1,
      cutMeta: null,
      cutApprovedAt: null,
      // 줄 번호가 그대로면 숏폼 후보도 그대로 쓸 수 있다
      ...(sameIds ? {} : { highlights: [], highlightsMeta: null, highlightsApprovedAt: null }),
    };
  });
  logEvent({ projectId: media.projectId, mediaId: media.id, type: "edit.imported", level: "success", message: `${media.originalName}: ${message}` });
  return { edit: toEditDTO(saved), message };
}

const APPROVAL_COLUMN: Record<ApprovalKey, "cutApprovedAt" | "highlightsApprovedAt" | "scriptsApprovedAt"> = {
  cut: "cutApprovedAt",
  highlights: "highlightsApprovedAt",
  scripts: "scriptsApprovedAt",
};

/** 승인 체크 — 화면이 본 version 과 다르면(그 사이 바뀜) 승인하지 않는다 */
export function setEditApproval(mediaId: string, body: EditApproveBody): EditDTO {
  const media = requireMedia(mediaId);
  const col = APPROVAL_COLUMN[body.key];
  if (!col) throw new AppError("BAD_REQUEST", "승인 항목을 알 수 없어요.", { status: 400 });
  const row = getEditRow(media.id);
  if (!row) throw new AppError("EDIT_NOT_SAVED", "아직 확인할 편집 내용이 없어요.", { status: 400 });
  if (row.version !== body.version) {
    throw new AppError("EDIT_CHANGED", "그 사이 편집 내용이 바뀌었어요. 바뀐 내용을 확인한 뒤 다시 체크해 주세요.", { status: 409, detail: `base=${body.version} current=${row.version}` });
  }
  if (body.approved) {
    const dto = toEditDTO(row);
    if (body.key === "cut" && !dto.lines.some((l) => l.cut)) throw new AppError("NO_LINE_CUTS", "삭제 표시한 줄이 없어요. 뺄 줄을 표시한 뒤 승인해 주세요.", { status: 400 });
    if (body.key === "highlights" && !dto.highlights.length) throw new AppError("NO_HIGHLIGHTS", "숏폼 후보가 없어요. 하이라이트 찾기를 먼저 해 주세요.", { status: 400 });
    if (body.key === "scripts" && !SCRIPT_KINDS.some((k) => dto.scripts?.[k]?.trim())) throw new AppError("NO_SCRIPTS", "원고가 없어요. 텍스트 원고 만들기를 먼저 해 주세요.", { status: 400 });
  }
  const at = body.approved ? Date.now() : null;
  const saved = updateEditRow(row.id, (r) => {
    if (r.version !== body.version) throw new AppError("EDIT_CHANGED", "그 사이 편집 내용이 바뀌었어요. 바뀐 내용을 확인한 뒤 다시 체크해 주세요.", { status: 409 });
    if ((r[col] !== null) === body.approved) return null;
    return { [col]: at } as EditPatch;
  });
  logEvent({
    projectId: media.projectId,
    mediaId: media.id,
    type: "edit.approved",
    level: "info",
    message: `${media.originalName}: ${body.approved ? `‘${APPROVAL_LABEL[body.key]}’ 체크` : `‘${APPROVAL_LABEL[body.key]}’ 체크 해제`}`,
  });
  return toEditDTO(saved);
}

/** 원고 저장 — 정리 초안과 같은 충돌 규칙(baseVersion 이 다르면 409), 저장하면 원고 승인이 풀린다 */
export function saveEditScripts(mediaId: string, body: EditScriptsBody): EditDTO {
  const media = requireMedia(mediaId);
  const row = ensureEditRow(media);
  if (hasActiveJob({ type: "edit_ai", targetId: editAiTarget(row.id, "scripts") })) {
    throw new AppError("EDIT_AI_RUNNING", "원고를 만드는 중에는 저장할 수 없어요. 다 만든 뒤 다시 저장해 주세요.", { status: 409 });
  }
  if (body.baseVersion !== row.scriptsVersion) {
    throw new AppError("VERSION_CONFLICT", EDIT_CONFLICT_MESSAGE, { status: 409, detail: `base=${body.baseVersion} current=${row.scriptsVersion}` });
  }
  const input = body.scripts && typeof body.scripts === "object" ? body.scripts : {};
  const saved = updateEditRow(row.id, (r) => {
    if (r.scriptsVersion !== body.baseVersion) throw new AppError("VERSION_CONFLICT", EDIT_CONFLICT_MESSAGE, { status: 409 });
    const current = normalizeScripts(r.scripts) ?? { blog: "", newsletter: "", thread: "" };
    const next: EditScripts = { ...current };
    for (const k of SCRIPT_KINDS) {
      const v = input[k];
      if (typeof v === "string") next[k] = v.normalize("NFC").replace(/\r\n?/g, "\n").slice(0, MAX_SCRIPT_CHARS);
    }
    if (SCRIPT_KINDS.every((k) => next[k] === current[k]) && r.scripts) return null;
    return { scripts: next, scriptsVersion: r.scriptsVersion + 1, scriptsApprovedAt: null };
  });
  return toEditDTO(saved);
}

// ───────────────────────── 검수·내보내기용 읽기 ─────────────────────────

/** 프로젝트의 녹음별 승인 상태 (검수·내보내기 단계가 읽는다) */
export function getEditApproval(projectId: string): EditApprovalSummary[] {
  const rows = getDb()
    .select({ edit: mediaEdits, mediaName: mediaFiles.originalName })
    .from(mediaEdits)
    .innerJoin(mediaFiles, eq(mediaFiles.id, mediaEdits.mediaId))
    .where(eq(mediaEdits.projectId, projectId))
    .orderBy(desc(mediaEdits.updatedAt))
    .all();
  return rows.map(({ edit, mediaName }) => {
    const dto = toEditDTO(edit);
    const sourceText = dto.lines.map((l) => l.text).join("\n");
    const facts = dto.scriptsMeta?.facts ?? [];
    return {
      mediaId: edit.mediaId,
      mediaName,
      editId: edit.id,
      cutApprovedAt: edit.cutApprovedAt,
      highlightsApprovedAt: edit.highlightsApprovedAt,
      scriptsApprovedAt: edit.scriptsApprovedAt,
      cutLines: dto.lines.filter((l) => l.cut).length,
      highlights: dto.highlights.length,
      hasScripts: SCRIPT_KINDS.some((k) => dto.scripts?.[k]?.trim()),
      uncheckedFacts: dto.scripts ? SCRIPT_KINDS.reduce((n, k) => n + uncheckedFacts(dto.scripts![k], sourceText, facts).length, 0) : 0,
    };
  });
}
