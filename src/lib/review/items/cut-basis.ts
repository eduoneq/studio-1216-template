import "server-only";
import type { ExportRow, MediaRow } from "@/lib/db/schema";
import { listExportRows } from "@/lib/exports/repo";
import { cutSubtitleSource, type CutSubtitleSource } from "@/lib/media/edit/cut-source";
import { getMedia } from "@/lib/media/repo";
import { formatSeconds, isCutMode, isNoiseDb } from "@/lib/media/silence/options";
import type { CutPlanSettings } from "@/lib/media/silence/service";
import { requireProject } from "@/lib/projects/repo";

/**
 * 컷 반영 자막(910)·컷 리스트(600)가 같이 쓰는 기준 — 내보낸 컷 결과물에 남긴 방식(무음만·줄 삭제만·둘 다)과 설정.
 * 다시 계산은 createCut 과 같은 planCutFor 로 한다(무음 분석은 저장해 둔 것을 다시 쓰고 ffmpeg 로 자르지 않음).
 */

/** 컷 결과물의 설정. 숏폼(후보 하나만 자른 파일)·설정을 읽을 수 없는 것은 기준이 아니다 */
export function cutSettingsOf(row: ExportRow): CutPlanSettings | null {
  if (row.scope !== "cut" || !row.mediaId) return null;
  const o = (row.options ?? {}) as Record<string, unknown>;
  if (o.highlightId !== undefined) return null;
  // mode 가 없는 것은 촬영본 편집 전의 무음 빼기 결과물
  const mode = o.mode === undefined ? "silence" : isCutMode(o.mode) ? o.mode : null;
  if (!mode) return null;
  if (mode === "lines") return { mode, noiseDb: null, minSilenceMs: 0, paddingMs: 0 };
  const { noiseDb, minSilenceMs, paddingMs } = o;
  if (!isNoiseDb(noiseDb) || typeof minSilenceMs !== "number" || typeof paddingMs !== "number") return null;
  if (!Number.isFinite(minSilenceMs) || !Number.isFinite(paddingMs) || minSilenceMs < 0 || paddingMs < 0) return null;
  return { mode, noiseDb, minSilenceMs, paddingMs };
}

/** 가장 최근 컷 결과물 (accept 로 더 고를 수 있다) */
export function latestCutExport(projectId: string, accept?: (settings: CutPlanSettings, row: ExportRow) => boolean): { row: ExportRow; settings: CutPlanSettings } | null {
  for (const row of listExportRows(projectId)) {
    const settings = cutSettingsOf(row);
    if (settings && (!accept || accept(settings, row))) return { row, settings };
  }
  return null;
}

export interface CutBasis {
  media: MediaRow & { audioPath: string; durationMs: number };
  subtitle: CutSubtitleSource;
  settings: CutPlanSettings;
}

/**
 * 다시 계산할 재료. 녹음이 준비되지 않았거나 시간이 있는 줄이 없으면 null.
 * 줄 삭제가 들어가는데 승인한 뒤 전사문이 바뀌었으면 EDIT_STALE 을 던진다(등록부가 그 항목만 '아직 없음'과 까닭으로 보여 준다).
 */
export function cutBasisFor(projectId: string, mediaId: string, settings: CutPlanSettings): CutBasis | null {
  const media = getMedia(mediaId);
  if (!media || media.projectId !== projectId || media.status !== "ready" || !media.audioPath || !media.durationMs) return null;
  const subtitle = cutSubtitleSource(requireProject(projectId), media, settings.mode);
  if (!subtitle.transcript?.hasTimestamps) return null;
  return { media: media as CutBasis["media"], subtitle, settings };
}

/** 상태 옆 설명 — 예: '무음 빼기 설정 기준 (최소 무음 0.8초 · 여백 0.2초)' */
export function cutSettingsNote(s: CutPlanSettings, cutLines: number): string {
  const silence = `최소 무음 ${formatSeconds(s.minSilenceMs)} · 여백 ${formatSeconds(s.paddingMs)}`;
  if (s.mode === "lines") return `줄 삭제 ${cutLines}줄 기준 (무음은 빼지 않음)`;
  if (s.mode === "both") return `무음 + 줄 삭제 ${cutLines}줄 기준 (${silence})`;
  return `무음 빼기 설정 기준 (${silence})`;
}
