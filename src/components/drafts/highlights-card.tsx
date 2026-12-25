import * as React from "react";
import { cn } from "@/lib/utils";
import { LogoQuotes } from "@/components/common/logo-quotes";

/**
 * 핵심 발언의 여는 따옴표 — 로고 심볼의 따옴표 벡터를 그대로, 로고 보라(#6A38FD)로.
 * 장식이므로 화면 읽기 프로그램에는 읽히지 않는다(인용 자체는 blockquote 가 알린다).
 */
export function QuoteMark({ className }: { className?: string }) {
  return <LogoQuotes className={cn("mt-1 w-6 text-[#6A38FD] dark:text-primary", className)} />;
}

/**
 * 정리 화면의 '순간' — 접힌 핵심 발언 섹션에서 첫 발언을 크게 보여 준다.
 * 아래 칩(화자·시각)은 근거 칩과 같은 이동 기능을 쓴다. 그라데이션·글로우 없이 글자와 따옴표만.
 */
export function QuoteMoment({ quote, footer, className }: { quote: string; footer?: React.ReactNode; className?: string }) {
  return (
    <figure className={cn("grid grid-cols-[2rem_minmax(0,1fr)] gap-x-2", className)}>
      <QuoteMark className="-mt-1" />
      <blockquote className="max-w-[60ch] text-lg font-medium leading-relaxed text-foreground [word-break:keep-all]">{quote}</blockquote>
      {footer ? <figcaption className="col-start-2 mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-sm text-muted-foreground">{footer}</figcaption> : null}
    </figure>
  );
}
