"use client";

import * as React from "react";
import { Captions, ChevronDown, Download, FileText, Info, ScrollText, TriangleAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/controls";
import { DemoBadge } from "@/components/common/status";
import { EmptyState } from "@/components/common/empty-state";
import { EMPTY_ART } from "@/lib/brand";
import { useWorkspaceNav } from "@/lib/client/workspace-nav";
import { EXPORT_FORMAT_INFO, exportBlockReason, type CreateExportBody, type ExportAvailability, type ExportBlockReason } from "@/lib/exports/catalog";
import type { ExportFormat, ExportScope, ProjectDTO } from "@/lib/types";
import { cn } from "@/lib/utils";
import { ExportForm } from "./export-form";
import { ALL_MEDIA, pickMedia } from "./export-helpers";
import { useRunExport } from "./use-exports";

type PresetId = "transcript-txt" | "report-docx" | "transcript-srt";

interface Preset {
  id: PresetId;
  label: string;
  scope: ExportScope;
  format: ExportFormat;
  note: string;
  icon: React.ElementType;
}

/** 자주 쓰는 3가지 — 누르면 바로 만들고 내려받는다 (나머지는 '다른 형식') */
const PRESETS: Preset[] = [
  { id: "transcript-txt", label: "전사문", scope: "transcript", format: "txt", note: "시간·화자 포함", icon: FileText },
  { id: "report-docx", label: "정리 보고서", scope: "report", format: "docx", note: "요약·핵심 발언·다음 질문", icon: ScrollText },
  { id: "transcript-srt", label: "자막", scope: "transcript", format: "srt", note: "영상 편집기·플레이어용", icon: Captions },
];

export function ExportPresets({ project, available }: { project: ProjectDTO; available: ExportAvailability }) {
  const nav = useWorkspaceNav();
  const { create, run } = useRunExport(project.id);
  const [mediaChoice, setMediaChoice] = React.useState("");
  const [moreOpen, setMoreOpen] = React.useState(false);
  const transcripts = available.transcripts;

  // 녹음이 둘 이상일 때만 고른다. 자막은 한 녹음씩 (모든 녹음이면 문장 시간이 있는 첫 녹음)
  const canAll = transcripts.length > 1;
  const media = pickMedia(mediaChoice, available, { canAll, subtitle: false });
  const textMedia = media && media !== ALL_MEDIA ? media : null;
  const subtitleMedia = media === ALL_MEDIA ? pickMedia("", available, { canAll: false, subtitle: true }) || null : textMedia;

  const bodies: Record<PresetId, CreateExportBody> = {
    "transcript-txt": { scope: "transcript", format: "txt", mediaId: textMedia, options: { timestamps: true, speakers: true } },
    "report-docx": { scope: "report", format: "docx", mediaId: null, options: { includeTranscript: false } },
    "transcript-srt": { scope: "transcript", format: "srt", mediaId: subtitleMedia, options: { speakers: true } },
  };
  const blocks = Object.fromEntries(
    PRESETS.map((p) => [p.id, exportBlockReason(available, { scope: p.scope, format: p.format, mediaId: bodies[p.id].mediaId ?? null, includeTranscript: false })]),
  ) as Record<PresetId, ExportBlockReason | null>;
  // 같은 사유는 한 번만 (전사문이 없으면 전사문·자막이 같은 이유로 막힌다)
  const reasons: Array<{ labels: string[]; block: ExportBlockReason }> = [];
  for (const p of PRESETS) {
    const b = blocks[p.id];
    if (!b) continue;
    const same = reasons.find((r) => r.block.code === b.code);
    if (same) same.labels.push(p.label);
    else reasons.push({ labels: [p.label], block: b });
  }

  const hasDemo = transcripts.some((t) => t.isDemo) || Boolean(available.draft?.isDemo) || available.qa.demo > 0;
  const stale = Boolean(available.draft?.hasContent && available.draft.stale);
  const nothing = !transcripts.length && !available.draft?.hasContent && available.qa.completed === 0;

  if (nothing) {
    return (
      <section aria-labelledby="export-quick-title" className="grid gap-4" data-testid="export-presets">
        <h2 id="export-quick-title" className="sr-only">
          바로 내려받기
        </h2>
        <EmptyState
          compact
          image={EMPTY_ART.export}
          title="아직 내보낼 전사문이 없어요"
          description="받아쓰기를 마치면 전사문·정리 보고서·자막을 바로 내려받을 수 있어요"
          action={
            <Button variant="outline" onClick={() => nav.goTo({ tab: "files" })}>
              녹음으로 이동
            </Button>
          }
        />
      </section>
    );
  }

  const pendingId = create.isPending && create.variables ? PRESETS.find((p) => p.scope === create.variables!.scope && p.format === create.variables!.format)?.id : undefined;

  return (
    <section aria-labelledby="export-quick-title" className="grid grid-cols-1 gap-4" data-testid="export-presets">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h2 id="export-quick-title" className="text-base font-semibold">
            바로 내려받기
          </h2>
          <p className="mt-0.5 text-sm text-muted-foreground">누르면 바로 만들어 내려받아요. 만든 파일은 아래 ‘내보낸 파일’에 남아요</p>
        </div>
        {transcripts.length > 1 ? (
          <div className="grid gap-1 sm:w-64">
            <span className="text-xs text-muted-foreground" aria-hidden>
              녹음
            </span>
            <Select
              aria-label="내려받을 녹음"
              value={media || undefined}
              onValueChange={setMediaChoice}
              options={[
                ...transcripts.map((t) => ({ value: t.mediaId, label: t.mediaName, description: t.isDemo ? "데모" : undefined })),
                { value: ALL_MEDIA, label: "모든 녹음을 한 문서로", description: "자막은 첫 녹음만" },
              ]}
            />
          </div>
        ) : null}
      </div>

      {hasDemo || stale ? (
        <div className="grid gap-1.5 text-sm">
          {hasDemo ? (
            <p className="flex flex-wrap items-center gap-2" data-testid="export-demo-note">
              <DemoBadge />
              <span>데모 결과예요. 실제 받아쓰기가 아니에요. 내보낸 파일 이름과 내용에도 ‘데모’가 붙어요</span>
            </p>
          ) : null}
          {stale ? (
            <p className="flex items-start gap-2 text-warning">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>정리를 만든 뒤 전사문이 바뀌었어요. 정리 보고서에 ‘다시 만들기 권장’이 들어가요</span>
            </p>
          ) : null}
        </div>
      ) : null}

      <div className="grid gap-2 sm:grid-cols-3" role="group" aria-label="자주 쓰는 형식">
        {PRESETS.map((p) => {
          const fmt = EXPORT_FORMAT_INFO[p.format].label;
          const pending = pendingId === p.id;
          return (
            <Button
              key={p.id}
              type="button"
              variant="outline"
              size="lg"
              className="h-auto min-h-14 justify-start gap-3 px-4 py-2.5 text-left"
              disabled={Boolean(blocks[p.id]) || (create.isPending && !pending)}
              loading={pending}
              onClick={() => run(bodies[p.id])}
              aria-label={`${p.label} ${fmt} 내려받기`}
              data-testid="export-preset"
              data-preset={p.id}
            >
              {pending ? null : <p.icon className="text-muted-foreground" aria-hidden />}
              <span className="grid min-w-0 flex-1 gap-0.5">
                <span className="flex items-center gap-2">
                  <span className="font-medium">{p.label}</span>
                  <Badge variant="neutral">{fmt}</Badge>
                </span>
                <span className="truncate text-xs font-normal text-muted-foreground">{p.note}</span>
              </span>
              <Download className="text-muted-foreground" aria-hidden />
            </Button>
          );
        })}
      </div>

      {reasons.length ? (
        <ul className="grid gap-1.5" data-testid="export-preset-reasons">
          {reasons.map(({ labels, block }) => (
            <li key={block.code} className="flex flex-wrap items-start gap-x-2 gap-y-1 text-sm text-muted-foreground" data-code={block.code}>
              <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="font-medium text-foreground">{labels.join("·")}</span> {block.message}
              </span>
              {block.tab ? (
                <Button type="button" variant="link" size="xs" className="h-auto p-0" onClick={() => nav.goTo({ tab: block.tab! })}>
                  {block.tabLabel ?? "이동"}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      <div className="grid gap-3">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="-ml-2 w-fit text-muted-foreground hover:text-foreground"
          aria-expanded={moreOpen}
          aria-controls="export-more"
          onClick={() => setMoreOpen((o) => !o)}
          data-testid="export-more-toggle"
        >
          <ChevronDown className={cn("transition-transform duration-200", moreOpen && "rotate-180")} aria-hidden />
          다른 형식
        </Button>
        <div id="export-more" className={moreOpen ? "enter" : undefined} hidden={!moreOpen}>
          {moreOpen ? <ExportForm project={project} available={available} /> : null}
        </div>
      </div>
    </section>
  );
}
