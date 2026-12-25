"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import type { ChannelDTO } from "@/lib/types";

/**
 * 채널 고르기 — 라디오 묶음(키보드: 화살표로 옮기고 Space 로 고름). 채널 이름은 글자로만(로고 없음).
 */
export function ChannelPicker({
  channels,
  value,
  onChange,
  name,
  label = "채널",
  describedBy,
}: {
  channels: ChannelDTO[];
  value: string | null;
  onChange: (id: string) => void;
  name: string;
  label?: string;
  describedBy?: string;
}) {
  return (
    <fieldset className="grid gap-2" aria-describedby={describedBy}>
      <legend className="mb-1.5 text-sm font-medium">{label}</legend>
      <div className="grid gap-2 sm:grid-cols-2" data-testid="channel-picker">
        {channels.map((c) => {
          const checked = value === c.id;
          return (
            <label
              key={c.id}
              className={cn(
                "flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 transition-colors hover:bg-muted/60 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring",
                checked && "border-primary bg-accent",
              )}
            >
              <input type="radio" name={name} value={c.id} checked={checked} onChange={() => onChange(c.id)} className="size-4 accent-[var(--primary)]" data-testid={`channel-option-${c.slug}`} />
              <span className="grid min-w-0">
                <span className="font-medium">{c.name}</span>
                <span className="truncate text-xs text-muted-foreground">{c.email || "문의 메일 없음"}</span>
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
