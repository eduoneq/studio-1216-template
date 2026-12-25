import type { Metadata } from "next";
import { Suspense } from "react";
import { ProjectWorkspace, WorkspaceSkeleton } from "@/components/project/workspace";

export const metadata: Metadata = { title: "프로젝트" };

/** 프로젝트 작업공간 — 탭·딥링크는 URL 검색 파라미터(useSearchParams)로 관리하므로 Suspense 로 감싼다 */
export default function ProjectPage() {
  return (
    <Suspense fallback={<WorkspaceSkeleton />}>
      <ProjectWorkspace />
    </Suspense>
  );
}
