import { cn } from "@/lib/utils";

/**
 * STUDIO 1216 로고 — 원본 PNG 에서 윤곽을 따낸 벡터(public/brand/logo).
 * 심볼(따옴표 + 캡슐 막대)은 로고 보라 #6A38FD, 글자는 #101929. 어두운 화면은 흰 글자 판을 쓴다.
 */
export const LOGO_WORDMARK_SRC = "/brand/logo/studio1216-wordmark.svg";
export const LOGO_WORDMARK_DARK_SRC = "/brand/logo/studio1216-wordmark-on-dark.svg";
export const LOGO_SYMBOL_SRC = "/brand/logo/studio1216-symbol.svg";

/** 워드마크 (심볼 + STUDIO 1216). 높이만 정하면 비율대로 그려진다 */
export function Logo({ className, height = 20 }: { className?: string; height?: number }) {
  const width = Math.round((898 / 110) * height);
  return (
    <span className={cn("inline-flex shrink-0 items-center", className)} role="img" aria-label="STUDIO 1216">
      {/* eslint-disable-next-line @next/next/no-img-element -- 고정 벡터 로고 */}
      <img src={LOGO_WORDMARK_SRC} alt="" width={width} height={height} className="block dark:hidden" style={{ height, width: "auto" }} />
      {/* eslint-disable-next-line @next/next/no-img-element -- 고정 벡터 로고 */}
      <img src={LOGO_WORDMARK_DARK_SRC} alt="" width={width} height={height} className="hidden dark:block" style={{ height, width: "auto" }} />
    </span>
  );
}

/** 심볼만 (좁은 자리·파비콘 옆) */
export function LogoSymbol({ className, height = 20 }: { className?: string; height?: number }) {
  const width = Math.round((223 / 114) * height);
  return (
    // eslint-disable-next-line @next/next/no-img-element -- 고정 벡터 로고
    <img src={LOGO_SYMBOL_SRC} alt="" aria-hidden width={width} height={height} className={cn("shrink-0", className)} style={{ height, width: "auto" }} />
  );
}
