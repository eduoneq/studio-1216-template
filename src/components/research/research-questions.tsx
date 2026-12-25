"use client";

import * as React from "react";
import { Check, Trash2, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/controls";
import { Textarea } from "@/components/ui/input";
import { RESEARCH_STAGES, STAGE_LABEL, basisText } from "@/lib/research/shared";
import { cn } from "@/lib/utils";
import type { ResearchQuestion, ResearchSource, ResearchStage } from "@/lib/types";
import { SourceChips } from "./source-chips";

const STAGE_OPTIONS = RESEARCH_STAGES.map((s) => ({ value: s, label: STAGE_LABEL[s] }));
const QUIET_FIELD = "border-transparent bg-transparent shadow-none hover:border-input focus-visible:border-ring";
const AUTO_GROW = "resize-none overflow-hidden [field-sizing:content]";

/**
 * 질문지 — 질문마다 단계 꼬리표(도입·성장·위기·현재·조언) · 고칠 수 있는 질문 · 근거 한 줄 · 채택/채택 취소 · 삭제.
 * 단계 순서로 늘어놓는다(꼬리표를 바꾸면 그 단계 자리로 옮겨 간다). 다른 기능에는 채택한 질문만 넘긴다.
 */
export function QuestionsEditor({
  questions,
  byNumber,
  readOnly,
  onChange,
  focusId,
}: {
  questions: ResearchQuestion[];
  byNumber: Map<number, ResearchSource>;
  readOnly: boolean;
  onChange: (next: ResearchQuestion[]) => void;
  /** 방금 직접 추가한 질문 — 글 칸에 커서를 둔다 */
  focusId?: string | null;
}) {
  const replace = (id: string, patch: Partial<ResearchQuestion>) => onChange(questions.map((q) => (q.id === id ? { ...q, ...patch } : q)));
  const ordered = RESEARCH_STAGES.flatMap((stage) => questions.filter((q) => q.stage === stage));

  if (!ordered.length) {
    return <p className="rounded-lg border border-dashed px-3 py-4 text-center text-sm text-muted-foreground">질문이 아직 없어요. 질문지 초안을 만들거나 질문을 직접 추가할 수 있어요.</p>;
  }
  return (
    <ol className="grid divide-y rounded-lg border">
      {ordered.map((q, i) => {
        const n = i + 1;
        const basis = basisText(q);
        return (
          <li key={q.id} className={cn("grid gap-2 px-3 py-3 sm:px-4", !q.adopted && "bg-muted/40")} data-testid="research-question" data-adopted={q.adopted ? "true" : "false"}>
            <div className="flex flex-wrap items-center gap-2">
              <Select
                aria-label={`질문 ${n} 단계`}
                value={q.stage}
                disabled={readOnly}
                options={STAGE_OPTIONS}
                className="h-9 w-auto gap-1 rounded-sm px-2 text-xs font-medium sm:h-8"
                onValueChange={(v) => replace(q.id, { stage: v as ResearchStage })}
              />
              <span className="text-xs text-muted-foreground tabular">질문 {n}</span>
              {!q.adopted ? <span className="text-xs text-muted-foreground">· 채택 안 함</span> : null}
              {q.origin === "manual" ? <span className="text-xs text-muted-foreground">· 직접 추가</span> : null}
            </div>
            <Textarea
              aria-label={`질문 ${n}`}
              value={q.question}
              readOnly={readOnly}
              rows={1}
              maxLength={1000}
              autoFocus={focusId === q.id}
              placeholder="질문을 적어 주세요"
              className={cn(AUTO_GROW, QUIET_FIELD, "-mx-2 min-h-9 px-2 py-1.5 text-md font-medium [word-break:keep-all]", !q.adopted && "text-muted-foreground")}
              onChange={(e) => replace(q.id, { question: e.target.value })}
            />
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <p className="min-w-0 flex-1 basis-56 text-xs text-muted-foreground [word-break:keep-all]" data-testid="research-question-basis">
                {basis ? (
                  <>
                    근거: {basis} {q.basisKind === "source" ? <SourceChips nums={q.sources} byNumber={byNumber} /> : null}
                  </>
                ) : (
                  "근거 없음"
                )}
              </p>
              {!readOnly ? (
                <div className="flex items-center gap-1">
                  <Button
                    variant={q.adopted ? "ghost" : "outline"}
                    size="sm"
                    className={cn(q.adopted && "text-muted-foreground")}
                    aria-pressed={q.adopted}
                    aria-label={q.adopted ? `질문 ${n} 채택 취소` : `질문 ${n} 채택`}
                    onClick={() => replace(q.id, { adopted: !q.adopted })}
                    data-testid="research-question-adopt"
                  >
                    {q.adopted ? <Undo2 /> : <Check />} {q.adopted ? "채택 취소" : "채택"}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-muted-foreground hover:text-destructive"
                    aria-label={`질문 ${n} 삭제`}
                    onClick={() => onChange(questions.filter((x) => x.id !== q.id))}
                    data-testid="research-question-remove"
                  >
                    <Trash2 /> 삭제
                  </Button>
                </div>
              ) : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
