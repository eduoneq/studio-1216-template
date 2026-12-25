import * as React from "react";
import Image from "next/image";
import { cn } from "@/lib/utils";
import { CapsuleBars } from "./capsule-bars";

/**
 * 빈 상태 — 무엇이 비어 있는지 한 줄, 다음에 할 일 버튼 하나.
 * 그림이 있으면 브랜드 사물 사진(Higgsfield), 없으면 로고의 캡슐 막대를 조용히 둔다.
 */
export function EmptyState({
  title,
  description,
  image,
  action,
  className,
  compact,
}: {
  title: string;
  description?: React.ReactNode;
  image?: string;
  action?: React.ReactNode;
  className?: string;
  compact?: boolean;
}) {
  return (
    <div className={cn("flex flex-col items-center justify-center rounded-xl border bg-card text-center", compact ? "gap-3 px-6 py-8" : "gap-4 px-6 py-12", className)}>
      {image ? (
        <div className={cn("relative overflow-hidden rounded-xl bg-muted", compact ? "h-20 w-32" : "h-28 w-44")}>
          <Image src={image} alt="" fill sizes="176px" className="object-cover" />
        </div>
      ) : (
        <span className="text-subtle-foreground/70">
          <CapsuleBars size={compact ? "md" : "lg"} />
        </span>
      )}
      <div className="grid gap-1">
        <p className="text-base font-semibold">{title}</p>
        {description ? <div className="mx-auto max-w-md text-sm text-muted-foreground">{description}</div> : null}
      </div>
      {action ? <div className="flex flex-wrap justify-center gap-2">{action}</div> : null}
    </div>
  );
}
