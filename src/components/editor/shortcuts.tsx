"use client";

import * as React from "react";
import { Kbd } from "@/components/ui/controls";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export interface ShortcutItem {
  keys: string[][];
  label: string;
}

/** 단축키 묶음 — 도움말 창이 이 순서대로 보여 준다 */
export const SHORTCUT_GROUPS: Array<{ title: string; items: ShortcutItem[] }> = [
  {
    title: "재생",
    items: [
      { keys: [["Alt", "K"]], label: "재생 / 일시정지" },
      { keys: [["Alt", "J"], ["Alt", "L"]], label: "5초 뒤로 / 앞으로" },
      { keys: [["←"], ["→"]], label: "재생 위치 막대에서 1초 이동 (Shift는 5초)" },
    ],
  },
  {
    title: "문장 고치기",
    items: [
      { keys: [["Alt", "↑"], ["Alt", "↓"]], label: "이전 / 다음 문장의 같은 칸으로" },
      { keys: [["Alt", "["], ["Alt", "]"]], label: "지금 재생 위치를 시작 / 끝 시간으로" },
      { keys: [["Ctrl", "Enter"]], label: "커서 위치에서 문장 나누기" },
      { keys: [["Enter"]], label: "시간 칸에 적은 시간 확정" },
      { keys: [["Esc"]], label: "칸에서 나가기 (시간 칸은 원래 값으로)" },
    ],
  },
  {
    title: "저장·되돌리기",
    items: [
      { keys: [["Ctrl", "S"]], label: "저장" },
      { keys: [["Ctrl", "Z"], ["Ctrl", "Shift", "Z"]], label: "실행 취소 / 다시 실행 (입력 칸 밖에서)" },
      { keys: [["?"]], label: "이 도움말 열기" },
    ],
  },
];

export const SHORTCUTS: ShortcutItem[] = SHORTCUT_GROUPS.flatMap((g) => g.items);

export function ShortcutsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>키보드 단축키</DialogTitle>
          <DialogDescription>Mac에서는 Ctrl 대신 ⌘를 눌러요. 시간 칸에는 01:23.45, 1:02:03, 83.5(초)처럼 적어요.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-5">
          {SHORTCUT_GROUPS.map((g) => (
            <section key={g.title} className="grid gap-1" aria-label={g.title}>
              <h3 className="text-sm font-semibold">{g.title}</h3>
              <dl className="grid">
                {g.items.map((s) => (
                  <div key={s.label} className="flex min-h-9 items-center justify-between gap-3 border-b py-1.5 last:border-b-0">
                    <dt className="text-sm text-muted-foreground">{s.label}</dt>
                    <dd className="flex shrink-0 flex-wrap items-center justify-end gap-1">
                      {s.keys.map((combo, i) => (
                        <React.Fragment key={i}>
                          {i > 0 ? (
                            <span aria-hidden className="px-0.5 text-xs text-subtle-foreground">
                              /
                            </span>
                          ) : null}
                          <span className="inline-flex items-center gap-0.5">
                            {combo.map((k) => (
                              <Kbd key={k}>{k}</Kbd>
                            ))}
                          </span>
                        </React.Fragment>
                      ))}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}

export interface ShortcutHandlers {
  save: () => void;
  togglePlay: () => void;
  skip: (deltaMs: number) => void;
  undo: () => void;
  redo: () => void;
  help: () => void;
}

function isTypingTarget(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el || !el.tagName) return false;
  return el.isContentEditable || el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT";
}

/** 편집기 전역 단축키 (창 keydown). 글자 키는 IME·자판 배열과 무관하게 e.code 로 본다 */
export function useEditorShortcuts(handlers: ShortcutHandlers) {
  const onKey = React.useEffectEvent((e: KeyboardEvent) => {
    if (e.defaultPrevented) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && !e.altKey && e.code === "KeyS") {
      e.preventDefault();
      handlers.save();
      return;
    }
    if (e.isComposing) return;
    // 다른 확인 창이 열려 있으면 나머지 단축키는 쉰다
    if (document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]')) return;
    if (e.altKey && !mod && (e.code === "KeyK" || e.code === "KeyJ" || e.code === "KeyL")) {
      e.preventDefault();
      if (e.code === "KeyK") handlers.togglePlay();
      else handlers.skip(e.code === "KeyJ" ? -5000 : 5000);
      return;
    }
    const typing = isTypingTarget(e.target);
    if (!typing && mod && !e.altKey && (e.code === "KeyZ" || e.code === "KeyY")) {
      e.preventDefault();
      if (e.code === "KeyY" || e.shiftKey) handlers.redo();
      else handlers.undo();
      return;
    }
    if (!typing && !mod && !e.altKey && e.key === "?") {
      e.preventDefault();
      handlers.help();
    }
  });
  React.useEffect(() => {
    const listener = (e: KeyboardEvent) => onKey(e);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);
}
