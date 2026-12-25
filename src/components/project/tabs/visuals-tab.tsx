"use client";

import { VisualsSection } from "@/components/visuals/visuals-panel";
import type { ProjectDTO } from "@/lib/types";

/** Higgsfield 비주얼 (커버·핵심 발언 카드·모션). 작업공간에서는 내보내기 탭 아래 섹션으로 보인다 — 따로 쓸 때는 펼친 상태 */
export function VisualsTab({ project }: { project: ProjectDTO }) {
  return <VisualsSection project={project} defaultOpen />;
}
