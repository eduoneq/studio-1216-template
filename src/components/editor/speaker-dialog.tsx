"use client";

import * as React from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { listSpeakers, MAX_SPEAKER_LENGTH, type EditSegment } from "@/lib/transcripts/edit-ops";
import type { EditorController } from "./editor-controller";

const NONE = "\u0000none";

/** 이름 뒤에 붙는 조사 '로/으로' — 한글로 끝나지 않으면 '(으)로' */
function particleRo(name: string): string {
  const code = name.charCodeAt(name.length - 1);
  if (code < 0xac00 || code > 0xd7a3) return "(으)로";
  const jong = (code - 0xac00) % 28;
  return jong === 0 || jong === 8 ? "로" : "으로";
}

/** 화자 이름: 화자별 문장 수 + 이름 한 번에 바꾸기 (초안에 반영 → 저장하면 확정) */
export function SpeakerDialog({ open, onOpenChange, segments, controller }: { open: boolean; onOpenChange: (open: boolean) => void; segments: EditSegment[]; controller: EditorController }) {
  const speakers = React.useMemo(() => listSpeakers(segments), [segments]);
  const [names, setNames] = React.useState<Record<string, string>>({});

  const rename = (from: string | null) => {
    const id = from ?? NONE;
    const to = (names[id] ?? "").trim();
    if (!to) return;
    const count = controller.renameSpeaker(from, to);
    if (!count) {
      toast.info("바뀐 문장이 없어요");
      return;
    }
    setNames((m) => ({ ...m, [id]: "" }));
    toast.success(`문장 ${count}개의 화자를 '${to}'${particleRo(to)} 바꿨어요`, { description: "저장하면 확정돼요." });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>화자 이름</DialogTitle>
          <DialogDescription>같은 화자의 이름을 한 번에 바꿔요. 예: 화자 1 → 진행자. 바꾼 이름은 저장하면 확정돼요.</DialogDescription>
        </DialogHeader>
        {speakers.length === 0 ? (
          <p className="text-sm text-muted-foreground">아직 문장이 없어요</p>
        ) : (
          <ul className="grid divide-y rounded-lg border" aria-label="화자 목록" data-testid="speaker-list">
            {speakers.map((s) => {
              const id = s.name ?? NONE;
              const label = s.name ?? "화자 없음";
              const value = names[id] ?? "";
              return (
                <li key={id} className="grid gap-2 px-3 py-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_auto] sm:items-center">
                  <div className="grid min-w-0 gap-0.5">
                    <span className={s.name ? "truncate text-base font-medium" : "truncate text-base text-muted-foreground"} title={label}>
                      {label}
                    </span>
                    <span className="text-xs text-muted-foreground tabular">문장 {s.count}개</span>
                  </div>
                  <Input
                    aria-label={`${label} 새 이름`}
                    placeholder={s.name ? "새 이름" : "이 문장들에 붙일 이름"}
                    maxLength={MAX_SPEAKER_LENGTH}
                    value={value}
                    onChange={(e) => setNames((m) => ({ ...m, [id]: e.target.value }))}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        rename(s.name);
                      }
                    }}
                  />
                  <Button variant="outline" disabled={!value.trim()} onClick={() => rename(s.name)} aria-label={`${label} 이름 바꾸기`}>
                    바꾸기
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            닫기
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
