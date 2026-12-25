"use client";

/**
 * S12-F06 내려받기·내보낸 파일 — 인터뷰 작업공간 '내보내기' 탭.
 *  - 바로 내려받기: 자주 쓰는 3가지(전사문 TXT · 정리 보고서 DOCX · 자막 SRT)는 한 번 누르면 만들고 내려받는다
 *  - 다른 형식(접힘): 내용(전사문·정리·질문하기 기록·정리 보고서) × 형식(TXT·SRT·VTT·DOCX·Markdown·JSON) × 옵션
 *  - 내보낸 파일: 만든 파일 목록 — 다시 열기(앱 안 미리보기)·내려받기·삭제
 * 검수 기준: TXT 또는 결과 문서를 내려받고, 같은 인터뷰에서 다시 열 수 있다.
 */
import type { ReactNode } from "react";
import { RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/controls";
import { ErrorNotice } from "@/components/common/status";
import { ApiError, errorMessage } from "@/lib/client/api";
import type { ProjectDTO } from "@/lib/types";
import { ArchiveList } from "./archive-list";
import { ExportPresets } from "./export-presets";
import { useExports } from "./use-exports";

/** children: '바로 내려받기'와 '내보낸 파일' 사이에 끼우는 섹션 (무음 빼기) */
export function ArchivePanel({ project, children }: { project: ProjectDTO; children?: ReactNode }) {
  const { data, isLoading, error, refetch, isRefetching } = useExports(project.id);

  if (isLoading) {
    return (
      <div className="grid gap-8" aria-busy="true" aria-label="내보내기를 불러오는 중">
        <div className="grid gap-4">
          <Skeleton className="h-5 w-40" />
          <div className="grid gap-2 sm:grid-cols-3">
            <Skeleton className="h-14 rounded-lg" />
            <Skeleton className="h-14 rounded-lg" />
            <Skeleton className="h-14 rounded-lg" />
          </div>
        </div>
        <div className="grid gap-3 border-t pt-6">
          <Skeleton className="h-5 w-28" />
          <Skeleton className="h-32 rounded-xl" />
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <ErrorNotice
        title="내보내기 목록을 불러오지 못했어요"
        error={error instanceof ApiError ? { code: error.code, message: error.message, detail: error.detail } : { code: "ARCHIVE_LOAD_FAILED", message: errorMessage(error) }}
        action={
          <Button size="xs" variant="outline" onClick={() => void refetch()} loading={isRefetching}>
            <RotateCcw /> 다시 시도
          </Button>
        }
      />
    );
  }

  return (
    <div className="grid grid-cols-1 gap-8" data-testid="archive-panel">
      {/* 다른 인터뷰로 이동하면 선택 상태를 새로 시작한다 */}
      <ExportPresets key={project.id} project={project} available={data.available} />
      {children}
      <ArchiveList key={`list-${project.id}`} project={project} exports={data.exports} available={data.available} />
    </div>
  );
}
