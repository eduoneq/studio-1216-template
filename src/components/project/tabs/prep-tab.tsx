"use client";

import * as React from "react";
import { Skeleton } from "@/components/ui/controls";
import { useGuest } from "@/components/guest/queries";
import { GuestCard } from "@/components/research/guest-card";
import { ResearchPanel, type GuestField } from "@/components/research/research-panel";
import { useResearch } from "@/components/research/use-research";
import { reportHasContent } from "@/lib/research/shared";
import type { ProjectDTO } from "@/lib/types";

/**
 * 준비 탭 (작업공간 맨 앞) — ① 출연자 정보 → ② 사전 리서치(공개자료·리포트·질문지·승인·자료조사 시간).
 * 기본 탭은 그대로 녹음이고, 이 탭은 ?tab=prep 으로 연다.
 * 출연자 정보가 있으면 리서치의 이름·주제·하고 싶은 이야기·공개 링크는 출연자 정보를 쓴다(같은 칸을 두 벌 두지 않는다).
 */
export function PrepTab({ project }: { project: ProjectDTO }) {
  const research = useResearch(project.id);
  const guest = useGuest(project.id);
  // 처음에는 리포트가 없으면 펼치고, 있으면 접는다. 그 뒤에는 담당자가 고른 대로
  const [guestOpen, setGuestOpen] = React.useState<boolean | null>(null);

  if (research.isLoading || guest.isLoading) {
    return (
      <div className="grid grid-cols-1 gap-6" aria-busy="true" aria-label="준비 불러오는 중">
        <Skeleton className="h-14 rounded-xl" />
        <Skeleton className="h-8 w-40" />
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
          <Skeleton className="h-96 rounded-xl" />
          <Skeleton className="h-96 rounded-xl" />
        </div>
      </div>
    );
  }
  const hasReport = Boolean(research.data?.research && reportHasContent(research.data.research.content.report));
  const open = guestOpen ?? !hasReport;

  const editGuest = (field: GuestField) => {
    setGuestOpen(true);
    requestAnimationFrame(() => {
      const el = document.getElementById(`guest-${field}`);
      el?.scrollIntoView({ block: "center" });
      el?.focus({ preventScroll: true });
    });
  };

  return (
    <div className="grid grid-cols-1 gap-6" data-testid="prep-tab">
      <GuestCard projectId={project.id} open={open} onOpenChange={setGuestOpen} />
      <ResearchPanel project={project} guest={guest.data ?? null} onEditGuest={editGuest} />
    </div>
  );
}
