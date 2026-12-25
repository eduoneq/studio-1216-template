"use client";

import { CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { SaveState } from "./use-autosave";

/** 자동 저장 상태 한 줄 — 저장하는 중 · 저장됨 · 저장하지 못했어요(다시 시도) */
export function SaveStatus({ state, onRetry, testId, idleText = "고치면 자동으로 저장돼요" }: { state: SaveState; onRetry: () => void; testId?: string; idleText?: string }) {
  return (
    <span className="flex min-h-8 items-center gap-1.5 text-xs text-muted-foreground" aria-live="polite" data-testid={testId} data-state={state.status}>
      {state.status === "saving" ? (
        "저장하는 중"
      ) : state.status === "saved" ? (
        <>
          <CheckCircle2 className="size-3.5 text-success" aria-hidden /> 저장됨
        </>
      ) : state.status === "error" ? (
        <>
          <span className="text-destructive">저장하지 못했어요</span>
          <Button type="button" size="xs" variant="ghost" onClick={onRetry}>
            다시 시도
          </Button>
        </>
      ) : (
        idleText
      )}
    </span>
  );
}
