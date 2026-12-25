"use client";

import * as React from "react";
import { Download, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { formatClock } from "@/lib/live/clock";
import { formatBytes } from "@/lib/media/formats";
import type { RecoverableRecording } from "./use-live-uploads";

/**
 * 올리지 못한 바로 녹음 — 이 브라우저에 남아 있는 녹음(올리기 실패, 탭 닫힘·새로 고침으로 끊긴 녹음).
 * 다시 올리거나, 파일로 내려받거나, 지운다.
 */
export function LiveRecovery({
  items,
  busy,
  onUpload,
  onDownload,
  onDiscard,
}: {
  items: RecoverableRecording[];
  busy: string | null;
  onUpload: (r: RecoverableRecording) => void;
  onDownload: (r: RecoverableRecording) => void;
  onDiscard: (r: RecoverableRecording) => void;
}) {
  const [confirm, setConfirm] = React.useState<RecoverableRecording | null>(null);
  if (!items.length) return null;
  return (
    <section className="grid gap-3 rounded-xl border border-warning/40 bg-card p-5" aria-label="올리지 못한 녹음" data-testid="live-recovery">
      <div className="grid gap-1">
        <h3 className="text-md font-semibold">올리지 못한 녹음 {items.length}개</h3>
        <p className="text-sm text-muted-foreground">이 브라우저에 남아 있는 바로 녹음이에요. 올리면 받아쓰기와 정리가 이어서 시작돼요.</p>
      </div>
      <ul className="divide-y rounded-lg border">
        {items.map((r) => (
          <li key={r.id} className="flex flex-col gap-3 px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between" data-testid="live-recovery-item">
            <div className="grid min-w-0 gap-0.5">
              <p className="truncate text-base font-medium">{r.name}</p>
              <p className="tabular text-sm text-muted-foreground">
                {formatClock(r.elapsedMs)} · {formatBytes(r.bytes)}
                {r.markers.length ? ` · 질문 ${r.markers.length}개` : ""}
                {r.cutShort ? " · 녹음 도중 끊김" : r.state === "upload-failed" ? " · 올리기 실패" : ""}
              </p>
            </div>
            <div className="flex shrink-0 gap-2">
              <Button variant="outline" size="sm" loading={busy === r.id} onClick={() => onUpload(r)} data-testid="live-recovery-upload">
                {busy === r.id ? null : <Upload />}
                올리기
              </Button>
              <Button variant="ghost" size="sm" onClick={() => onDownload(r)}>
                <Download />
                내려받기
              </Button>
              <Button variant="ghost" size="sm" className="text-muted-foreground hover:text-destructive" onClick={() => setConfirm(r)}>
                지우기
              </Button>
            </div>
          </li>
        ))}
      </ul>
      <ConfirmDialog
        open={Boolean(confirm)}
        onOpenChange={(o) => (o ? undefined : setConfirm(null))}
        title="이 녹음을 지울까요?"
        description="이 브라우저에 남은 녹음이 지워지고 되돌릴 수 없어요. 필요하면 먼저 내려받아 두세요."
        confirmLabel="지우기"
        destructive
        onConfirm={() => {
          if (confirm) onDiscard(confirm);
          setConfirm(null);
        }}
      />
    </section>
  );
}
