import type * as React from "react";
import Link from "next/link";
import { CoverThumb } from "./cover-thumb";
import { Badge } from "@/components/ui/badge";
import { CapsuleBars } from "@/components/common/capsule-bars";
import { projectStage } from "@/lib/client/project-stage";
import { formatDate, formatDuration, formatRelative } from "@/lib/format";
import type { ProjectDTO } from "@/lib/types";
import { cn } from "@/lib/utils";

/** 인터뷰가 어디까지 왔는지 한 마디 — 작업공간 머리의 상태 칩과 같은 말과 색 */
export function StageBadge({ project, className }: { project: Pick<ProjectDTO, "stats">; className?: string }) {
  const stage = projectStage(project.stats);
  return (
    <Badge variant={stage.tone} className={className} data-testid="stage-badge">
      {stage.live ? <CapsuleBars live size="xs" /> : <span aria-hidden className="size-1.5 rounded-full bg-current" />}
      {stage.label}
    </Badge>
  );
}

/** 녹음 수 · 길이 (실패가 있으면 실패 수) */
export function recordingSummary(project: Pick<ProjectDTO, "stats">): { text: string; failed: number } {
  const s = project.stats;
  if (s.mediaCount === 0) return { text: "녹음 없음", failed: 0 };
  const parts = [`녹음 ${s.mediaCount}개`];
  if (s.totalDurationMs > 0) parts.push(formatDuration(s.totalDurationMs));
  return { text: parts.join(" · "), failed: s.failedMediaCount };
}

/** 인터뷰이 · 인터뷰 날짜 */
export function intervieweeLine(project: Pick<ProjectDTO, "interviewee" | "interviewDate">): string {
  return [project.interviewee || null, project.interviewDate ? formatDate(project.interviewDate) : null].filter(Boolean).join(" · ");
}

/**
 * 인터뷰 목록의 한 줄 — 작은 커버 썸네일 · 제목 · 인터뷰이·날짜 · 상태 칩 · 녹음 수·길이 · 마지막 수정.
 * 내용이 주인공이라 커버는 알아보기용 작은 썸네일로만 둔다.
 */
export function ProjectCard({ project, className, style }: { project: ProjectDTO; className?: string; style?: React.CSSProperties }) {
  const rec = recordingSummary(project);
  const who = intervieweeLine(project);
  return (
    <Link
      href={`/projects/${project.id}`}
      data-testid="project-card"
      style={style}
      className={cn(
        "group flex min-h-20 items-center gap-3 px-3 py-3 transition-colors hover:bg-muted/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:gap-4 sm:px-4",
        className,
      )}
    >
      <CoverThumb project={project} className="aspect-video w-20 sm:w-24" />
      <div className="grid min-w-0 flex-1 gap-0.5">
        <h3 className="line-clamp-2 text-base font-semibold sm:line-clamp-1">{project.title}</h3>
        <p className="truncate text-sm text-muted-foreground">{who || "인터뷰이 미정"}</p>
        <p className="tabular text-xs text-muted-foreground sm:hidden">
          {rec.text}
          {rec.failed > 0 ? <span className="text-destructive"> · 실패 {rec.failed}</span> : null}
        </p>
      </div>
      <span className="hidden w-36 shrink-0 text-right text-sm tabular text-muted-foreground sm:block">
        {rec.text}
        {rec.failed > 0 ? <span className="text-destructive"> · 실패 {rec.failed}</span> : null}
      </span>
      <div className="flex shrink-0 justify-end sm:w-28">
        <StageBadge project={project} />
      </div>
      <span className="hidden w-20 shrink-0 text-right text-xs text-subtle-foreground lg:block">{formatRelative(project.updatedAt)}</span>
    </Link>
  );
}
