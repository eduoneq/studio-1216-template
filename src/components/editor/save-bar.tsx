"use client";

import * as React from "react";
import { AlertTriangle, CheckCircle2, Info, Redo2, Save, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/controls";
import { ErrorNotice } from "@/components/common/status";
import { cn } from "@/lib/utils";
import type { ErrorInfo } from "@/lib/types";

/** 화면 아래에 붙는 저장 막대: 아직 저장하지 않은 곳 수 · 오류/경고 · 실행 취소 · 저장 */
export function SaveBar({
  version,
  unsavedCount,
  inputErrorCount,
  errorCount,
  warningCount,
  canUndo,
  canRedo,
  saving,
  saveError,
  onSave,
  onDiscard,
  onUndo,
  onRedo,
  onJumpToError,
  onJumpToWarning,
  onDismissError,
}: {
  version: number;
  unsavedCount: number;
  inputErrorCount: number;
  errorCount: number;
  warningCount: number;
  canUndo: boolean;
  canRedo: boolean;
  saving: boolean;
  saveError: ErrorInfo | null;
  onSave: () => void;
  onDiscard: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onJumpToError: () => void;
  onJumpToWarning: () => void;
  onDismissError: () => void;
}) {
  const dirty = unsavedCount > 0;
  const blocking = errorCount + inputErrorCount;
  // 바뀐 것이 있을 때만 화면 아래에 떠오른다. 평소엔 목록 끝의 조용한 한 줄
  const floating = dirty || Boolean(saveError) || inputErrorCount > 0;
  return (
    <div className={cn("z-20 grid gap-2", floating && "sticky bottom-3")} data-testid="save-bar" data-dirty={dirty ? "true" : "false"}>
      {saveError ? (
        <ErrorNotice
          title="저장하지 못했어요"
          error={saveError}
          className="shadow-[var(--shadow-card)]"
          action={
            <Button size="xs" variant="ghost" onClick={onDismissError}>
              닫기
            </Button>
          }
        />
      ) : null}
      <div
        role="region"
        aria-label="저장 상태"
        className={cn(
          "flex min-h-12 flex-wrap items-center gap-x-3 gap-y-2 rounded-xl px-3 py-2",
          floating ? "enter border border-warning/40 bg-card shadow-[var(--shadow-pop)]" : "text-muted-foreground",
        )}
      >
        <p className={cn("flex min-w-0 items-center gap-1.5 text-sm", dirty && "font-medium text-foreground")} role="status" data-testid="dirty-status">
          {dirty ? (
            <>
              <span className="size-2 shrink-0 rounded-full bg-warning" aria-hidden />
              <span>
                고친 내용 <span className="tabular">{unsavedCount}</span>곳이 아직 저장되지 않았어요
              </span>
            </>
          ) : (
            <>
              <CheckCircle2 className="size-4 shrink-0 text-success" aria-hidden />
              모든 변경 저장됨 · v{version}
            </>
          )}
        </p>
        {blocking ? (
          <button type="button" onClick={onJumpToError} className="inline-flex items-center gap-1 text-sm font-medium text-destructive underline-offset-2 hover:underline" data-testid="error-count">
            <AlertTriangle className="size-3.5" aria-hidden />
            <span>
              저장 전에 고칠 곳 <span className="tabular">{blocking}</span>개
            </span>
          </button>
        ) : null}
        {warningCount ? (
          <button type="button" onClick={onJumpToWarning} className="inline-flex items-center gap-1 text-sm text-warning underline-offset-2 hover:underline" data-testid="warning-count">
            <Info className="size-3.5" aria-hidden />
            <span>
              확인해 볼 곳 <span className="tabular">{warningCount}</span>개
            </span>
          </button>
        ) : null}
        <div className="ml-auto flex items-center gap-1">
          <Button variant="ghost" size="icon-sm" aria-label="실행 취소" title="실행 취소 (Ctrl+Z)" disabled={!canUndo || saving} onClick={onUndo}>
            <Undo2 />
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label="다시 실행" title="다시 실행 (Ctrl+Shift+Z)" disabled={!canRedo || saving} onClick={onRedo}>
            <Redo2 />
          </Button>
          {floating ? (
            <>
              <Button variant="ghost" size="sm" disabled={!dirty || saving} onClick={onDiscard}>
                변경 취소
              </Button>
              <Button size="sm" onClick={onSave} loading={saving} disabled={!dirty && !inputErrorCount} data-testid="save-button">
                {saving ? null : <Save />} 저장
                <Kbd className="hidden border-white/25 bg-white/10 text-primary-foreground sm:inline-flex">Ctrl S</Kbd>
              </Button>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
