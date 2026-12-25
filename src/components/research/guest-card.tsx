"use client";

/**
 * 준비 탭 맨 위 — 출연자 정보(출연 신청 때 받은 내용, 자동 저장·동의 기록·채널·진행 단계).
 * 고치는 칸은 여기 한 곳이다(인터뷰 정보 시트에는 요약 한 줄과 '준비 탭에서 보기'만).
 * 출연자 정보가 없는 인터뷰(직접 만든 인터뷰)는 '출연자 정보 추가' 빈 상태를 그대로 쓴다.
 * 접어도 칸은 그대로 두어(hidden) 저장 중인 내용이 끊기지 않는다.
 */
import { AlertTriangle, CheckCircle2, ChevronRight } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/controls";
import { ErrorNotice } from "@/components/common/status";
import { GuestEmpty, GuestSection, guestConsentOk, guestSummaryText } from "@/components/guest/guest-section";
import { useChannels, useGuest } from "@/components/guest/queries";
import { errorMessage } from "@/lib/client/api";
import { cn } from "@/lib/utils";

export function GuestCard({ projectId, open, onOpenChange }: { projectId: string; open: boolean; onOpenChange: (open: boolean) => void }) {
  const query = useGuest(projectId);
  const channels = useChannels();
  if (query.isLoading) return <Skeleton className="h-14 rounded-xl" />;
  if (query.error) return <ErrorNotice title="출연자 정보를 불러오지 못했어요" error={{ code: "GUEST_LOAD_FAILED", message: errorMessage(query.error) }} />;
  const guest = query.data;
  if (!guest) return <GuestEmpty projectId={projectId} />;

  const channelName = guest.channelId ? (channels.data?.find((c) => c.id === guest.channelId)?.name ?? null) : null;
  const consentOk = guestConsentOk(guest);
  return (
    <section className="rounded-xl border bg-card" aria-labelledby="prep-guest-title" data-testid="prep-guest" data-open={open ? "true" : "false"}>
      <h2 id="prep-guest-title">
        <button
          type="button"
          aria-expanded={open}
          aria-controls="prep-guest-body"
          onClick={() => onOpenChange(!open)}
          data-testid="prep-guest-toggle"
          className="flex min-h-12 w-full items-center gap-2 rounded-xl py-2 pl-3 pr-3 text-left transition-colors hover:bg-muted/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:pl-4"
        >
          <ChevronRight className={cn("size-4 shrink-0 text-muted-foreground transition-transform duration-200", open && "rotate-90")} aria-hidden />
          <span className="whitespace-nowrap text-base font-semibold">출연자 정보</span>
          {!open ? (
            <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground" data-testid="prep-guest-summary">
              {guestSummaryText(guest, channelName)}
            </span>
          ) : (
            <span className="flex-1" aria-hidden />
          )}
          {consentOk ? (
            <Badge variant="success" className="shrink-0">
              <CheckCircle2 /> 동의 완료
            </Badge>
          ) : (
            <Badge variant="warning" className="shrink-0">
              <AlertTriangle /> 동의 전
            </Badge>
          )}
        </button>
      </h2>
      <div id="prep-guest-body" hidden={!open} className="border-t px-4 py-4 sm:px-5 sm:py-5">
        <GuestSection key={guest.id} guest={guest} embedded />
      </div>
    </section>
  );
}
