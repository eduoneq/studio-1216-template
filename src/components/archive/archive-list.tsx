"use client";

import * as React from "react";
import { Braces, Captions, CheckSquare, Download, Eye, FileArchive, FileCode, FileMusic, FileSpreadsheet, FileText, FileType, Film, History, Link2, ListVideo, Mail, MoreHorizontal, NotebookText, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/controls";
import { ConfirmDialog } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Tooltip } from "@/components/ui/menu";
import { DemoBadge } from "@/components/common/status";
import { EmptyState } from "@/components/common/empty-state";
import { MailSendDialog } from "@/components/mail/send-dialog";
import { ShareDialog } from "@/components/share/share-dialog";
import { downloadExportsZip } from "@/components/share/use-share";
import { EMPTY_ART } from "@/lib/brand";
import { errorMessage } from "@/lib/client/api";
import { EXPORT_FORMAT_INFO, describeSources, isExportOutdated, type ExportAvailability } from "@/lib/exports/catalog";
import { formatBytes, formatDateTime } from "@/lib/format";
import type { ExportDTO, ExportFormat, ProjectDTO } from "@/lib/types";
import { DocumentViewer } from "./document-viewer";
import { useDeleteExport } from "./use-exports";

/** 형식별 아이콘 — 목록에 없는 형식은 문서 아이콘 */
const FORMAT_ICONS: Partial<Record<ExportFormat, React.ElementType>> = { txt: FileText, srt: Captions, vtt: Captions, docx: FileType, md: NotebookText, json: Braces, xml: FileCode, edl: ListVideo, m4a: FileMusic, mp4: Film, csv: FileSpreadsheet, zip: FileArchive };

/**
 * '내보낸 파일' — 이 인터뷰에서 만든 파일 한 줄 목록.
 *  - 줄마다: 다시 열기(앱 안 미리보기) · 내려받기 · 더보기(메일로 보내기 · 공유 링크 복사) · 삭제
 *  - 고르기: 여러 파일을 골라 메일로 보내기 · 묶어 받기(ZIP)
 */
export function ArchiveList({ project, exports, available }: { project: ProjectDTO; exports: ExportDTO[]; available: ExportAvailability }) {
  const [viewing, setViewing] = React.useState<ExportDTO | null>(null);
  const [deleting, setDeleting] = React.useState<ExportDTO | null>(null);
  const [selecting, setSelecting] = React.useState(false);
  const [selected, setSelected] = React.useState<Set<string>>(() => new Set());
  const [sending, setSending] = React.useState<ExportDTO[] | null>(null);
  const [sharing, setSharing] = React.useState<{ exp: ExportDTO; autoCopy: boolean } | null>(null);
  const [zipping, setZipping] = React.useState(false);
  const remove = useDeleteExport(project.id);

  // 지워진 파일은 고른 목록에서도 뺀다
  const ids = new Set(exports.map((e) => e.id));
  const picked = exports.filter((e) => selected.has(e.id));
  const pickedCount = [...selected].filter((id) => ids.has(id)).length;

  const toggle = (id: string, on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const stopSelecting = () => {
    setSelecting(false);
    setSelected(new Set());
  };

  const zip = async () => {
    if (!picked.length) return;
    setZipping(true);
    try {
      const { fileName } = await downloadExportsZip(project.id, picked.map((e) => e.id));
      toast.success("파일을 묶어 받았어요.", { description: `${fileName} 내려받기를 시작했어요.` });
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setZipping(false);
    }
  };

  const allPicked = pickedCount === exports.length && exports.length > 0;

  return (
    <section className="grid grid-cols-1 content-start gap-3 border-t pt-6" aria-labelledby="archive-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="archive-title" className="flex items-baseline gap-2 text-base font-semibold">
          내보낸 파일
          {exports.length ? <span className="tabular text-sm font-normal text-muted-foreground">{exports.length}개</span> : null}
        </h2>
        {exports.length && !selecting ? (
          <Button size="sm" variant="ghost" className="h-9 sm:h-8" onClick={() => setSelecting(true)} data-testid="archive-select">
            <CheckSquare aria-hidden /> 여러 개 고르기
          </Button>
        ) : null}
      </div>
      {selecting && exports.length ? (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2" role="toolbar" aria-label="고른 파일" data-testid="archive-selection-bar">
          <span className="tabular mr-auto text-sm" aria-live="polite">
            {pickedCount ? `${pickedCount}개 골랐어요` : "보낼 파일을 골라 주세요"}
          </span>
          <Button size="sm" variant="ghost" className="h-9 sm:h-8" onClick={() => setSelected(allPicked ? new Set() : new Set(exports.map((e) => e.id)))}>
            {allPicked ? "모두 빼기" : "모두 고르기"}
          </Button>
          <Button size="sm" variant="outline" className="h-9 sm:h-8" disabled={!pickedCount} onClick={() => setSending(picked)} data-testid="archive-selection-mail">
            <Mail aria-hidden /> 메일로 보내기
          </Button>
          <Button size="sm" variant="outline" className="h-9 sm:h-8" disabled={!pickedCount} loading={zipping} onClick={() => void zip()} data-testid="archive-selection-zip">
            <FileArchive aria-hidden /> 묶어 받기(ZIP)
          </Button>
          <Tooltip content="고르기 그만">
            <Button size="icon-sm" variant="ghost" className="size-9 sm:size-8" onClick={stopSelecting} aria-label="고르기 그만">
              <X aria-hidden />
            </Button>
          </Tooltip>
        </div>
      ) : null}
      {exports.length ? (
        <ul className="enter-stagger min-w-0 divide-y rounded-xl border bg-card" data-testid="archive-list">
          {exports.map((exp, i) => (
            <ArchiveItem
              key={exp.id}
              index={i}
              exp={exp}
              outdated={isExportOutdated(exp, available.transcripts)}
              selecting={selecting}
              selected={selected.has(exp.id)}
              onSelect={(on) => toggle(exp.id, on)}
              onOpen={() => setViewing(exp)}
              onDelete={() => setDeleting(exp)}
              onMail={() => setSending([exp])}
              onShare={() => setSharing({ exp, autoCopy: true })}
            />
          ))}
        </ul>
      ) : (
        <EmptyState compact image={EMPTY_ART.export} title="아직 내보낸 파일이 없어요" description="위에서 만든 파일이 여기에 남아 언제든 다시 열 수 있어요" />
      )}

      <DocumentViewer
        doc={viewing}
        onOpenChange={(open) => {
          if (!open) setViewing(null);
        }}
      />
      <MailSendDialog
        project={project}
        files={sending ?? []}
        open={Boolean(sending)}
        onOpenChange={(open) => {
          if (!open) setSending(null);
        }}
        onSent={() => {
          if (selecting) stopSelecting();
        }}
      />
      <ShareDialog
        project={project}
        exp={sharing?.exp ?? null}
        autoCopy={sharing?.autoCopy}
        open={Boolean(sharing)}
        onOpenChange={(open) => {
          if (!open) setSharing(null);
        }}
      />
      <ConfirmDialog
        open={Boolean(deleting)}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        title="내보낸 파일을 삭제할까요?"
        description={deleting ? `“${deleting.fileName}” 파일과 기록이 삭제돼요. 이 파일의 공유 링크도 함께 끊겨요. 이미 내려받은 파일은 그대로예요.` : undefined}
        confirmLabel="삭제"
        destructive
        loading={remove.isPending}
        onConfirm={() => {
          if (!deleting) return;
          remove.mutate(deleting.id, {
            onSuccess: () => {
              toast.success("내보낸 파일을 삭제했어요.");
              if (viewing?.id === deleting.id) setViewing(null);
              toggle(deleting.id, false);
              setDeleting(null);
            },
            onError: (e) => toast.error(errorMessage(e)),
          });
        }}
      />
    </section>
  );
}

function ArchiveItem({
  exp,
  index,
  outdated,
  selecting,
  selected,
  onSelect,
  onOpen,
  onDelete,
  onMail,
  onShare,
}: {
  exp: ExportDTO;
  index: number;
  outdated: boolean;
  selecting: boolean;
  selected: boolean;
  onSelect: (on: boolean) => void;
  onOpen: () => void;
  onDelete: () => void;
  onMail: () => void;
  onShare: () => void;
}) {
  const Icon = FORMAT_ICONS[exp.format] ?? FileText;
  const basis = describeSources(exp);
  const checkId = `archive-pick-${exp.id}`;
  return (
    <li
      className="flex items-center gap-3 px-3 py-3 sm:px-4"
      style={{ "--i": index } as React.CSSProperties}
      data-testid="archive-item"
      data-export-id={exp.id}
      data-format={exp.format}
      data-scope={exp.scope}
      data-selected={selected || undefined}
    >
      {selecting ? (
        <label htmlFor={checkId} className="-m-2 grid size-9 shrink-0 cursor-pointer place-items-center rounded-md hover:bg-muted">
          <Checkbox id={checkId} checked={selected} onCheckedChange={(v) => onSelect(v === true)} aria-label={`고르기: ${exp.title}`} data-testid="archive-item-check" />
        </label>
      ) : (
        <Icon className="size-4 shrink-0 stroke-[1.75] text-muted-foreground" aria-hidden />
      )}
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          <p className="min-w-0 truncate text-base font-medium" title={exp.title} data-testid="archive-item-title">
            {exp.title}
          </p>
          <Badge variant="outline" data-testid="archive-item-format">
            {EXPORT_FORMAT_INFO[exp.format]?.label ?? exp.format.toUpperCase()}
          </Badge>
          {exp.options.demo === true ? <DemoBadge reason="데모 결과가 들어 있어요. 실제 받아쓰기·AI 결과가 아니에요." /> : null}
          {outdated ? (
            <Tooltip content="이 파일을 만든 뒤 전사문이 바뀌었어요. 최신 내용이 필요하면 다시 만들어 주세요.">
              <Badge variant="warning" tabIndex={0}>
                <History aria-hidden /> 전사문 바뀜
              </Badge>
            </Tooltip>
          ) : null}
        </div>
        <p className="mt-0.5 truncate text-xs text-muted-foreground" title={exp.fileName}>
          <span>{exp.fileName}</span>
          <span className="tabular">
            {" · "}
            {formatBytes(exp.sizeBytes)} · {formatDateTime(exp.createdAt)}
          </span>
          {basis ? ` · ${basis}` : ""}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        <Button size="sm" variant="ghost" className="h-9 px-2.5 sm:h-8" onClick={onOpen} aria-label={`다시 열기: ${exp.title}`}>
          <Eye aria-hidden />
          <span className="hidden md:inline">다시 열기</span>
        </Button>
        <Button size="sm" variant="ghost" className="h-9 px-2.5 sm:h-8" asChild>
          <a href={exp.downloadUrl} download={exp.fileName} aria-label={`내려받기: ${exp.fileName}`}>
            <Download aria-hidden />
            <span className="hidden md:inline">내려받기</span>
          </a>
        </Button>
        <DropdownMenu modal={false}>
          <Tooltip content="메일·공유 링크">
            <DropdownMenuTrigger asChild>
              <Button size="icon-sm" variant="ghost" className="size-9 sm:size-8" aria-label={`메일·공유 링크: ${exp.title}`} data-testid="archive-item-more">
                <MoreHorizontal aria-hidden />
              </Button>
            </DropdownMenuTrigger>
          </Tooltip>
          <DropdownMenuContent>
            <DropdownMenuItem onSelect={onMail} data-testid="archive-item-mail">
              <Mail aria-hidden /> 메일로 보내기
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={onShare} data-testid="archive-item-share">
              <Link2 aria-hidden /> 공유 링크 복사
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Tooltip content="삭제">
          <Button size="icon-sm" variant="ghost" className="size-9 text-muted-foreground hover:bg-destructive-soft hover:text-destructive sm:size-8" onClick={onDelete} aria-label={`삭제: ${exp.title}`}>
            <Trash2 aria-hidden />
          </Button>
        </Tooltip>
      </div>
    </li>
  );
}
