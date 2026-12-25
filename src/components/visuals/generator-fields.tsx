"use client";

import * as React from "react";
import { Calculator, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/controls";
import { Label, Textarea } from "@/components/ui/input";
import { ErrorNotice } from "@/components/common/status";
import type { EstimateVisualBody, VisualChannelOption, VisualModelInfo, VisualSourcesResponse } from "@/lib/higgsfield/api-types";
import { styleForChannel } from "@/lib/higgsfield/channel-style";
import type { ErrorInfo } from "@/lib/types";
import { cn } from "@/lib/utils";
import { toErrorInfo, useEstimateVisual } from "./use-visuals";

export function formatUsd(usd: string | null | undefined): string | null {
  if (!usd) return null;
  const n = Number(usd);
  if (!Number.isFinite(n)) return null;
  return `US$${usd.trim()}`;
}

export function ModelSelect({ id, models, value, onChange, disabled }: { id: string; models: VisualModelInfo[]; value: string; onChange: (v: string) => void; disabled?: boolean }) {
  const current = models.find((m) => m.id === value);
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>모델</Label>
      <Select
        id={id}
        value={value}
        onValueChange={onChange}
        disabled={disabled}
        aria-label="Higgsfield 모델"
        options={models.map((m) => ({ value: m.id, label: `${m.label}${m.isDefault ? " · 기본" : ""}`, description: `${m.vendor} · ${m.description}` }))}
      />
      {current ? <p className="text-xs text-muted-foreground">{current.description}</p> : null}
    </div>
  );
}

export function OptionSelect({
  id,
  label,
  value,
  options,
  onChange,
  hint,
}: {
  id: string;
  label: string;
  value: string;
  options: Array<{ value: string; label: string }>;
  onChange: (v: string) => void;
  hint?: React.ReactNode;
}) {
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Select id={id} value={value} onValueChange={onChange} options={options} aria-label={label} />
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

export function PromptField({
  id,
  value,
  onChange,
  maxLength,
  edited,
  onReset,
  basedOn,
  loading,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  maxLength: number;
  edited: boolean;
  onReset: () => void;
  basedOn?: string[];
  loading?: boolean;
}) {
  const over = value.length > maxLength;
  const hintId = `${id}-hint`;
  return (
    <div className="grid gap-1.5">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <Label htmlFor={id}>프롬프트 (영어 권장)</Label>
        {edited ? (
          <Button type="button" variant="ghost" size="xs" onClick={onReset}>
            <RotateCcw /> 추천 프롬프트로 되돌리기
          </Button>
        ) : null}
      </div>
      <Textarea
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        rows={5}
        placeholder={loading ? "추천 프롬프트를 불러오는 중" : "만들고 싶은 장면을 영어로 적어 주세요. 이미지 안에 글자가 생기지 않게 'no text'를 넣으면 좋아요"}
        aria-invalid={over || undefined}
        aria-describedby={hintId}
        className="font-mono text-xs"
        spellCheck={false}
      />
      <div id={hintId} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span className="min-w-0 flex-1">
          {basedOn?.length ? <>추천 근거 — {basedOn.join(" · ")}</> : "모델은 영어 프롬프트를 가장 잘 따라요. 인터뷰 원문(한국어)은 이미지 안 글자로 새지 않게 넣지 않았어요"}
        </span>
        <span className={cn("tabular shrink-0", over && "font-medium text-destructive")}>
          {value.length.toLocaleString("ko-KR")} / {maxLength.toLocaleString("ko-KR")}자
        </span>
      </div>
    </div>
  );
}

/** "예상 비용 확인" — 현재 설정과 같은 요청에 대한 결과만 보여 준다 */
export function useEstimate(body: EstimateVisualBody | null) {
  const m = useEstimateVisual();
  const key = body ? JSON.stringify(body) : "";
  const [result, setResult] = React.useState<{ key: string; usd?: string; modelLabel?: string; error?: ErrorInfo } | null>(null);
  const run = () => {
    if (!body) return;
    const k = key;
    m.mutate(body, {
      onSuccess: (r) => setResult({ key: k, usd: r.usd, modelLabel: r.modelLabel }),
      onError: (e) => setResult({ key: k, error: toErrorInfo(e) }),
    });
  };
  return { run, pending: m.isPending, result: result && result.key === key ? result : null };
}

export function EstimateButton({ onClick, pending, disabled }: { onClick: () => void; pending: boolean; disabled?: boolean }) {
  return (
    <Button type="button" variant="outline" onClick={onClick} loading={pending} disabled={disabled}>
      <Calculator /> 예상 비용 확인
    </Button>
  );
}

export function EstimateResult({ result, note }: { result: ReturnType<typeof useEstimate>["result"]; note?: string }) {
  if (!result) return null;
  if (result.error) return <ErrorNotice title="예상 비용을 가져오지 못했어요" error={result.error} />;
  return (
    <p className="rounded-lg border bg-muted/50 px-3 py-2 text-sm" data-testid="visual-estimate" role="status">
      <span className="tabular font-medium">예상 비용 {formatUsd(result.usd)}</span>
      <span className="text-muted-foreground">
        {" "}
        · {result.modelLabel} · Higgsfield 계산 (실패·정책 거부는 과금되지 않음){note ? ` · ${note}` : ""}
      </span>
    </p>
  );
}

/**
 * 작은 보기·방식 전환 (세그먼트 — 회색 트랙 안 28px 칸, 고른 칸만 흰 면). 의미는 하나 고르기(radiogroup).
 * 키보드: Tab 으로 들어와 ←/→ 로 바꾼다.
 */
export function SegmentedChoice<T extends string>({
  label,
  value,
  options,
  onChange,
  testId,
}: {
  label: string;
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (v: T) => void;
  testId?: string;
}) {
  const refs = React.useRef<Array<HTMLButtonElement | null>>([]);
  const move = (dir: 1 | -1) => {
    const i = options.findIndex((o) => o.value === value);
    const next = options[(i + dir + options.length) % options.length]!;
    onChange(next.value);
    refs.current[options.indexOf(next)]?.focus();
  };
  return (
    <div className="grid content-start gap-1.5">
      <span className="text-sm font-medium leading-none" id={testId ? `${testId}-label` : undefined}>
        {label}
      </span>
      <div
        role="radiogroup"
        aria-label={label}
        className="inline-flex w-fit max-w-full flex-wrap items-center gap-1 rounded-lg bg-muted p-1 text-muted-foreground"
        data-testid={testId}
        onKeyDown={(e) => {
          if (e.key === "ArrowRight" || e.key === "ArrowDown") {
            e.preventDefault();
            move(1);
          } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
            e.preventDefault();
            move(-1);
          }
        }}
      >
        {options.map((o, i) => {
          const checked = o.value === value;
          return (
            <button
              key={o.value}
              ref={(el) => {
                refs.current[i] = el;
              }}
              type="button"
              role="radio"
              aria-checked={checked}
              tabIndex={checked ? 0 : -1}
              onClick={() => onChange(o.value)}
              className={cn(
                // 휴대폰 폭에서는 터치 44px, 넓은 화면에서는 탭 목록과 같은 28px
                "inline-flex h-11 items-center justify-center whitespace-nowrap rounded-md px-3 text-sm font-medium transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:h-7",
                checked && "bg-card text-foreground shadow-[var(--shadow-card)]",
              )}
            >
              {o.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/**
 * 채널 선택 상태 — 목록은 채널 표(설정 › 채널)에서 오고, 처음에는 이 인터뷰 출연자의 채널(출연 확정 때 고른 채널)을 고른다.
 * 담당자가 '채널 없음'을 고르면 그대로 둔다. style 은 레시피가 있는 채널만(소품·채널 사진).
 */
export function useChannelChoice(data: Pick<VisualSourcesResponse, "channels" | "defaultChannel"> | undefined) {
  const [pick, setPick] = React.useState<string | null>(null);
  const channels = data?.channels ?? [];
  const slug = pick ?? data?.defaultChannel ?? "";
  const selected = channels.find((c) => c.slug === slug) ?? null;
  return { channels, selected, style: styleForChannel(selected), setChannel: setPick };
}

/** 채널 고르기 — 고른 채널의 소품·분위기가 프롬프트 꼬리로, 채널 이름이 표지 글자로 들어간다 */
export function ChannelSelect({
  id,
  channels,
  value,
  onChange,
  hint,
}: {
  id: string;
  channels: VisualChannelOption[];
  value: string;
  onChange: (v: string) => void;
  hint?: React.ReactNode;
}) {
  return (
    <OptionSelect
      id={id}
      label="채널"
      value={value || NO_CHANNEL}
      options={[{ value: NO_CHANNEL, label: "채널 없음" }, ...channels.map((c) => ({ value: c.slug, label: c.moodLabel ? `${c.name} · ${c.moodLabel}` : c.name }))]}
      onChange={(v) => onChange(v === NO_CHANNEL ? "" : v)}
      hint={hint ?? "채널 분위기의 소품이 프롬프트에 들어가요"}
    />
  );
}

const NO_CHANNEL = "__none";
