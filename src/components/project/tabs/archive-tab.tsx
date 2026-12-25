"use client";

import { ArchivePanel } from "@/components/archive/archive-panel";
import { ReviewSection } from "@/components/review/review-section";
import { SilenceSection } from "@/components/silence/silence-section";
import { VisualsSection } from "@/components/visuals/visuals-panel";
import type { ProjectDTO } from "@/lib/types";

/**
 * 내보내기 탭 (S12-F06) + 아래 '비주얼'(Higgsfield, 부가) 접힘 섹션.
 * visualsOpen: 예전 주소 ?tab=visuals 로 들어오면 비주얼을 펼친 상태로 시작한다.
 */
export function ArchiveTab({ project, visualsOpen = false }: { project: ProjectDTO; visualsOpen?: boolean }) {
  return (
    <div className="grid grid-cols-1 gap-8">
      <ReviewSection key={`review-${project.id}`} project={project} />
      <ArchivePanel project={project}>
        <SilenceSection key={`silence-${project.id}`} project={project} />
      </ArchivePanel>
      <VisualsSection project={project} defaultOpen={visualsOpen} />
    </div>
  );
}
