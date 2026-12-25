"use client";

import * as React from "react";
import Link from "next/link";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, ExternalLink, Plus, UserPlus } from "lucide-react";
import { PageHeader } from "@/components/common/page-header";
import { ErrorNotice } from "@/components/common/status";
import { EmptyState } from "@/components/common/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/controls";
import { invalidateGuestLists, useChannels, useConfirmedGuests } from "@/components/guest/queries";
import { api, errorMessage } from "@/lib/client/api";
import { formatDateTime } from "@/lib/format";
import { isSafeHref } from "@/lib/guests/links";
import { guestStageLabel } from "@/lib/guests/stages";
import { PRE_INTERVIEW_PATH } from "@/lib/public-paths";
import { EMPTY_ART } from "@/lib/brand";
import { cn } from "@/lib/utils";
import type { ChannelDTO, ConfirmedGuestDTO, PreRequestDTO, PreRequestSource } from "@/lib/types";
import { ConfirmRequestDialog, DirectGuestDialog, ManualRequestDialog } from "./request-dialogs";
import { PRE_REQUESTS_KEY, usePreRequests } from "./use-pre-requests";

const SOURCE_LABEL: Record<PreRequestSource, string> = {
  form: "신청 화면",
  apply: "출연 안내 페이지",
  staff: "담당자 등록",
};

function StatusChip({ status }: { status: PreRequestDTO["status"] }) {
  if (status === "received")
    return (
      <Badge variant="info" dot>
        새 신청
      </Badge>
    );
  if (status === "declined")
    return (
      <Badge variant="warning" dot>
        보류
      </Badge>
    );
  return (
    <Badge variant="neutral" dot>
      확인함
    </Badge>
  );
}

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-0.5 sm:grid-cols-[8rem_minmax(0,1fr)] sm:gap-3">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-sm">{children}</dd>
    </div>
  );
}

function RequestDetail({ row, channel }: { row: PreRequestDTO; channel: ChannelDTO | null }) {
  const affiliation = [row.organization, row.role].filter(Boolean).join(" · ");
  const consentAt = row.consentPersonalAt ?? row.createdAt;
  return (
    <dl className="grid gap-2.5" data-testid="intake-detail">
      <Detail label="연락처">{row.contact ? <span className="select-all break-all">{row.contact}</span> : <span className="text-muted-foreground">없음</span>}</Detail>
      <Detail label="이메일">{row.email ? <span className="select-all break-all">{row.email}</span> : <span className="text-muted-foreground">없음</span>}</Detail>
      {affiliation ? <Detail label="소속 · 역할">{affiliation}</Detail> : null}
      <Detail label="인터뷰 주제">
        <span className="font-medium">{row.topic}</span>
      </Detail>
      <Detail label="하고 싶은 이야기">
        <span className="block max-w-[68ch] whitespace-pre-wrap">{row.story}</span>
      </Detail>
      <Detail label="공개 링크">
        {row.links.length ? (
          <ul className="grid gap-1">
            {row.links.map((l) => (
              <li key={l} className="min-w-0 break-all">
                {isSafeHref(l) ? (
                  <a href={l} target="_blank" rel="noopener noreferrer nofollow" className="text-primary underline-offset-4 hover:underline">
                    {l}
                  </a>
                ) : (
                  l
                )}
              </li>
            ))}
          </ul>
        ) : (
          <span className="text-muted-foreground">없음</span>
        )}
      </Detail>
      {row.scheduleNote ? <Detail label="가능한 일정">{row.scheduleNote}</Detail> : null}
      <Detail label="고른 채널">{channel ? channel.name : <span className="text-muted-foreground">정하지 않음 · 확정할 때 골라요</span>}</Detail>
      <Detail label="들어온 곳">{SOURCE_LABEL[row.source]}</Detail>
      <Detail label="동의 기록">
        <span className="tabular">{formatDateTime(consentAt)}</span>
        <span className="text-muted-foreground"> · 개인정보 수집·이용, 음성·영상 녹화와 콘텐츠 공개</span>
      </Detail>
    </dl>
  );
}

function RequestItem({
  row,
  channel,
  open,
  onToggle,
  onConfirm,
  onSetStatus,
  pending,
}: {
  row: PreRequestDTO;
  channel: ChannelDTO | null;
  open: boolean;
  onToggle: () => void;
  onConfirm: () => void;
  onSetStatus: (status: "received" | "declined") => void;
  pending: boolean;
}) {
  const id = `intake-${row.id}`;
  return (
    <li data-testid="intake-row" data-status={row.status} data-request-id={row.id}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={onToggle}
        className="flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring md:px-5"
        data-testid="intake-row-toggle"
      >
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate font-medium">{row.name}</span>
            <StatusChip status={row.status} />
          </span>
          <span className="truncate text-sm text-muted-foreground">
            {row.topic}
            {channel ? ` · ${channel.name}` : ""}
          </span>
        </span>
        <span className="hidden shrink-0 text-right sm:grid">
          <span className="text-xs text-muted-foreground">{SOURCE_LABEL[row.source]}</span>
          <span className="tabular text-xs text-subtle-foreground">{formatDateTime(row.createdAt)}</span>
        </span>
        <ChevronDown className={cn("size-4 shrink-0 stroke-[1.75] text-subtle-foreground transition-transform", open && "rotate-180")} aria-hidden />
      </button>
      {open ? (
        <div id={id} className="enter grid gap-4 border-t bg-card px-4 py-4 md:px-5">
          <RequestDetail row={row} channel={channel} />
          <div className="flex flex-wrap items-center gap-2 border-t pt-4">
            {row.status === "declined" ? (
              <Button variant="outline" size="sm" loading={pending} onClick={() => onSetStatus("received")} data-testid="intake-undecline">
                보류 풀기
              </Button>
            ) : (
              <>
                <Button size="sm" onClick={onConfirm} data-testid="intake-confirm">
                  출연 확정
                </Button>
                <Button variant="outline" size="sm" loading={pending} onClick={() => onSetStatus("declined")} data-testid="intake-decline">
                  보류
                </Button>
              </>
            )}
          </div>
        </div>
      ) : null}
    </li>
  );
}

function ConfirmedItem({ item, index }: { item: ConfirmedGuestDTO; index: number }) {
  return (
    <li style={{ "--i": index } as React.CSSProperties}>
      <Link
        href={`/projects/${item.guest.projectId}?tab=prep`}
        className="flex min-h-14 items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring md:px-5"
        data-testid="confirmed-row"
      >
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="truncate font-medium">{item.guest.name}</span>
          <span className="truncate text-sm text-muted-foreground">{[item.channelName, item.projectTitle].filter(Boolean).join(" · ")}</span>
        </span>
        <Badge variant={item.guest.stage === "done" ? "success" : "neutral"} dot data-testid="confirmed-stage">
          {guestStageLabel(item.guest.stage)}
        </Badge>
        <ChevronRight className="size-4 shrink-0 stroke-[1.75] text-subtle-foreground" aria-hidden />
      </Link>
    </li>
  );
}

function GroupTitle({ id, title, count, action }: { id: string; title: string; count: number | null; action?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 id={id} className="text-base font-semibold">
        {title} {count !== null ? <span className="tabular text-muted-foreground">{count}</span> : null}
      </h2>
      {action}
    </div>
  );
}

export function IntakePage() {
  const qc = useQueryClient();
  const requests = usePreRequests();
  const confirmed = useConfirmedGuests();
  const channels = useChannels();
  const [openId, setOpenId] = React.useState<string | null>(null);
  const [confirming, setConfirming] = React.useState<PreRequestDTO | null>(null);
  const [manualOpen, setManualOpen] = React.useState(false);
  const [directOpen, setDirectOpen] = React.useState(false);
  const [showDeclined, setShowDeclined] = React.useState(false);

  const status = useMutation({
    mutationFn: (v: { id: string; status: "received" | "reviewed" | "declined" }) => api(`/api/pre/${v.id}`, { method: "PATCH", json: { status: v.status } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: PRE_REQUESTS_KEY });
      invalidateGuestLists(qc);
    },
  });

  const channelOf = (id: string | null) => (id ? (channels.data?.find((c) => c.id === id) ?? null) : null);
  const rows = requests.data;
  const pending = rows?.filter((r) => r.status === "received" || r.status === "reviewed") ?? [];
  const declined = rows?.filter((r) => r.status === "declined") ?? [];

  const toggle = (row: PreRequestDTO) => {
    const next = openId === row.id ? null : row.id;
    setOpenId(next);
    // 처음 열어 본 새 신청은 '확인함'으로
    if (next && row.status === "received") status.mutate({ id: row.id, status: "reviewed" });
  };

  const renderRow = (row: PreRequestDTO) => (
    <RequestItem
      key={row.id}
      row={row}
      channel={channelOf(row.channelId)}
      open={openId === row.id}
      onToggle={() => toggle(row)}
      onConfirm={() => setConfirming(row)}
      onSetStatus={(s) => status.mutate({ id: row.id, status: s })}
      pending={status.isPending && status.variables?.id === row.id && status.variables.status !== "reviewed"}
    />
  );

  return (
    <div className="grid gap-8">
      <PageHeader
        title="신청함"
        description="출연 신청을 검토하고 출연을 확정해요. 확정하면 인터뷰가 만들어지고 신청 내용이 출연자 정보로 옮겨져요."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => setManualOpen(true)} data-testid="open-manual">
              <Plus /> 출연 신청 등록
            </Button>
            <Button variant="outline" size="sm" onClick={() => setDirectOpen(true)} data-testid="open-direct">
              <UserPlus /> 확정 출연자 바로 추가
            </Button>
            <Button asChild variant="ghost" size="sm">
              <Link href={PRE_INTERVIEW_PATH} target="_blank" rel="noopener">
                신청 화면 열기 <ExternalLink />
              </Link>
            </Button>
          </>
        }
      />

      {requests.error ? (
        <ErrorNotice
          title="신청함을 불러오지 못했어요"
          error={{ code: "INTAKE_LOAD_FAILED", message: errorMessage(requests.error) }}
          action={
            <Button size="xs" variant="outline" loading={requests.isRefetching} onClick={() => void requests.refetch()}>
              다시 시도
            </Button>
          }
        />
      ) : null}
      {status.error ? <ErrorNotice title="상태를 바꾸지 못했어요" error={{ code: "INTAKE_UPDATE_FAILED", message: errorMessage(status.error) }} /> : null}

      {rows && rows.length === 0 && confirmed.data && confirmed.data.length === 0 ? (
        <EmptyState
          image={EMPTY_ART.intake}
          title="아직 출연 신청이 없어요"
          description={
            <>
              신청 주소 <span className="font-medium text-foreground">{PRE_INTERVIEW_PATH}</span> 나 출연 안내 페이지로 들어온 신청이 여기에 모여요. 전화로 받은 신청은 출연 신청 등록으로 적어요.
            </>
          }
          action={
            <Button asChild variant="outline" size="sm">
              <Link href={PRE_INTERVIEW_PATH} target="_blank" rel="noopener">
                신청 화면 열기 <ExternalLink />
              </Link>
            </Button>
          }
        />
      ) : (
        <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)] lg:items-start">
          <section aria-labelledby="pending-title" className="grid gap-3" data-testid="pending-group">
            <GroupTitle id="pending-title" title="출연 신청" count={rows ? pending.length : null} />
            {requests.isLoading ? (
              <Skeleton className="h-40 rounded-xl" />
            ) : pending.length ? (
              <ul className="divide-y overflow-hidden rounded-xl border bg-card" aria-label="출연 신청 목록">
                {pending.map(renderRow)}
              </ul>
            ) : rows ? (
              <p className="rounded-xl border bg-card px-4 py-3.5 text-sm text-muted-foreground" data-testid="pending-empty">
                새 신청이 없어요. 신청 주소 <span className="font-medium text-foreground">{PRE_INTERVIEW_PATH}</span> 나 출연 안내 페이지로 들어온 신청이 여기에 모여요.
              </p>
            ) : null}
            {declined.length ? (
              <div className="grid gap-2">
                <button
                  type="button"
                  aria-expanded={showDeclined}
                  aria-controls="declined-list"
                  onClick={() => setShowDeclined((v) => !v)}
                  className="-mx-1 inline-flex min-h-9 items-center gap-1 self-start rounded-md px-1 text-sm font-medium text-muted-foreground hover:text-foreground"
                  data-testid="toggle-declined"
                >
                  보류한 신청 <span className="tabular">{declined.length}</span>건
                  <ChevronDown className={cn("size-4 transition-transform", showDeclined && "rotate-180")} aria-hidden />
                </button>
                {showDeclined ? (
                  <ul id="declined-list" className="enter divide-y overflow-hidden rounded-xl border bg-card" aria-label="보류한 신청">
                    {declined.map(renderRow)}
                  </ul>
                ) : null}
              </div>
            ) : null}
          </section>

          <section aria-labelledby="confirmed-title" className="grid gap-3" data-testid="confirmed-group">
            <GroupTitle id="confirmed-title" title="출연 확정" count={confirmed.data ? confirmed.data.length : null} />
            {confirmed.isLoading ? (
              <Skeleton className="h-28 rounded-xl" />
            ) : confirmed.error ? (
              <ErrorNotice title="출연 확정 목록을 불러오지 못했어요" error={{ code: "CONFIRMED_LOAD_FAILED", message: errorMessage(confirmed.error) }} />
            ) : confirmed.data?.length ? (
              <ul className="enter-stagger divide-y overflow-hidden rounded-xl border bg-card" aria-label="출연 확정 목록">
                {confirmed.data.map((item, i) => (
                  <ConfirmedItem key={item.guest.id} item={item} index={i} />
                ))}
              </ul>
            ) : (
              <p className="rounded-xl border bg-card px-4 py-3.5 text-sm text-muted-foreground">아직 확정한 출연자가 없어요. 신청을 열어 출연 확정을 누르면 여기에 들어와요.</p>
            )}
          </section>
        </div>
      )}

      <ConfirmRequestDialog request={confirming} open={confirming !== null} onOpenChange={(o) => !o && setConfirming(null)} />
      <ManualRequestDialog open={manualOpen} onOpenChange={setManualOpen} />
      <DirectGuestDialog open={directOpen} onOpenChange={setDirectOpen} />
    </div>
  );
}
