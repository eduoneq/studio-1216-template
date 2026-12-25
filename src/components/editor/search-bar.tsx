"use client";

import * as React from "react";
import { CaseSensitive, ChevronDown, ChevronUp, Replace, ReplaceAll, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface SearchState {
  query: string;
  replacement: string;
  caseSensitive: boolean;
  showReplace: boolean;
  /** 현재 일치 항목 번호 (0부터) */
  index: number;
}

export const EMPTY_SEARCH: SearchState = { query: "", replacement: "", caseSensitive: false, showReplace: false, index: 0 };

const fieldClass =
  "h-8 w-full min-w-0 rounded-md border border-input bg-card px-2.5 text-sm transition-colors placeholder:text-subtle-foreground focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/15";

/** 찾기·바꾸기 도구 모음 */
export function SearchBar({
  state,
  onChange,
  total,
  current,
  onMove,
  onReplaceOne,
  onReplaceAll,
}: {
  state: SearchState;
  onChange: (patch: Partial<SearchState>) => void;
  total: number;
  /** 1부터 시작하는 현재 번호 (없으면 0) */
  current: number;
  onMove: (delta: 1 | -1) => void;
  onReplaceOne: () => void;
  onReplaceAll: () => void;
}) {
  const searchId = React.useId();
  const active = state.query.trim().length > 0;
  return (
    <div className="grid gap-2" role="search" aria-label="찾기·바꾸기">
      <div className="flex flex-wrap items-center gap-1.5">
        <div className="relative min-w-0 flex-1 basis-36 sm:basis-48">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-subtle-foreground" aria-hidden />
          <input
            id={searchId}
            type="search"
            aria-label="전사문에서 찾기"
            placeholder="찾기"
            value={state.query}
            onChange={(e) => onChange({ query: e.target.value, index: 0 })}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === "Enter") {
                e.preventDefault();
                onMove(e.shiftKey ? -1 : 1);
              } else if (e.key === "Escape" && state.query) {
                e.preventDefault();
                onChange({ query: "", index: 0 });
              }
            }}
            className={cn(fieldClass, "pl-8 pr-8 [&::-webkit-search-cancel-button]:hidden")}
            data-testid="editor-search"
          />
          {state.query ? (
            <button
              type="button"
              aria-label="찾기 지우기"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-subtle-foreground hover:text-foreground"
              onClick={() => onChange({ query: "", index: 0 })}
            >
              <X className="size-3.5" />
            </button>
          ) : null}
        </div>
        <span className="min-w-10 text-center text-xs tabular text-muted-foreground sm:min-w-14" role="status" data-testid="search-count">
          {active ? (total ? `${current}/${total}` : "없음") : ""}
        </span>
        <Button variant="ghost" size="icon-sm" aria-label="이전 결과" title="이전 결과 (Shift+Enter)" disabled={!total} onClick={() => onMove(-1)}>
          <ChevronUp />
        </Button>
        <Button variant="ghost" size="icon-sm" aria-label="다음 결과" title="다음 결과 (Enter)" disabled={!total} onClick={() => onMove(1)}>
          <ChevronDown />
        </Button>
        <Button
          variant={state.caseSensitive ? "secondary" : "ghost"}
          size="icon-sm"
          aria-label="대소문자 구분"
          aria-pressed={state.caseSensitive}
          title="영문 대소문자 구분"
          onClick={() => onChange({ caseSensitive: !state.caseSensitive, index: 0 })}
        >
          <CaseSensitive />
        </Button>
        <Button
          variant={state.showReplace ? "secondary" : "ghost"}
          size="sm"
          aria-label="찾아 바꾸기"
          className="px-2 sm:px-3"
          aria-pressed={state.showReplace}
          aria-expanded={state.showReplace}
          onClick={() => onChange({ showReplace: !state.showReplace })}
        >
          <Replace /> <span className="hidden sm:inline">찾아 바꾸기</span>
        </Button>
      </div>
      {state.showReplace ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <input
            type="text"
            aria-label="바꿀 내용"
            placeholder="바꿀 내용"
            value={state.replacement}
            onChange={(e) => onChange({ replacement: e.target.value })}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === "Enter") {
                e.preventDefault();
                if (total) onReplaceOne();
              }
            }}
            className={cn(fieldClass, "flex-1 basis-48")}
            data-testid="editor-replace"
          />
          <Button variant="outline" size="sm" disabled={!total} onClick={onReplaceOne}>
            <Replace /> 바꾸기
          </Button>
          <Button variant="outline" size="sm" disabled={!total} onClick={onReplaceAll}>
            <ReplaceAll /> 모두 바꾸기
          </Button>
        </div>
      ) : null}
    </div>
  );
}
