import "server-only";
import { EXPORT_FORMAT_INFO, resolveExportOptions } from "@/lib/exports/catalog";
import { buildExportFileName } from "@/lib/exports/filename";
import { renderExport, renderSrt } from "@/lib/exports/formatters";
import type { ExportTranscript } from "@/lib/exports/model";
import { loadExportContext } from "@/lib/exports/repo";
import { CUT_MODE_INFO } from "@/lib/media/silence/options";
import { cutSubtitleTranscript, planCutFor } from "@/lib/media/silence/service";
import { requireProject } from "@/lib/projects/repo";
import { AppError } from "@/lib/server/errors";
import type { ReviewItem } from "../registry";
import { cutBasisFor, cutSettingsNote, latestCutExport } from "./cut-basis";

/**
 * 자막 2종 — 승인 대상이 아니다('함께 담기'). 전체 묶음에 원본 타임코드 / 컷 반영 타임코드 .srt 로 들어간다.
 *  - 기준 녹음: 마지막으로 컷 결과물(무음 빼기·촬영본 편집)을 만든 녹음, 없으면 시간이 있는 첫 전사문의 녹음 (녹음 순서)
 *  - 컷 반영: 마지막 컷 결과물의 방식(무음만·줄 삭제만·둘 다)과 설정(민감도·최소 무음·여백)으로 createCut 과 같이 다시 계산한다.
 *    무음 분석은 저장해 둔 것을 다시 쓰고(ffmpeg 를 다시 돌리지 않음), 줄 삭제는 지금 승인된 삭제 표시를 쓴다
 */

function timedTranscripts(projectId: string): ExportTranscript[] {
  const project = requireProject(projectId);
  return loadExportContext(project, { scope: "transcript", mediaId: null }).transcripts.filter((t) => t.hasTimestamps);
}

function basisTranscript(projectId: string): ExportTranscript | null {
  const ts = timedTranscripts(projectId);
  const cutMedia = latestCutExport(projectId)?.row.mediaId;
  return ts.find((t) => t.mediaId === cutMedia) ?? ts[0] ?? null;
}

export const originalSubtitleItem: ReviewItem = {
  id: "subtitles.original",
  label: "자막 (원본 타임코드)",
  format: "srt",
  group: "자막",
  order: 900,
  kind: "include",
  place: { tab: "editor", label: "전사문 탭 열기" },
  getApproval: (projectId) => {
    const t = basisTranscript(projectId);
    if (!t) return null;
    return { approved: true, approvedAt: null, note: `${t.mediaName} 기준${t.isDemo ? " · 데모 전사" : ""}` };
  },
  render: async (projectId) => {
    const project = requireProject(projectId);
    const t = basisTranscript(projectId);
    if (!t) throw new AppError("REVIEW_ITEM_EMPTY", "시간이 있는 전사문이 아직 없어요.", { status: 409 });
    const ctx = loadExportContext(project, { scope: "transcript", mediaId: t.mediaId });
    const rendered = await renderExport(ctx, "transcript", "srt", resolveExportOptions("transcript", "srt", null));
    return {
      fileName: buildExportFileName({ projectTitle: project.title, scope: "transcript", format: "srt", mediaName: t.mediaName, demo: rendered.containsDemo }),
      mime: EXPORT_FORMAT_INFO.srt.mimeType,
      body: rendered.body,
      mediaId: t.mediaId,
      sources: [{ mediaId: t.mediaId, transcriptId: t.transcriptId, version: t.version }],
      demo: rendered.containsDemo,
    };
  },
};

/** 컷 반영 자막에 쓸 녹음·자막 줄·설정 (없으면 null) */
function cutBasis(projectId: string) {
  const cut = latestCutExport(projectId);
  return cut ? cutBasisFor(projectId, cut.row.mediaId!, cut.settings) : null;
}

export const cutSubtitleItem: ReviewItem = {
  id: "subtitles.cut",
  label: "자막 (컷 반영 타임코드)",
  format: "srt",
  group: "자막",
  order: 910,
  kind: "include",
  place: { tab: "archive", label: "촬영본 편집에서 만들기", anchor: "silence-title" },
  getApproval: (projectId) => {
    const b = cutBasis(projectId);
    if (!b) return null;
    const note = `${cutSettingsNote(b.settings, b.subtitle.lines.filter((l) => l.cut).length)} · ${b.media.originalName}`;
    // 줄 삭제가 들어간 결과물인데 그 뒤 삭제 표시를 바꿔 승인이 풀렸으면 담지 않는다
    if (b.settings.mode !== "silence" && !b.subtitle.row?.cutApprovedAt) {
      return { approved: false, approvedAt: null, reason: "촬영본 편집의 컷 구간 승인이 풀렸어요. 삭제 표시를 확인하고 다시 체크하면 함께 담을 수 있어요.", note };
    }
    return { approved: true, approvedAt: null, note };
  },
  render: async (projectId) => {
    const project = requireProject(projectId);
    const b = cutBasis(projectId);
    if (!b) throw new AppError("REVIEW_ITEM_EMPTY", "컷 결과가 아직 없어요. 내보내기 탭의 '촬영본 편집'에서 먼저 만들어 주세요.", { status: 409 });
    const { plan } = await planCutFor(b.media, b.subtitle, b.settings);
    if (!plan.keeps.length) {
      throw new AppError("ALL_SILENT", b.settings.mode === "silence" ? "이 설정으로는 녹음 전체가 무음으로 보여요." : "빼고 나면 남는 구간이 없어요.", { status: 409 });
    }
    const moved = cutSubtitleTranscript(b.subtitle, plan, b.settings.mode);
    if (!moved) throw new AppError("REVIEW_ITEM_EMPTY", "시간이 있는 자막 줄이 아직 없어요.", { status: 409 });
    return {
      fileName: buildExportFileName({ projectTitle: project.title, scope: "cut", format: "srt", mediaName: b.media.originalName, label: CUT_MODE_INFO[b.settings.mode].fileLabel, demo: b.subtitle.isDemo }),
      mime: EXPORT_FORMAT_INFO.srt.mimeType,
      body: renderSrt(moved, { speakers: true }),
      mediaId: b.media.id,
      sources: b.subtitle.sources,
      demo: b.subtitle.isDemo,
    };
  },
};
