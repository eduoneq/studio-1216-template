import "server-only";
import type { JobHandler } from "@/lib/jobs/types";
import { getMedia } from "@/lib/media/repo";
import { requireProject } from "@/lib/projects/repo";
import { AppError } from "@/lib/server/errors";
import { logEvent } from "@/lib/server/events";
import { cleanLine } from "@/lib/exports/model";
import { runEditAi } from "./ai";
import { EDIT_AI_KINDS, EDIT_AI_LABEL, MAX_SCRIPT_CHARS, applyCutPicks, resolveHighlights, type EditAiKind, type EditScripts } from "./model";
import { getEditRowById, normalizeLines, updateEditRow } from "./repo";

/**
 * 작업 edit_ai — 촬영본 편집 AI (targetId = "<편집 id>:<종류>", payload { kind, linesRev }).
 *  - 결과는 저장 직전에 다시 읽은 목록에 맞춘다: 그 사이 목록을 새로 불러왔으면(linesRev 다름) 결과를 버리고 사유와 함께 실패
 *  - 불필요 구간: 이전 AI·데모 표시는 지우고 직접 표시는 그대로, 없는 줄 번호는 버리고 개수를 남긴다
 *  - 하이라이트: 줄 경계로 시간을 맞추고 없는 번호·역순·시간 없는 줄은 버린다
 *  - 원고: 세 원고를 바꾸고 원고 버전을 올린다(화면에서 고치던 원고는 저장 시 409)
 *  - 바뀐 내용의 승인은 풀린다
 */

export const EDIT_AI_MAX_ATTEMPTS = 2;

export interface EditAiPayload {
  kind: EditAiKind;
  linesRev: number;
}

export function parseEditAiPayload(raw: Record<string, unknown>): EditAiPayload {
  const kind = raw.kind;
  const linesRev = Number(raw.linesRev);
  if (!EDIT_AI_KINDS.includes(kind as EditAiKind) || !Number.isInteger(linesRev)) throw new AppError("EDIT_BAD_PAYLOAD", "편집 AI 설정을 읽지 못했어요. 다시 시작해 주세요.");
  return { kind: kind as EditAiKind, linesRev };
}

const LINES_CHANGED = () => new AppError("EDIT_LINES_CHANGED", "그 사이 자막 목록을 새로 불러와서 결과를 버렸어요. 다시 해 주세요.");

function abortIfNeeded(signal: AbortSignal): void {
  if (signal.aborted) {
    const err = new Error("작업을 취소했어요.");
    err.name = "AbortError";
    throw err;
  }
}

function cleanScript(s: unknown): string {
  return typeof s === "string" ? s.normalize("NFC").replace(/\r\n?/g, "\n").trim().slice(0, MAX_SCRIPT_CHARS) : "";
}

export const editAiHandler: JobHandler = {
  type: "edit_ai",
  concurrency: 2,
  defaultMaxAttempts: EDIT_AI_MAX_ATTEMPTS,

  async run(ctx) {
    const { job, signal } = ctx;
    const editId = (job.targetId ?? "").split(":")[0] ?? "";
    const row = getEditRowById(editId);
    if (!row) throw new AppError("NOT_FOUND", "편집 내용을 찾지 못했어요. 녹음이 지워졌을 수 있어요.");
    const payload = parseEditAiPayload(job.payload);
    if (row.linesRev !== payload.linesRev) throw LINES_CHANGED();
    const media = getMedia(row.mediaId);
    if (!media) throw new AppError("NOT_FOUND", "녹음이 삭제됐어요.");
    const project = requireProject(row.projectId);
    const label = EDIT_AI_LABEL[payload.kind];
    const lines = normalizeLines(row.lines);
    const durationMs = media.durationMs ?? 0;

    ctx.progress(0.1, label.running);
    const base = { project, lines, durationMs, signal };
    const at = () => Date.now();
    let summary = "";
    let result: Record<string, unknown> = { kind: payload.kind };

    if (payload.kind === "cuts") {
      const r = await runEditAi("cuts", base);
      abortIfNeeded(signal);
      ctx.progress(0.9, "결과를 저장하는 중이에요");
      updateEditRow(row.id, (cur) => {
        if (cur.linesRev !== payload.linesRev) throw LINES_CHANGED();
        const applied = applyCutPicks(normalizeLines(cur.lines), r.data.picks, r.isDemo ? "demo" : "ai");
        summary = `${applied.applied}줄을 표시했어요${applied.dropped ? ` · 목록에 없는 번호 ${applied.dropped}개는 버렸어요` : ""}`;
        result = { ...result, applied: applied.applied, dropped: applied.dropped };
        return { lines: applied.lines as unknown[], cutMeta: { at: at(), provider: r.provider, model: r.model, isDemo: r.isDemo, dropped: applied.dropped, applied: applied.applied }, cutApprovedAt: null };
      });
    } else if (payload.kind === "highlights") {
      const r = await runEditAi("highlights", base);
      abortIfNeeded(signal);
      ctx.progress(0.9, "결과를 저장하는 중이에요");
      updateEditRow(row.id, (cur) => {
        if (cur.linesRev !== payload.linesRev) throw LINES_CHANGED();
        const resolved = resolveHighlights(normalizeLines(cur.lines), r.data.highlights, durationMs);
        summary = `숏폼 후보 ${resolved.highlights.length}개${resolved.dropped ? ` · 맞지 않는 후보 ${resolved.dropped}개는 버렸어요` : ""}`;
        result = { ...result, count: resolved.highlights.length, dropped: resolved.dropped };
        return {
          highlights: resolved.highlights as unknown[],
          highlightsMeta: { at: at(), provider: r.provider, model: r.model, isDemo: r.isDemo, dropped: resolved.dropped },
          highlightsApprovedAt: null,
        };
      });
    } else {
      const r = await runEditAi("scripts", base);
      abortIfNeeded(signal);
      ctx.progress(0.9, "결과를 저장하는 중이에요");
      const scripts: EditScripts = { blog: cleanScript(r.data.blog), newsletter: cleanScript(r.data.newsletter), thread: cleanScript(r.data.thread) };
      if (!scripts.blog && !scripts.newsletter && !scripts.thread) throw new AppError("AI_EMPTY", "원고가 비어 있어요. 다시 만들어 주세요.", { retryable: true });
      const facts = [...new Set((r.data.facts ?? []).map((f) => cleanLine(f).slice(0, 60)).filter(Boolean))].slice(0, 50);
      updateEditRow(row.id, (cur) => ({
        scripts,
        scriptsMeta: { at: at(), provider: r.provider, model: r.model, isDemo: r.isDemo, dropped: 0, facts },
        scriptsVersion: cur.scriptsVersion + 1,
        scriptsApprovedAt: null,
      }));
      summary = "블로그·뉴스레터·스레드 원고";
    }

    logEvent({ projectId: project.id, mediaId: media.id, type: "edit.ai", level: "success", message: `${media.originalName}: ${label.done} — ${summary}` });
    return result;
  },

  onFail(job, error) {
    logEvent({ projectId: job.projectId, mediaId: job.mediaId, type: "edit.ai.failed", level: "error", message: `촬영본 편집 AI 를 마치지 못했어요 — ${error.message}` });
  },
};
