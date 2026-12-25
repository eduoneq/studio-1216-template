"use client";

import * as React from "react";
import { Download, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export interface ConflictInfo {
  baseVersion: number;
  latestVersion: number | null;
}

/** 숫자 뒤 조사 '로/으로' (0·3·6으로 끝나면 '으로') */
function versionRo(n: number): string {
  return [0, 3, 6].includes(n % 10) ? "으로" : "로";
}

/** 409 VERSION_CONFLICT — 다른 곳에서 먼저 저장함 */
export function ConflictDialog({
  conflict,
  onClose,
  onLoadLatest,
  onOverwrite,
  busy,
}: {
  conflict: ConflictInfo | null;
  onClose: () => void;
  onLoadLatest: () => void;
  onOverwrite: () => void;
  busy: "load" | "overwrite" | null;
}) {
  return (
    <Dialog open={conflict !== null} onOpenChange={(o) => (!o && !busy ? onClose() : undefined)}>
      <DialogContent className="max-w-md" data-testid="conflict-dialog">
        <DialogHeader>
          <DialogTitle>다른 곳에서 먼저 저장했어요</DialogTitle>
          <DialogDescription>
            이 화면에서 v{conflict?.baseVersion ?? "?"} 기준으로 고치는 동안 다른 창이나 다른 사람이
            {conflict?.latestVersion ? ` v${conflict.latestVersion}${versionRo(conflict.latestVersion)}` : ""} 먼저 저장했어요. 어느 쪽을 남길까요?
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          <Button variant="outline" className="h-auto justify-start whitespace-normal py-2.5 text-left" onClick={onLoadLatest} loading={busy === "load"} disabled={busy !== null}>
            <Download />
            <span className="grid gap-0.5">
              <span>최신 내용 불러오기</span>
              <span className="text-xs font-normal text-muted-foreground">다른 곳에서 저장한 내용을 보여 줘요. 이 화면에서 고친 내용은 사라져요.</span>
            </span>
          </Button>
          <Button className="h-auto justify-start whitespace-normal py-2.5 text-left" onClick={onOverwrite} loading={busy === "overwrite"} disabled={busy !== null}>
            <Upload />
            <span className="grid gap-0.5">
              <span>내가 고친 내용으로 덮어쓰기</span>
              <span className="text-xs font-normal text-primary-foreground/80">이 화면의 내용을 새 버전으로 저장해요. 덮어쓴 내용도 버전 기록에 남아서 되돌릴 수 있어요.</span>
            </span>
          </Button>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={busy !== null}>
            계속 고치기
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export interface LeaveRequest {
  /** 무엇을 하려는지 (설명 문구) */
  target: string;
  proceed: () => void;
}

/** 저장하지 않은 변경이 있을 때 다른 파일·탭으로 이동하기 전 확인 */
export function LeaveDialog({
  request,
  unsavedCount,
  onCancel,
  onSaveAndLeave,
  onLeave,
  saving,
}: {
  request: LeaveRequest | null;
  unsavedCount: number;
  onCancel: () => void;
  onSaveAndLeave: () => void;
  onLeave: () => void;
  saving: boolean;
}) {
  return (
    <Dialog open={request !== null} onOpenChange={(o) => (!o && !saving ? onCancel() : undefined)}>
      <DialogContent className="max-w-md" data-testid="leave-dialog">
        <DialogHeader>
          <DialogTitle>
            고친 내용 <span className="tabular">{unsavedCount}</span>곳이 아직 저장되지 않았어요
          </DialogTitle>
          <DialogDescription>
            {request?.target} 전에 저장할까요? 저장하지 않고 이동해도 이 브라우저 탭을 닫기 전까지는 고친 내용이 남아 있어서, 돌아오면 이어서 고칠 수 있어요.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost" onClick={onCancel} disabled={saving}>
            취소
          </Button>
          <Button variant="outline" onClick={onLeave} disabled={saving}>
            저장하지 않고 이동
          </Button>
          <Button onClick={onSaveAndLeave} loading={saving}>
            저장하고 이동
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
