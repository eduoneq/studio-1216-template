"use client";

import * as React from "react";
import { RadioGroup } from "radix-ui";
import { cn } from "@/lib/utils";

export interface Choice<T extends string> {
  value: T;
  /** 보이는 이름이자 접근성 이름 (힌트는 설명으로 따로 읽힌다) */
  label: string;
  /** 오른쪽에 붙는 작은 상태 (예: "녹음 2개", "아직 없음") */
  hint?: React.ReactNode;
  icon?: React.ElementType;
  /** 고를 수는 있지만 내보낼 데이터가 없는 항목 — 흐리게 */
  muted?: boolean;
}

/**
 * 칩 모양 라디오 묶음 (Radix RadioGroup — 화살표 키 이동·스크린 리더 지원).
 * 고른 칩만 보라 선과 연한 보라 면. 설명은 묶음 아래 한 줄로 따로 보여 준다.
 */
export function ChoiceGroup<T extends string>({
  value,
  onChange,
  choices,
  labelledBy,
  className,
  testId,
}: {
  value: T;
  onChange: (v: T) => void;
  choices: Array<Choice<T>>;
  /** 묶음 이름을 가진 요소의 id (aria-labelledby) */
  labelledBy: string;
  className?: string;
  testId?: string;
}) {
  const baseId = React.useId();
  return (
    <RadioGroup.Root
      value={value}
      onValueChange={(v) => onChange(v as T)}
      aria-labelledby={labelledBy}
      orientation="horizontal"
      className={cn("flex flex-wrap gap-2", className)}
      data-testid={testId}
    >
      {choices.map((c) => {
        const Icon = c.icon;
        const hintId = c.hint ? `${baseId}-${c.value}-hint` : undefined;
        return (
          <RadioGroup.Item
            key={c.value}
            value={c.value}
            data-value={c.value}
            aria-label={c.label}
            aria-describedby={hintId}
            className={cn(
              "press inline-flex h-9 min-w-0 items-center gap-2 rounded-lg border bg-card px-3 text-base transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring data-[state=checked]:border-primary data-[state=checked]:bg-secondary data-[state=checked]:text-secondary-foreground",
              c.muted && "data-[state=unchecked]:text-muted-foreground",
            )}
          >
            {Icon ? <Icon className="size-4 shrink-0 stroke-[1.75]" aria-hidden /> : null}
            <span className="font-medium">{c.label}</span>
            {c.hint ? (
              <span id={hintId} className="tabular text-xs text-muted-foreground">
                {c.hint}
              </span>
            ) : null}
          </RadioGroup.Item>
        );
      })}
    </RadioGroup.Root>
  );
}
