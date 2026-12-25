"use client";

import * as React from "react";
import { PencilLine } from "lucide-react";
import { DemoBadge } from "@/components/common/status";
import type { VisualSource } from "@/lib/higgsfield/api-types";
import { SOURCE_LABEL, sourceGroupLabel } from "@/lib/higgsfield/source-labels";
import type { VisualSourceKind } from "@/lib/types";
import { cn } from "@/lib/utils";

/**
 * 비주얼 출처 고르기 — 종류별 묶음(정리 핵심 발언 · 사전 인터뷰 노트 · 원고 기사 초안 · 촬영본 편집 숏폼 후보)과 '직접 적기'.
 * 묶음 이름(12px)은 출처 이름 + 승인 상태라 묶음이 하나여도 단다(어디서 온 문구인지 늘 보이게). 고른 항목만 보라 테두리 + 옅은 보라 면.
 * 데모 데이터에서 온 문구는 '데모' 칩을 지우지 않는다.
 */
export interface SourcePickerItem {
  key: string;
  primary: string;
  secondary?: string | null;
  demo?: boolean;
}

export interface SourcePickerGroup {
  id: string;
  label: string;
  items: SourcePickerItem[];
  /** 이 묶음이 비었을 때 한 줄 안내 (없으면 묶음을 숨긴다) */
  emptyText?: string;
}

export const MANUAL_KEY = "manual";

/**
 * 한 출처 종류를 승인 상태로 나눈 묶음 — 승인한 것 먼저('… · 승인 완료'), 그다음 '… · 승인 전'.
 * 항목이 없으면 출처 이름과 안내 한 줄의 묶음 하나. 묶음 id 는 처음 묶음이 종류 이름, 승인 전 묶음이 둘째면 '<종류>-pending'.
 */
export function approvalGroups(kind: VisualSourceKind, sources: VisualSource[], toItem: (s: VisualSource) => SourcePickerItem, emptyText: string): SourcePickerGroup[] {
  if (!sources.length) return [{ id: kind, label: SOURCE_LABEL[kind], items: [], emptyText }];
  const approved = sources.filter((s) => s.approved);
  const pending = sources.filter((s) => !s.approved);
  const groups: SourcePickerGroup[] = [];
  if (approved.length) groups.push({ id: kind, label: sourceGroupLabel(kind, true), items: approved.map(toItem) });
  if (pending.length) groups.push({ id: approved.length ? `${kind}-pending` : kind, label: sourceGroupLabel(kind, false), items: pending.map(toItem) });
  return groups;
}

export function SourcePicker({
  label,
  groups,
  value,
  onChange,
  manualLabel,
  manualDescription,
  demoReason,
  optionTestId = "visual-source-option",
}: {
  label: string;
  groups: SourcePickerGroup[];
  value: string | null;
  onChange: (key: string) => void;
  /** 있으면 '직접 적기' 항목을 맨 아래에 둔다 */
  manualLabel?: string;
  manualDescription?: string;
  demoReason?: string;
  optionTestId?: string;
}) {
  const shown = groups.filter((g) => g.items.length || g.emptyText);
  const showGroupNames = shown.length + (manualLabel ? 1 : 0) > 0;
  return (
    <fieldset className="grid min-w-0 gap-2">
      <legend className="mb-1 text-sm font-medium">{label}</legend>
      <div role="radiogroup" aria-label={label} className="grid max-h-80 gap-3 overflow-y-auto pr-1 scrollbar-thin">
        {shown.map((g) => (
          <div key={g.id} className="grid gap-1.5" data-testid={`visual-source-group-${g.id}`}>
            {showGroupNames ? (
              <p className="text-xs font-medium text-muted-foreground">
                {g.label}
                {g.items.length ? <span className="tabular"> {g.items.length}</span> : null}
              </p>
            ) : null}
            {g.items.length ? (
              g.items.map((item) => (
                <SourceOption key={item.key} item={item} checked={value === item.key} onSelect={() => onChange(item.key)} demoReason={demoReason} testId={optionTestId} />
              ))
            ) : (
              <p className="rounded-lg border border-dashed px-3.5 py-2.5 text-sm text-muted-foreground">{g.emptyText}</p>
            )}
          </div>
        ))}
        {manualLabel ? (
          <div className="grid gap-1.5">
            {showGroupNames ? <p className="text-xs font-medium text-muted-foreground">직접 적기</p> : null}
            <button
              type="button"
              role="radio"
              aria-checked={value === MANUAL_KEY}
              onClick={() => onChange(MANUAL_KEY)}
              data-testid="visual-source-manual"
              className={cn(
                "press flex min-h-11 items-start gap-2 rounded-lg border bg-card px-3.5 py-2.5 text-left transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                value === MANUAL_KEY && "border-primary bg-secondary",
              )}
            >
              <PencilLine className="mt-0.5 size-4 shrink-0 stroke-[1.75] text-muted-foreground" aria-hidden />
              <span className="grid gap-0.5">
                <span className="text-sm">{manualLabel}</span>
                {manualDescription ? <span className="text-xs text-muted-foreground">{manualDescription}</span> : null}
              </span>
            </button>
          </div>
        ) : null}
      </div>
    </fieldset>
  );
}

function SourceOption({ item, checked, onSelect, demoReason, testId }: { item: SourcePickerItem; checked: boolean; onSelect: () => void; demoReason?: string; testId: string }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      onClick={onSelect}
      data-testid={testId}
      className={cn(
        "press grid min-h-11 content-center gap-1 rounded-lg border bg-card px-3.5 py-2.5 text-left transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
        checked && "border-primary bg-secondary",
      )}
    >
      <span className="line-clamp-3 text-sm">{item.primary}</span>
      {item.secondary || item.demo ? (
        <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          {item.demo ? <DemoBadge reason={demoReason} /> : null}
          {item.secondary ? <span>{item.secondary}</span> : null}
        </span>
      ) : null}
    </button>
  );
}
