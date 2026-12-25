"use client";

import * as React from "react";
import {
  Checkbox as CheckboxPrimitive,
  Progress as ProgressPrimitive,
  Select as SelectPrimitive,
  Separator as SeparatorPrimitive,
  Switch as SwitchPrimitive,
  Tabs as TabsPrimitive,
} from "radix-ui";
import { Check, ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

// ── Tabs ──
export const Tabs = TabsPrimitive.Root;

/**
 * 탭 목록.
 * - `underline`: 작업공간의 큰 탭. 선택 표시(보라 2px 선)가 탭 사이를 미끄러지듯 옮겨 간다.
 * - `segmented`: 작은 보기 전환(문서 미리보기 등).
 */
export function TabsList({ className, variant = "segmented", children, ...props }: React.ComponentProps<typeof TabsPrimitive.List> & { variant?: "underline" | "segmented" }) {
  const ref = React.useRef<HTMLDivElement>(null);
  const [bar, setBar] = React.useState<{ x: number; w: number } | null>(null);
  React.useLayoutEffect(() => {
    if (variant !== "underline") return;
    const list = ref.current;
    if (!list) return;
    const update = () => {
      const active = list.querySelector<HTMLElement>('[role="tab"][data-state="active"]');
      setBar(active ? { x: active.offsetLeft, w: active.offsetWidth } : null);
    };
    update();
    const mo = new MutationObserver(update);
    mo.observe(list, { attributes: true, subtree: true, attributeFilter: ["data-state"] });
    const ro = new ResizeObserver(update);
    ro.observe(list);
    return () => {
      mo.disconnect();
      ro.disconnect();
    };
  }, [variant]);

  if (variant === "underline") {
    return (
      <TabsPrimitive.List ref={ref} className={cn("relative flex items-stretch gap-1 border-b text-muted-foreground", className)} {...props}>
        {children}
        {bar ? (
          <span
            aria-hidden
            className="pointer-events-none absolute -bottom-px left-0 h-0.5 w-px origin-left bg-primary transition-transform duration-300"
            style={{ transform: `translateX(${bar.x}px) scaleX(${bar.w})` }}
          />
        ) : null}
      </TabsPrimitive.List>
    );
  }
  return (
    <TabsPrimitive.List ref={ref} className={cn("inline-flex items-center gap-1 rounded-lg bg-muted p-1 text-muted-foreground", className)} {...props}>
      {children}
    </TabsPrimitive.List>
  );
}

export function TabsTrigger({ className, variant = "segmented", ...props }: React.ComponentProps<typeof TabsPrimitive.Trigger> & { variant?: "underline" | "segmented" }) {
  return (
    <TabsPrimitive.Trigger
      className={cn(
        "inline-flex items-center justify-center gap-1.5 whitespace-nowrap font-medium transition-colors hover:text-foreground disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:stroke-[1.75]",
        variant === "underline"
          ? "h-11 px-3 text-base data-[state=active]:text-foreground"
          : "h-7 rounded-md px-3 text-sm data-[state=active]:bg-card data-[state=active]:text-foreground data-[state=active]:shadow-[var(--shadow-card)]",
        className,
      )}
      {...props}
    />
  );
}

export function TabsContent({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Content>) {
  return <TabsPrimitive.Content className={cn("outline-none", className)} {...props} />;
}

// ── Select ──
export function Select({
  value,
  onValueChange,
  options,
  placeholder,
  className,
  disabled,
  id,
  "aria-label": ariaLabel,
}: {
  value: string | undefined;
  onValueChange: (v: string) => void;
  options: Array<{ value: string; label: React.ReactNode; description?: React.ReactNode; disabled?: boolean }>;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
  id?: string;
  "aria-label"?: string;
}) {
  return (
    <SelectPrimitive.Root value={value} onValueChange={onValueChange} disabled={disabled}>
      <SelectPrimitive.Trigger
        id={id}
        aria-label={ariaLabel}
        className={cn(
          "flex h-9 w-full items-center justify-between gap-2 rounded-lg border border-input bg-card px-3 text-base transition-colors hover:border-subtle-foreground/50 focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/15 disabled:opacity-50 data-[placeholder]:text-subtle-foreground",
          className,
        )}
      >
        <SelectPrimitive.Value placeholder={placeholder} />
        <SelectPrimitive.Icon>
          <ChevronDown className="size-4 text-muted-foreground" />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content position="popper" sideOffset={6} className="anim-menu z-50 max-h-80 min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-xl border bg-popover shadow-[var(--shadow-pop)]">
          <SelectPrimitive.Viewport className="p-1">
            {options.map((o) => (
              <SelectPrimitive.Item
                key={o.value}
                value={o.value}
                disabled={o.disabled}
                className="relative flex min-h-9 cursor-default select-none flex-col justify-center gap-0.5 rounded-lg py-1.5 pl-8 pr-2.5 text-base outline-none transition-colors data-[disabled]:opacity-50 data-[highlighted]:bg-muted"
              >
                <SelectPrimitive.ItemIndicator className="absolute left-2.5 top-2.5">
                  <Check className="size-4 text-primary" />
                </SelectPrimitive.ItemIndicator>
                <SelectPrimitive.ItemText>{o.label}</SelectPrimitive.ItemText>
                {o.description ? <span className="text-xs text-muted-foreground">{o.description}</span> : null}
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}

// ── Switch ──
export function Switch({ className, ...props }: React.ComponentProps<typeof SwitchPrimitive.Root>) {
  return (
    <SwitchPrimitive.Root
      className={cn(
        "peer inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border border-transparent bg-input transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:bg-primary",
        className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb className="pointer-events-none block size-4 translate-x-0.5 rounded-full bg-white shadow-[0_1px_2px_rgb(15_23_42/0.2)] transition-transform duration-200 data-[state=checked]:translate-x-4" />
    </SwitchPrimitive.Root>
  );
}

// ── Checkbox ──
export function Checkbox({ className, ...props }: React.ComponentProps<typeof CheckboxPrimitive.Root>) {
  return (
    <CheckboxPrimitive.Root
      className={cn(
        "peer size-4 shrink-0 rounded-sm border border-input bg-card transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50 data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=checked]:text-primary-foreground",
        className,
      )}
      {...props}
    >
      <CheckboxPrimitive.Indicator className="flex items-center justify-center">
        <Check className="size-3" strokeWidth={3} />
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
}

// ── Progress ──
/** 진행 막대 — 너비 대신 transform(scaleX)으로 차오른다. 진행률을 모르면 짧은 조각이 오간다 */
export function Progress({ value, className, indicatorClassName, indeterminate }: { value: number; className?: string; indicatorClassName?: string; indeterminate?: boolean }) {
  const v = Math.max(0, Math.min(100, value));
  return (
    <ProgressPrimitive.Root value={indeterminate ? null : v} className={cn("relative h-1.5 w-full overflow-hidden rounded-full bg-muted", className)}>
      <ProgressPrimitive.Indicator
        className={cn(
          "h-full w-full origin-left rounded-full bg-primary",
          indeterminate ? "progress-indeterminate w-2/5" : "transition-transform duration-500",
          indicatorClassName,
        )}
        style={indeterminate ? undefined : { transform: `scaleX(${v / 100})` }}
      />
    </ProgressPrimitive.Root>
  );
}

// ── Separator ──
export function Separator({ className, orientation = "horizontal", ...props }: React.ComponentProps<typeof SeparatorPrimitive.Root>) {
  return (
    <SeparatorPrimitive.Root
      orientation={orientation}
      className={cn("shrink-0 bg-border", orientation === "horizontal" ? "h-px w-full" : "h-full w-px", className)}
      {...props}
    />
  );
}

// ── Skeleton ──
export function Skeleton({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("shimmer rounded-lg", className)} aria-hidden {...props} />;
}

// ── Kbd ──
export function Kbd({ className, ...props }: React.HTMLAttributes<HTMLElement>) {
  return <kbd className={cn("inline-flex h-5 min-w-5 items-center justify-center rounded-sm border bg-card px-1 font-sans text-xs font-medium text-muted-foreground shadow-[inset_0_-1px_0_var(--border)]", className)} {...props} />;
}
