"use client";

import { QaPanel } from "@/components/qa/qa-panel";
import type { ProjectDTO } from "@/lib/types";

/**
 * S12-F05 질문하기만 따로 쓰는 자리 (작업공간에서는 정리 탭 오른쪽 패널로 들어가고, 예전 ?tab=qa 는 정리 탭이 받는다).
 */
export function QaTab({ project }: { project: ProjectDTO }) {
  return (
    <div className="flex min-h-0 flex-col rounded-xl border bg-card">
      <QaPanel project={project} layout="aside" />
    </div>
  );
}
