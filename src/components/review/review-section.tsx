"use client";

import * as React from "react";
import { Braces, Captions, CheckCircle2, Copy, Download, FileArchive, FileText, FileType, Mail, NotebookText, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/controls";
import { ErrorNotice } from "@/components/common/status";
import { triggerDownload } from "@/components/archive/use-exports";
import { MailSendDialog } from "@/components/mail/send-dialog";
import { copyText } from "@/components/share/use-share";
import { ApiError, errorMessage } from "@/lib/client/api";
import { WORKSPACE_TABS, useWorkspaceNav, type WorkspaceTab } from "@/lib/client/workspace-nav";
import { formatDateTime } from "@/lib/format";
import { REVIEW_STATE_LABELS, type ReviewItemDTO, type ReviewListResponse } from "@/lib/review/catalog";
import type { ExportDTO, ExportFormat, ProjectDTO } from "@/lib/types";
import { useCopyReviewItem, useReview, useSaveReviewBundle, useSaveReviewItem } from "./use-review";

/**
 * ⑥ 검수·내보내기 — 내보내기 탭 맨 위.
 *  - 줄마다: 이름 · 형식 · 상태(승인됨/승인 전/함께 담기/아직 없음) · 복사(텍스트) · 저장 — 승인 전이면 사유와 승인하는 곳 링크
 *  - 전체 묶음 .zip: 승인된 결과물 + 자막 2종. zip 저장 · 메일로 보내기(첨부, 20MB 넘으면 링크)
 *  - 저장한 파일은 아래 '내보낸 파일'에도 남는다
 * 승인 확인은 서버가 다시 한다(승인 전 항목은 API 로도 내보낼 수 없다).
 */
export function ReviewSection({ project }: { project: ProjectDTO }) {
  const { data, isLoading, error, refetch, isRefetching } = useReview(project.id);

  return (
    <section aria-labelledby="review-title" className="grid grid-cols-1 gap-4" data-testid="review-section">
      <div className="min-w-0">
        <h2 id="review-title" className="text-base font-semibold">
          검수·내보내기
        </h2>
        <p className="mt-0.5 text-sm text-muted-foreground" data-testid="review-notice">
          {data?.notice ?? "각 단계에서 승인한 결과만 내보낼 수 있습니다. 게시는 담당자가 직접 합니다."}
        </p>
      </div>
      {isLoading ? (
        <div className="grid gap-2 rounded-xl border bg-card p-4" aria-busy="true" aria-label="검수·내보내기를 불러오는 중">
          <Skeleton className="h-10 rounded-lg" />
          <Skeleton className="h-10 rounded-lg" />
          <Skeleton className="h-10 rounded-lg" />
        </div>
      ) : error || !data ? (
        <ErrorNotice
          title="검수·내보내기 목록을 불러오지 못했어요"
          error={error instanceof ApiError ? { code: error.code, message: error.message, detail: error.detail } : { code: "REVIEW_LOAD_FAILED", message: errorMessage(error) }}
          action={
            <Button size="xs" variant="outline" onClick={() => void refetch()} loading={isRefetching}>
              <RotateCcw /> 다시 시도
            </Button>
          }
        />
      ) : (
        <ReviewList project={project} data={data} />
      )}
    </section>
  );
}

function groupsOf(items: ReviewItemDTO[]): Array<{ group: string; items: ReviewItemDTO[] }> {
  const out: Array<{ group: string; items: ReviewItemDTO[] }> = [];
  for (const item of items) {
    const last = out[out.length - 1];
    if (last && last.group === item.group) last.items.push(item);
    else out.push({ group: item.group, items: [item] });
  }
  return out;
}

/** 묶음에 들어갈 항목이 같은지 — 같으면 앞서 저장한 묶음을 메일에 그대로 쓴다 */
function bundleSignature(items: ReviewItemDTO[]): string {
  return items
    .filter((i) => i.exportable)
    .map((i) => `${i.id}:${i.approvedAt ?? ""}`)
    .join("|");
}

function ReviewList({ project, data }: { project: ProjectDTO; data: ReviewListResponse }) {
  const save = useSaveReviewItem(project.id);
  const copy = useCopyReviewItem(project.id);
  const bundle = useSaveReviewBundle(project.id);
  const [lastBundle, setLastBundle] = React.useState<{ signature: string; exp: ExportDTO } | null>(null);
  const [mailing, setMailing] = React.useState<ExportDTO[] | null>(null);
  const [bundleFor, setBundleFor] = React.useState<"zip" | "mail" | null>(null);
  const signature = bundleSignature(data.items);
  const busy = save.isPending || copy.isPending || bundle.isPending;

  const onSave = (item: ReviewItemDTO) =>
    save.mutate(item.id, {
      onSuccess: (exp) => {
        triggerDownload(exp.downloadUrl, exp.fileName);
        toast.success("파일을 저장했어요.", { description: `${exp.fileName} 내려받기를 시작했어요. 아래 ‘내보낸 파일’에도 남아요.` });
      },
      onError: (err) => toast.error(errorMessage(err)),
    });

  const onCopy = (item: ReviewItemDTO) =>
    copy.mutate(item.id, {
      onSuccess: async (r) => {
        if (await copyText(r.text)) toast.success(`‘${item.label}’ 내용을 복사했어요.`);
        else toast.error("복사하지 못했어요. 저장해서 열어 주세요.");
      },
      onError: (err) => toast.error(errorMessage(err)),
    });

  const makeBundle = (purpose: "zip" | "mail", then: (exp: ExportDTO) => void) => {
    if (lastBundle && lastBundle.signature === signature) return then(lastBundle.exp);
    setBundleFor(purpose);
    bundle.mutate(undefined, {
      onSuccess: (r) => {
        setLastBundle({ signature, exp: r.export });
        if (r.skipped.length) toast.info(`${r.skipped.map((s) => s.label).join(", ")}은(는) 만들지 못해 묶음에서 뺐어요.`, { description: r.skipped[0]!.reason });
        then(r.export);
      },
      onError: (err) => toast.error(errorMessage(err)),
    });
  };

  const onZip = () =>
    makeBundle("zip", (exp) => {
      triggerDownload(exp.downloadUrl, exp.fileName);
      toast.success("전체 묶음을 저장했어요.", { description: `${exp.fileName} 내려받기를 시작했어요.` });
    });

  const onMail = () => makeBundle("mail", (exp) => setMailing([exp]));

  const { bundle: info } = data;
  const reasonId = "review-bundle-reason";

  return (
    <div className="min-w-0 rounded-xl border bg-card" data-testid="review-list">
      {groupsOf(data.items).map((g, i) => (
        <div key={g.group} role="group" aria-labelledby={`review-group-${i}`} className="border-b">
          <p id={`review-group-${i}`} className="px-3 pt-3 text-xs font-medium text-muted-foreground sm:px-4">
            {g.group}
          </p>
          <ul className="divide-y">
            {g.items.map((item) => (
              <ReviewRow
                key={item.id}
                project={project}
                item={item}
                pending={(save.isPending && save.variables === item.id) || (copy.isPending && copy.variables === item.id)}
                busy={busy}
                onSave={() => onSave(item)}
                onCopy={() => onCopy(item)}
              />
            ))}
          </ul>
        </div>
      ))}

      <div className="flex flex-col gap-3 px-3 py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:px-4" data-testid="review-bundle" data-ready={info.ready ? "true" : "false"}>
        <div className="flex min-w-0 items-start gap-3">
          <FileArchive className="mt-0.5 size-4 shrink-0 stroke-[1.75] text-muted-foreground" aria-hidden />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <p className="text-base font-medium">전체 묶음</p>
              <Badge variant="outline">ZIP</Badge>
            </div>
            {info.ready ? (
              <p className="mt-0.5 break-keep text-xs text-muted-foreground" data-testid="review-bundle-summary">
                승인한 결과 {info.approvedCount}개{info.includedCount ? ` + 자막 ${info.includedCount}개` : ""} · <span className="[overflow-wrap:anywhere]">{info.fileName}</span>
              </p>
            ) : info.reason ? (
              <p id={reasonId} className="mt-0.5 break-keep text-xs text-muted-foreground" data-testid="review-bundle-reason">
                {info.reason}
              </p>
            ) : null}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:flex sm:shrink-0">
          <Button
            type="button"
            variant="outline"
            disabled={!info.ready || busy}
            loading={bundle.isPending && bundleFor === "zip"}
            aria-describedby={!info.ready ? reasonId : undefined}
            onClick={onZip}
            data-testid="review-zip"
          >
            {bundle.isPending && bundleFor === "zip" ? null : <Download aria-hidden />} zip 저장
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={!info.ready || busy}
            loading={bundle.isPending && bundleFor === "mail"}
            aria-describedby={!info.ready ? reasonId : undefined}
            onClick={onMail}
            data-testid="review-mail"
          >
            {bundle.isPending && bundleFor === "mail" ? null : <Mail aria-hidden />} 메일로 보내기
          </Button>
        </div>
      </div>

      <MailSendDialog project={project} files={mailing ?? []} open={Boolean(mailing)} onOpenChange={(o) => !o && setMailing(null)} />
    </div>
  );
}

function StateBadge({ item }: { item: ReviewItemDTO }) {
  const label = REVIEW_STATE_LABELS[item.state];
  if (item.state === "approved") {
    return (
      <Badge variant="success" data-testid="review-item-state">
        <CheckCircle2 aria-hidden /> {label}
      </Badge>
    );
  }
  return (
    <Badge variant="neutral" dot={item.state === "pending"} data-testid="review-item-state">
      {label}
    </Badge>
  );
}

/** 형식별 아이콘 — '내보낸 파일' 목록과 같은 짝 */
const FORMAT_ICONS: Partial<Record<ExportFormat, React.ElementType>> = { md: NotebookText, txt: FileText, srt: Captions, vtt: Captions, docx: FileType, json: Braces };

function ReviewRow({ project, item, pending, busy, onSave, onCopy }: { project: ProjectDTO; item: ReviewItemDTO; pending: boolean; busy: boolean; onSave: () => void; onCopy: () => void }) {
  const nav = useWorkspaceNav();
  const reasonId = `review-reason-${item.id.replace(/[^a-zA-Z0-9-]/g, "-")}`;
  const Icon = FORMAT_ICONS[item.format] ?? FileText;
  const tab = item.place && (WORKSPACE_TABS as string[]).includes(item.place.tab) ? (item.place.tab as WorkspaceTab) : null;
  const detail = [item.state === "approved" && item.approvedAt ? `${formatDateTime(item.approvedAt)} 승인` : null, item.note].filter(Boolean).join(" · ");
  const disabledProps = item.exportable ? {} : { "aria-describedby": reasonId };
  const goToPlace = (to: WorkspaceTab, anchor?: string) => {
    nav.goTo({ tab: to });
    if (!anchor) return;
    // 탭이 바뀌어 그려진 뒤에 그 구역으로 옮긴다
    requestAnimationFrame(() => requestAnimationFrame(() => document.getElementById(anchor)?.scrollIntoView({ block: "start" })));
  };

  return (
    <li className="flex items-start gap-3 px-3 py-3 sm:px-4" data-testid="review-item" data-item={item.id} data-state={item.state}>
      <Icon className="mt-0.5 size-4 shrink-0 stroke-[1.75] text-muted-foreground" aria-hidden />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <p className="min-w-0 text-base font-medium" data-testid="review-item-label">
            {item.label}
          </p>
          <Badge variant="outline" data-testid="review-item-format">
            {item.formatLabel}
          </Badge>
          <StateBadge item={item} />
        </div>
        {detail ? (
          <p className="mt-0.5 break-keep text-xs text-muted-foreground" data-testid="review-item-note">
            {detail}
          </p>
        ) : null}
        {!item.exportable && item.reason ? (
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 break-keep text-xs text-muted-foreground">
            <span id={reasonId} data-testid="review-item-reason">
              {item.reason}
            </span>
            {tab && item.place ? (
              <Button type="button" variant="link" size="xs" className="min-h-9 p-0 text-xs" onClick={() => goToPlace(tab, item.place?.anchor)} data-testid="review-item-place">
                {item.place.label}
              </Button>
            ) : null}
          </p>
        ) : null}
        {item.visuals && item.state === "approved" ? (
          <a href={`/projects/${project.id}?tab=archive#visuals`} className="inline-flex min-h-9 items-center text-xs font-medium text-primary underline-offset-4 hover:underline" data-testid="review-item-visuals">
            비주얼 만들기
          </a>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        {item.copyable ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-9 px-2.5 sm:h-8"
            disabled={!item.exportable || busy}
            aria-label={`${item.label} 복사`}
            onClick={onCopy}
            data-testid="review-item-copy"
            {...disabledProps}
          >
            <Copy aria-hidden />
            <span className="hidden md:inline">복사</span>
          </Button>
        ) : null}
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-9 px-2.5 sm:h-8"
          disabled={!item.exportable || busy}
          loading={pending}
          aria-label={`${item.label} 저장`}
          onClick={onSave}
          data-testid="review-item-save"
          {...disabledProps}
        >
          {pending ? null : <Download aria-hidden />}
          <span className="hidden md:inline">저장</span>
        </Button>
      </div>
    </li>
  );
}
