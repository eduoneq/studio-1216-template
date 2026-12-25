import { cn } from "@/lib/utils";
import { CapsuleBars } from "./capsule-bars";

/**
 * 처리 중 표시 — 로고의 캡슐 막대가 레벨 미터처럼 움직인다(실제로 처리하는 동안만).
 * 움직임 줄이기 설정이면 전역 규칙에 따라 막대가 멈춘다.
 */
export function ProcessingVisual({ className, label }: { className?: string; label?: string }) {
  return (
    <div className={cn("grid place-items-center rounded-xl bg-muted text-primary", className)} role="img" aria-label={label ?? "처리 중"}>
      <CapsuleBars live size="xl" />
    </div>
  );
}
