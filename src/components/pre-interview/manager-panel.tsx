"use client";

import Link from "next/link";
import { ErrorNotice } from "@/components/common/status";
import { SectionTitle } from "@/components/common/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/controls";
import type { PreSheetDTO } from "@/lib/types";
import { LinkCard } from "./link-card";
import { NoteCard } from "./note-card";
import { QuestionsCard } from "./questions-card";
import { usePreSheet } from "./use-pre-sheet";

const TITLE = "사전 인터뷰";
const DESCRIPTION = "질문지를 검수해 출연자에게 링크를 보내면, 출연자가 자기 휴대폰에서 답한 내용이 질문별로 들어와요. 직접 받아 적을 수도 있어요";

/** 연결이 빠진 것만 한 줄로 — 키 이름은 설정 화면에서만 보인다 */
function connectionLine(sheet: PreSheetDTO): string | null {
  if (!sheet.ai.ready && !sheet.speechReady) return "AI 꼬리 질문·노트 정리와 출연자 '말로 답하기'는 연결 후 쓸 수 있어요";
  if (!sheet.ai.ready) return "AI 꼬리 질문·노트 정리는 연결 후 쓸 수 있어요";
  if (!sheet.speechReady) return "출연자 '말로 답하기'는 받아쓰기 서버 연결 후 보여요. 그 전에는 글로만 답해요";
  return null;
}

/** 녹음 탭 '인터뷰' 영역의 사전 인터뷰 — 링크 보내기, 질문별 답변, 노트 */
export function PreInterviewPanel({ projectId }: { projectId: string }) {
  const query = usePreSheet(projectId);
  if (query.error) {
    return (
      <div className="grid gap-4">
        <SectionTitle title={TITLE} />
        <ErrorNotice
          title="사전 인터뷰를 불러오지 못했어요"
          error={{ code: "PRE_INTERVIEW_LOAD_FAILED", message: (query.error as Error).message }}
          action={
            <Button size="xs" variant="outline" onClick={() => void query.refetch()}>
              다시 시도
            </Button>
          }
        />
      </div>
    );
  }
  if (query.isLoading || !query.data) {
    return (
      <div className="grid gap-4" aria-busy="true" aria-label="사전 인터뷰를 불러오는 중">
        <SectionTitle title={TITLE} description={DESCRIPTION} />
        <Skeleton className="h-64 rounded-xl" />
        <div className="grid gap-6 lg:grid-cols-2 lg:gap-8">
          <Skeleton className="h-72 rounded-xl" />
          <Skeleton className="h-40 rounded-xl" />
        </div>
      </div>
    );
  }
  const sheet = query.data;
  const connection = connectionLine(sheet);
  // 채운 버튼(보라)은 녹음 탭 위쪽에 이미 있어 여기서는 연한 보라(secondary) 하나만 — 링크 전에는 링크 만들기, 그 뒤에는 노트 정리
  const notePrimary = Boolean(sheet.invite) || sheet.progress.answered > 0;
  return (
    <div className="grid gap-4" data-testid="pre-admin">
      <SectionTitle title={TITLE} description={DESCRIPTION} />
      {connection ? (
        <p className="text-sm leading-6 text-muted-foreground" data-testid="pre-connection">
          <Badge variant="warning" dot className="mr-2 align-[1px]">
            연결 필요
          </Badge>
          {connection}
          <Link href="/settings" className="ml-2 whitespace-nowrap font-medium text-primary underline-offset-4 hover:underline">
            설정 보기
          </Link>
        </p>
      ) : null}
      <LinkCard key={sheet.session?.channel?.slug ?? "none"} projectId={projectId} sheet={sheet} primary={!notePrimary} />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:gap-8">
        <QuestionsCard projectId={projectId} sheet={sheet} />
        <NoteCard projectId={projectId} sheet={sheet} primary={notePrimary} />
      </div>
    </div>
  );
}
