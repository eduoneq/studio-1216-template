import "server-only";
import { EXPORT_FORMAT_INFO } from "@/lib/exports/catalog";
import { buildExportFileName } from "@/lib/exports/filename";
import { formatDocDateTime } from "@/lib/exports/time";
import { SCRIPT_KINDS, SCRIPT_LABEL, type EditApprovalSummary } from "@/lib/media/edit/model";
import { buildCutCsv, highlightsMarkdown, labelCutSegments, scriptMarkdown } from "@/lib/media/edit/render";
import { getEditApproval, getEditDTO } from "@/lib/media/edit/repo";
import { getMedia } from "@/lib/media/repo";
import { CUT_MODE_INFO } from "@/lib/media/silence/options";
import { planCutFor, type CutPlanSettings } from "@/lib/media/silence/service";
import { requireProject } from "@/lib/projects/repo";
import { AppError } from "@/lib/server/errors";
import type { ReviewItem } from "../registry";
import { cutBasisFor, cutSettingsNote, latestCutExport } from "./cut-basis";

/**
 * 촬영본 편집(내보내기 탭 '촬영본 편집') — 승인 체크 3개가 승인이다 (media_edits.*_approved_at).
 *  - 기준 녹음: 녹음이 여럿이면 그 내용이 있는 가장 최근 편집 하나 (getEditApproval 순서)
 *  - 컷 리스트: 삭제 표시를 승인한 녹음. 그 녹음의 마지막 '줄 삭제만·둘 다' 결과물 설정으로, 없으면 '줄 삭제만'으로 다시 계산
 *  - 숏폼 후보 · 텍스트 원고: 지금 내용으로 만든다(승인 시각 · 확인 필요 표시 포함)
 */

const PLACE = { tab: "archive", label: "촬영본 편집에서 승인하기", anchor: "silence-title" };
const GROUP = "편집";
const LINES_ONLY: CutPlanSettings = { mode: "lines", noiseDb: null, minSilenceMs: 0, paddingMs: 0 };
const fmt = (ms: number) => formatDocDateTime(ms);

function latestEdit(projectId: string, test: (a: EditApprovalSummary) => boolean): EditApprovalSummary | null {
  return getEditApproval(projectId).find(test) ?? null;
}

function mediaNameOf(mediaId: string, fallback: string): string {
  return getMedia(mediaId)?.originalName ?? fallback;
}

// ───────────────────────── 600 컷 리스트 ─────────────────────────

function cutListBasis(projectId: string) {
  const edits = getEditApproval(projectId).filter((a) => a.cutLines > 0);
  if (!edits.length) return null;
  const made = latestCutExport(projectId, (s, row) => s.mode !== "silence" && edits.some((a) => a.mediaId === row.mediaId));
  const summary = (made && edits.find((a) => a.mediaId === made.row.mediaId)) || edits[0]!;
  const basis = cutBasisFor(projectId, summary.mediaId, made?.settings ?? LINES_ONLY);
  return basis ? { summary, basis } : null;
}

export const editCutListItem: ReviewItem = {
  id: "edit.cutList",
  label: "컷 리스트",
  format: "csv",
  group: GROUP,
  order: 600,
  place: PLACE,
  getApproval: (projectId) => {
    const b = cutListBasis(projectId);
    if (!b) return null;
    const approved = Boolean(b.summary.cutApprovedAt);
    return {
      approved,
      approvedAt: b.summary.cutApprovedAt,
      reason: approved ? undefined : "촬영본 편집에서 삭제 표시를 확인하고 ‘컷 구간을 확인했고 승인합니다’를 체크하면 내보낼 수 있어요.",
      note: `${cutSettingsNote(b.basis.settings, b.summary.cutLines)} · ${b.basis.media.originalName}`,
    };
  },
  render: async (projectId) => {
    const project = requireProject(projectId);
    const b = cutListBasis(projectId);
    if (!b) throw new AppError("REVIEW_ITEM_EMPTY", "삭제 표시한 줄이 아직 없어요.", { status: 409 });
    const { media, subtitle, settings } = b.basis;
    const { plan, silencePlan, lineCuts } = await planCutFor(media, subtitle, settings);
    if (!plan.keeps.length) throw new AppError("ALL_SILENT", "빼고 나면 남는 구간이 없어요.", { status: 409 });
    // createCut 의 컷 리스트 CSV 와 같은 내용 · 같은 이름
    return {
      fileName: buildExportFileName({ projectTitle: project.title, scope: "cut", format: "csv", mediaName: media.originalName, label: CUT_MODE_INFO[settings.mode].fileLabel }),
      mime: EXPORT_FORMAT_INFO.csv.mimeType,
      body: buildCutCsv(labelCutSegments(plan, { silences: silencePlan?.removed ?? [], lineCuts })),
      mediaId: media.id,
      sources: subtitle.sources,
      demo: false,
    };
  },
};

// ───────────────────────── 700 숏폼 후보 ─────────────────────────

export const editShortformItem: ReviewItem = {
  id: "edit.shortform",
  label: "숏폼 후보",
  format: "md",
  group: GROUP,
  order: 700,
  place: PLACE,
  visuals: true,
  getApproval: (projectId) => {
    const a = latestEdit(projectId, (x) => x.highlights > 0);
    if (!a) return null;
    const edit = getEditDTO(a.mediaId);
    const approved = Boolean(a.highlightsApprovedAt);
    const notes = [`후보 ${a.highlights}개`, edit.highlightsMeta?.isDemo ? "데모 결과" : null, a.mediaName];
    return {
      approved,
      approvedAt: a.highlightsApprovedAt,
      reason: approved ? undefined : "촬영본 편집에서 후보를 들어 보고 ‘숏폼 후보를 확인했습니다’를 체크하면 내보낼 수 있어요.",
      note: notes.filter(Boolean).join(" · "),
    };
  },
  render: (projectId) => {
    const project = requireProject(projectId);
    const a = latestEdit(projectId, (x) => x.highlights > 0);
    if (!a) throw new AppError("REVIEW_ITEM_EMPTY", "숏폼 후보가 아직 없어요.", { status: 409 });
    const edit = getEditDTO(a.mediaId);
    const mediaName = mediaNameOf(a.mediaId, a.mediaName);
    const demo = Boolean(edit.highlightsMeta?.isDemo);
    return {
      fileName: buildExportFileName({ projectTitle: project.title, scope: "cut", format: "md", mediaName, label: "숏폼후보", demo }),
      mime: EXPORT_FORMAT_INFO.md.mimeType,
      body: highlightsMarkdown({ projectTitle: project.title, mediaName, highlights: edit.highlights, isDemo: demo, approvedAt: edit.approvals.highlights, formatTime: fmt }),
      mediaId: a.mediaId,
      demo,
    };
  },
};

// ───────────────────────── 800 텍스트 원고 3종 ─────────────────────────

export const editTextsItem: ReviewItem = {
  id: "edit.texts",
  label: "텍스트 원고 3종",
  format: "md",
  group: GROUP,
  order: 800,
  place: PLACE,
  visuals: true,
  getApproval: (projectId) => {
    const a = latestEdit(projectId, (x) => x.hasScripts);
    if (!a) return null;
    const edit = getEditDTO(a.mediaId);
    const kinds = SCRIPT_KINDS.filter((k) => edit.scripts?.[k]?.trim()).map((k) => SCRIPT_LABEL[k]);
    const approved = Boolean(a.scriptsApprovedAt);
    const notes = [kinds.join("·"), a.uncheckedFacts ? `확인 필요 ${a.uncheckedFacts}곳` : null, edit.scriptsMeta?.isDemo ? "데모 결과" : null, a.mediaName];
    return {
      approved,
      approvedAt: a.scriptsApprovedAt,
      reason: approved ? undefined : "촬영본 편집에서 원고를 확인하고 ‘원고의 사실과 표현을 확인했고 승인합니다’를 체크하면 내보낼 수 있어요.",
      note: notes.filter(Boolean).join(" · "),
    };
  },
  render: (projectId) => {
    const project = requireProject(projectId);
    const a = latestEdit(projectId, (x) => x.hasScripts);
    const edit = a ? getEditDTO(a.mediaId) : null;
    if (!a || !edit?.scripts) throw new AppError("REVIEW_ITEM_EMPTY", "텍스트 원고가 아직 없어요.", { status: 409 });
    const scripts = edit.scripts;
    const demo = Boolean(edit.scriptsMeta?.isDemo);
    const sourceText = edit.lines.map((l) => l.text).join("\n");
    // 한 파일에 원고 3종을 차례로 (원고마다 머리에 확인 시각 · 확인 필요)
    const body = SCRIPT_KINDS.filter((k) => scripts[k]?.trim())
      .map((k) => scriptMarkdown({ kind: k, projectTitle: project.title, scripts, sourceText, facts: edit.scriptsMeta?.facts ?? [], isDemo: demo, approvedAt: edit.approvals.scripts, formatTime: fmt }).trim())
      .join("\n\n");
    return {
      fileName: buildExportFileName({ projectTitle: project.title, scope: "cut", format: "md", mediaName: mediaNameOf(a.mediaId, a.mediaName), label: "텍스트원고", demo }),
      mime: EXPORT_FORMAT_INFO.md.mimeType,
      body: `${body}\n`,
      mediaId: a.mediaId,
      demo,
    };
  },
};
