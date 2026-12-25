import * as React from "react";
import { cn } from "@/lib/utils";

/** 로고 심볼의 음성 막대 높이 비율 (작게 · 중간 · 크게 · 중간 · 작게) */
export const LOGO_BAR_RATIOS = [0.42, 0.7, 1, 0.7, 0.42] as const;

const SIZES = {
  xs: { w: 2, h: 10 },
  sm: { w: 2.5, h: 14 },
  md: { w: 3, h: 18 },
  lg: { w: 4, h: 28 },
  xl: { w: 6, h: 44 },
} as const;

/**
 * 캡슐 막대 — 스튜디오1216 로고의 음성 막대.
 * - `live`: 지금 실제로 처리 중(받아쓰는 중·정리하는 중)일 때만 레벨 미터처럼 움직인다.
 * - `levels`: 0~1 값 5개를 주면 그 높이로 선다(재생 중 음량 표시).
 * - 둘 다 없으면 로고와 같은 비율로 멈춰 있다.
 * 색은 글자색(currentColor)을 따른다.
 */
export function CapsuleBars({
  live = false,
  levels,
  size = "md",
  className,
  label,
}: {
  live?: boolean;
  levels?: readonly number[];
  size?: keyof typeof SIZES;
  className?: string;
  /** 있으면 상태를 읽어 주는 이름(role=img), 없으면 장식 */
  label?: string;
}) {
  const { w, h } = SIZES[size];
  const ratios = levels && levels.length === 5 ? levels : LOGO_BAR_RATIOS;
  return (
    <span
      className={cn("capsule-bars", className)}
      data-live={live ? "true" : undefined}
      style={{ "--bar-w": `${w}px`, "--bar-h": `${h}px` } as React.CSSProperties}
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
    >
      {ratios.map((r, i) => (
        <span key={i} style={{ "--s": Math.max(0.18, Math.min(1, r)), "--i": i } as React.CSSProperties} />
      ))}
    </span>
  );
}
