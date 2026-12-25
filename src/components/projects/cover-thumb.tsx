import Image from "next/image";
import { cn } from "@/lib/utils";
import type { ProjectDTO } from "@/lib/types";

/**
 * 목록의 작은 커버 — 담당자가 직접 고른 커버(브랜드 사진·생성 커버)만 보인다.
 * 고르지 않은 인터뷰는 칸 자체를 그리지 않는다(장식 그림은 빈 화면·첫 화면에만 — PRODUCT.md 원칙 1, 제목에 폭을 준다).
 * 커버(16:9)와 같은 비율로 보여 피사체가 잘리지 않는다.
 */
export function CoverThumb({ project, className }: { project: Pick<ProjectDTO, "coverUrl" | "coverPreset" | "coverVisualId">; className?: string }) {
  const chosen = Boolean(project.coverPreset || project.coverVisualId);
  if (!chosen) return null;
  return (
    <span className={cn("relative shrink-0 overflow-hidden rounded-md border bg-muted", className)} data-cover="chosen">
      <Image src={project.coverUrl} alt="" fill sizes="96px" className="object-cover" unoptimized={project.coverUrl.startsWith("/api/")} />
    </span>
  );
}
