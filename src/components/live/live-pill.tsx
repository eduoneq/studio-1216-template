"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { CapsuleBars } from "@/components/common/capsule-bars";
import { Button } from "@/components/ui/button";
import { formatClock } from "@/lib/live/clock";
import { dismissNotice, useLiveLevels, useLiveSession } from "./live-session";

/**
 * 앱 어디에 있든 바로 녹음이 이어지고 있음을 알리는 작은 떠 있는 표시.
 * 그 인터뷰의 녹음 탭을 보고 있을 때는 숨는다(녹음 화면이 이미 보이므로).
 * 녹음이 저절로 멈추는 등의 안내(notice)도 여기서 알림으로 띄운다.
 */
export function LiveHost() {
  return (
    <React.Suspense fallback={null}>
      <LiveHostInner />
    </React.Suspense>
  );
}

function LiveHostInner() {
  const live = useLiveSession();
  const levels = useLiveLevels();
  const pathname = usePathname();
  const params = useSearchParams();

  React.useEffect(() => {
    if (!live.notice) return;
    toast.warning(live.notice);
    dismissNotice();
  }, [live.notice]);

  const recording = live.phase === "recording" || live.phase === "paused" || live.phase === "finishing";
  const projectId = recording ? live.projectId : (live.pending?.projectId ?? null);
  if (!projectId) return null;
  const tab = params.get("tab");
  const onRecordingTab = pathname === `/projects/${projectId}` && (!tab || tab === "files" || tab === "interview" || tab === "overview");
  if (onRecordingTab) return null;
  const href = `/projects/${projectId}?tab=files`;

  return (
    <div
      className="anim-pop fixed bottom-4 right-4 z-40 flex max-w-[calc(100vw-2rem)] items-center gap-3 rounded-xl border bg-popover py-2 pl-3.5 pr-2 shadow-[var(--shadow-pop)]"
      role="status"
      data-testid="live-pill"
    >
      {recording ? (
        <>
          <CapsuleBars size="sm" levels={live.phase === "recording" ? (levels ?? undefined) : undefined} className="text-primary" />
          <span className="text-sm font-medium">{live.phase === "paused" ? "녹음 일시정지" : live.phase === "finishing" ? "녹음 저장 중" : "바로 녹음 중"}</span>
          <span className="tabular text-sm text-muted-foreground">{formatClock(live.elapsedMs)}</span>
        </>
      ) : (
        <span className="text-sm">녹음을 마쳤어요. 녹음 탭에서 올려요.</span>
      )}
      <Button asChild variant="ghost" size="sm">
        <Link href={href}>녹음 탭으로</Link>
      </Button>
    </div>
  );
}
