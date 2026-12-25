import "server-only";
import fsp from "node:fs/promises";
import { and, desc, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { exportsTable, mediaEdits, mediaFiles } from "@/lib/db/schema";
import { EXPORT_FORMAT_INFO } from "@/lib/exports/catalog";
import { toExportDTO } from "@/lib/exports/repo";
import { formatDocDateTime } from "@/lib/exports/time";
import { assertDemoFallbackAllowed, demoFallbackAllowed } from "@/lib/ai/demo-guard";
import { getLlmProvider } from "@/lib/ai/llm";
import { enqueueJob, hasActiveJob, latestJobFor, toJobDTO } from "@/lib/jobs/queue";
import { requireMedia } from "@/lib/media/repo";
import { requireProject } from "@/lib/projects/repo";
import { AppError } from "@/lib/server/errors";
import { localFile } from "@/lib/server/storage";
import { requireCuttableMedia } from "@/lib/media/silence/analyze";
import { getCutLimits } from "@/lib/media/silence/limits";
import { cutOutputBlockReason, type CutJobPayload } from "@/lib/media/silence/options";
import { MIN_KEEP_MS } from "@/lib/media/silence/plan";
import { cutTargetFor } from "@/lib/media/silence/service";
import type { ExportDTO, JobDTO } from "@/lib/types";
import { DEMO_PROVIDER_LABEL, assertEditFits, editAiMode } from "./ai";
import { EDIT_AI_MAX_ATTEMPTS } from "./ai-job";
import { EDIT_AI_KINDS, EDIT_AI_LABEL, SCRIPT_KINDS, SCRIPT_LABEL, lineCutRanges, subtractRanges, timedLines, totalMs, unionRanges, type EditAiKind, type EditClipBody, type EditResponse, type Highlight } from "./model";
import { highlightsMarkdown, scriptMarkdown } from "./render";
import { editAiTarget, ensureEditRow, getEditDTO, getEditRow, normalizeLines, toEditDTO } from "./repo";

/**
 * 촬영본 편집 — 화면 상태 읽기, AI 작업 시작, 숏폼 후보 자르기,
 * 그리고 다음 단계(검수·내보내기, 비주얼)가 읽는 함수.
 */

// ───────────────────────── 화면 상태 ─────────────────────────

export function editAiStatus(): EditResponse["ai"] {
  const p = getLlmProvider();
  if (editAiMode(p) === "ai") return { label: p.label, isDemo: false, configured: true, reason: null };
  // 운영 빌드에서 키가 없으면 규칙(데모)으로 대신하지 않는다 — '연결 필요'
  if (!demoFallbackAllowed()) return { label: p.label, isDemo: false, configured: false, reason: "AI가 연결되지 않아 AI 표시를 쓸 수 없어요. 설정 화면에서 AI 연결 상태를 확인해 주세요." };
  const reason = p.isDemo ? "데모 모드라 규칙으로 표시해요. 실제 AI 판단이 아니에요." : "AI가 연결되지 않아 규칙으로 표시해요. 실제 AI 판단이 아니에요.";
  return { label: DEMO_PROVIDER_LABEL, isDemo: true, configured: p.configured, reason };
}

export function getEditState(mediaId: string): EditResponse {
  const media = requireMedia(mediaId);
  const edit = getEditDTO(media.id);
  const jobs = Object.fromEntries(
    EDIT_AI_KINDS.map((kind) => {
      const job = edit.id ? latestJobFor({ type: "edit_ai", targetId: editAiTarget(edit.id, kind) }) : undefined;
      return [kind, job ? toJobDTO(job) : null];
    }),
  ) as Record<EditAiKind, JobDTO | null>;
  return { edit, jobs, ai: editAiStatus(), durationMs: media.durationMs ?? 0 };
}

/** AI 작업 시작 (불필요 구간 찾기 · 하이라이트 찾기 · 텍스트 원고 만들기) */
export function startEditAi(mediaId: string, kind: EditAiKind): { job: JobDTO; state: EditResponse } {
  if (!EDIT_AI_KINDS.includes(kind)) throw new AppError("BAD_REQUEST", "할 일을 알 수 없어요.", { status: 400 });
  const media = requireMedia(mediaId);
  const row = ensureEditRow(media);
  const lines = normalizeLines(row.lines);
  if (!lines.length) throw new AppError("NO_EDIT_LINES", "편집할 자막 줄이 없어요. 받아쓰기를 마치거나 자막·텍스트를 불러와 주세요.", { status: 400 });
  if (kind === "highlights" && !timedLines(lines.filter((l) => !l.cut), media.durationMs).length) {
    throw new AppError("NO_TIMESTAMPS", "시간이 있는 자막 줄이 없어 숏폼 구간을 고를 수 없어요.", { status: 400 });
  }
  if (kind !== "cuts" && !lines.some((l) => !l.cut && l.text.trim())) throw new AppError("NO_EDIT_LINES", "남길 자막 줄이 없어요. 삭제 표시를 줄인 뒤 다시 해 주세요.", { status: 400 });
  const target = editAiTarget(row.id, kind);
  if (hasActiveJob({ type: "edit_ai", targetId: target })) throw new AppError("EDIT_AI_RUNNING", `${EDIT_AI_LABEL[kind].running}. 끝나면 다시 할 수 있어요.`, { status: 409 });
  if (editAiMode() === "demo") assertDemoFallbackAllowed("촬영본 편집 AI는 AI 연결 후 쓸 수 있어요. 설정 화면에서 AI 연결 상태를 확인해 주세요.");
  assertEditFits(lines);
  const job = enqueueJob({
    type: "edit_ai",
    projectId: media.projectId,
    mediaId: media.id,
    targetId: target,
    payload: { kind, linesRev: row.linesRev },
    maxAttempts: EDIT_AI_MAX_ATTEMPTS,
    stage: "차례를 기다리는 중이에요",
  });
  return { job: toJobDTO(job), state: getEditState(media.id) };
}

// ───────────────────────── 숏폼 후보 자르기 ─────────────────────────

/** 숏폼 후보 한 구간을 음성(M4A)·영상(MP4)으로 — 무음 빼기와 같은 작업(media_cut, 종류 clip). 구간 안의 삭제 표시 줄은 뺀다 */
export function createHighlightClip(mediaId: string, body: EditClipBody): { job: JobDTO } {
  const media = requireCuttableMedia(mediaId);
  const output = body.output === "video" ? "video" : body.output === "audio" ? "audio" : null;
  if (!output) throw new AppError("BAD_REQUEST", "만들 파일을 골라 주세요.", { status: 400 });
  const row = getEditRow(media.id);
  const edit = row ? toEditDTO(row) : null;
  const index = edit ? edit.highlights.findIndex((h) => h.id === body.highlightId) : -1;
  const h: Highlight | undefined = edit?.highlights[index];
  if (!edit || !h) throw new AppError("NOT_FOUND", "그 숏폼 후보를 찾지 못했어요. 새로고침해 주세요.", { status: 404 });
  if (!edit.approvals.highlights) throw new AppError("HIGHLIGHTS_NOT_APPROVED", "‘숏폼 후보를 확인했습니다’를 체크한 뒤 만들 수 있어요.", { status: 400 });
  // 후보 안에 삭제 표시한 줄(NG 등)이 끼어 있으면 그 구간은 숏폼에서도 뺀다
  const range = [{ startMs: h.startMs, endMs: h.endMs }];
  const pieces = subtractRanges(range, unionRanges(lineCutRanges(edit.lines, media.durationMs)));
  const keeps = pieces.filter((p) => p.endMs - p.startMs >= MIN_KEEP_MS);
  if (!keeps.length) throw new AppError("NOTHING_TO_KEEP", "이 후보는 모두 삭제 표시한 줄이에요. 다른 후보를 골라 주세요.", { status: 400 });
  const span = totalMs(keeps);
  const block = cutOutputBlockReason(output, cutTargetFor(media, null), { keptMs: span }, getCutLimits());
  if (block) throw new AppError(block.code, block.message, { status: 400 });
  if (hasActiveJob({ mediaId: media.id, type: "media_cut" })) {
    throw new AppError("CUT_IN_PROGRESS", "이 녹음의 음성·영상을 만드는 중이에요. 끝난 뒤 다시 만들어 주세요.", { status: 409 });
  }
  const payload: CutJobPayload = {
    variant: "clip",
    clip: { highlightId: h.id, title: h.title, index: index + 1 },
    noiseDb: null,
    minSilenceMs: 0,
    paddingMs: 0,
    outputs: [output],
    keeps,
    durationMs: media.durationMs,
    keptMs: span,
    removedMs: Math.max(0, media.durationMs - span),
    cutCount: keeps.length - 1,
  };
  const job = enqueueJob({
    type: "media_cut",
    projectId: media.projectId,
    mediaId: media.id,
    payload: payload as unknown as Record<string, unknown>,
    maxAttempts: 1,
    stage: "숏폼 파일을 만들 차례를 기다리는 중이에요",
  });
  return { job: toJobDTO(job) };
}

// ───────────────────────── 다음 단계가 읽는 함수 ─────────────────────────

export interface EditVisualSource {
  mediaId: string;
  mediaName: string;
  /** 숏폼 후보 (세로 커버·카드·모션용) */
  highlights: Array<Pick<Highlight, "id" | "title" | "reason" | "startMs" | "endMs"> & { quote: string; approved: boolean; isDemo: boolean }>;
  /** 블로그 원고의 제목·부제 (기사 대표 이미지용) */
  article: { title: string; subtitle: string; approved: boolean; isDemo: boolean } | null;
}

/** 블로그 원고 → 제목(첫 # 줄 또는 첫 줄)·부제(다음 첫 문단) */
export function articleHead(blog: string): { title: string; subtitle: string } | null {
  const rows = blog.split("\n").map((r) => r.trim()).filter((r) => r && !/^\[데모\]/.test(r) && !/^>/.test(r));
  if (!rows.length) return null;
  const at = rows.findIndex((r) => /^#\s+/.test(r));
  const title = (at >= 0 ? rows[at]! : rows[0]!).replace(/^#+\s*/, "");
  const rest = rows.slice((at >= 0 ? at : 0) + 1).find((r) => !/^#/.test(r)) ?? "";
  return { title: title.slice(0, 120), subtitle: rest.slice(0, 200) };
}

/** 비주얼(Higgsfield) 단계가 읽는 촬영본 편집 데이터 — Higgsfield 는 여기서 부르지 않는다 */
export function listEditForVisuals(projectId: string): EditVisualSource[] {
  const rows = getDb()
    .select({ edit: mediaEdits, mediaName: mediaFiles.originalName })
    .from(mediaEdits)
    .innerJoin(mediaFiles, eq(mediaFiles.id, mediaEdits.mediaId))
    .where(eq(mediaEdits.projectId, projectId))
    .orderBy(desc(mediaEdits.updatedAt))
    .all();
  return rows.flatMap(({ edit, mediaName }) => {
    const dto = toEditDTO(edit);
    const highlights = dto.highlights.map((h) => ({
      id: h.id,
      title: h.title,
      reason: h.reason,
      startMs: h.startMs,
      endMs: h.endMs,
      quote: dto.lines.slice(h.startLine - 1, h.endLine).filter((l) => !l.cut).map((l) => l.text).join(" ").slice(0, 300),
      approved: Boolean(dto.approvals.highlights),
      isDemo: Boolean(dto.highlightsMeta?.isDemo),
    }));
    const head = dto.scripts?.blog ? articleHead(dto.scripts.blog) : null;
    const article = head ? { ...head, approved: Boolean(dto.approvals.scripts), isDemo: Boolean(dto.scriptsMeta?.isDemo) } : null;
    if (!highlights.length && !article) return [];
    return [{ mediaId: edit.mediaId, mediaName, highlights, article }];
  });
}

export interface EditDeliverable {
  /** csv · srt_source · srt · highlights · script_blog · script_newsletter · script_thread */
  kind: string;
  fileName: string;
  mimeType: string;
  /** 바로 만든 글 (md) */
  body?: string;
  /** 이미 만든 내보낸 파일 (컷 리스트·자막) */
  export?: ExportDTO;
}

/**
 * 검수·내보내기 단계가 읽는 결과물 묶음.
 *  - 컷 리스트 CSV · 자막 2종: '내보낸 파일'에 만든 가장 최근 것 (아직 안 만들었으면 missing 에 사유)
 *  - 숏폼 후보 MD · 텍스트 원고 3종 MD: 지금 내용으로 만든다(승인 시각·확인 필요 표시 포함)
 */
export async function buildEditDeliverables(mediaId: string): Promise<{ files: EditDeliverable[]; missing: Array<{ kind: string; reason: string }>; approvals: EditResponse["edit"]["approvals"] }> {
  const media = requireMedia(mediaId);
  const project = requireProject(media.projectId);
  const edit = getEditDTO(media.id);
  const files: EditDeliverable[] = [];
  const missing: Array<{ kind: string; reason: string }> = [];
  const base = media.originalName.replace(/\.[^.]+$/, "");

  const rows = getDb()
    .select()
    .from(exportsTable)
    .where(and(eq(exportsTable.mediaId, media.id), eq(exportsTable.scope, "cut")))
    .orderBy(desc(exportsTable.createdAt))
    .all();
  const pick = (kind: string, test: (o: Record<string, unknown>, format: string) => boolean) => {
    const row = rows.find((r) => test((r.options ?? {}) as Record<string, unknown>, r.format));
    if (row) files.push({ kind, fileName: row.fileName, mimeType: row.mimeType, export: toExportDTO(row) });
    else missing.push({ kind, reason: "아직 만들지 않았어요. ‘촬영본 편집’에서 만들어 주세요." });
  };
  pick("csv", (_o, f) => f === "csv");
  pick("srt_source", (o, f) => f === "srt" && o.subtitle === "source");
  pick("srt", (o, f) => f === "srt" && o.subtitle !== "source");

  const fmt = (ms: number) => formatDocDateTime(ms);
  if (edit.highlights.length) {
    files.push({
      kind: "highlights",
      fileName: `${project.title}_숏폼후보_${base}.md`,
      mimeType: EXPORT_FORMAT_INFO.md.mimeType,
      body: highlightsMarkdown({ projectTitle: project.title, mediaName: media.originalName, highlights: edit.highlights, isDemo: Boolean(edit.highlightsMeta?.isDemo), approvedAt: edit.approvals.highlights, formatTime: fmt }),
    });
  } else missing.push({ kind: "highlights", reason: "숏폼 후보가 없어요. ‘하이라이트 찾기’를 먼저 해 주세요." });

  const sourceText = edit.lines.map((l) => l.text).join("\n");
  for (const k of SCRIPT_KINDS) {
    if (!edit.scripts?.[k]?.trim()) {
      missing.push({ kind: `script_${k}`, reason: `${SCRIPT_LABEL[k]} 원고가 없어요.` });
      continue;
    }
    files.push({
      kind: `script_${k}`,
      fileName: `${project.title}_${SCRIPT_LABEL[k]}원고_${base}.md`,
      mimeType: EXPORT_FORMAT_INFO.md.mimeType,
      body: scriptMarkdown({ kind: k, projectTitle: project.title, scripts: edit.scripts, sourceText, facts: edit.scriptsMeta?.facts ?? [], isDemo: Boolean(edit.scriptsMeta?.isDemo), approvedAt: edit.approvals.scripts, formatTime: fmt }),
    });
  }
  return { files, missing, approvals: edit.approvals };
}

/** 내보낸 파일 내용 읽기 (검수·내보내기에서 zip 으로 묶을 때) */
export async function readDeliverableExport(d: EditDeliverable): Promise<Buffer | null> {
  if (d.body !== undefined) return Buffer.from(d.body, "utf8");
  const row = d.export ? getDb().select().from(exportsTable).where(eq(exportsTable.id, d.export.id)).get() : undefined;
  if (!row?.storagePath) return null;
  return fsp.readFile(await localFile(row.storagePath));
}
