"use client";

import * as React from "react";
import { ChevronRight, MessagesSquare } from "lucide-react";
import { Dialog, SideSheetContent } from "@/components/ui/dialog";
import { AiNotice } from "@/components/drafts/ai-notice";
import { DraftsPanel } from "@/components/drafts/drafts-panel";
import { QaPanel } from "@/components/qa/qa-panel";
import { ScriptPanel } from "@/components/script/script-panel";
import { useQaEntries } from "@/components/qa/use-qa";
import { useMediaQuery } from "@/lib/client/hooks";
import { useMediaList } from "@/lib/client/queries";
import { useWorkspaceNav } from "@/lib/client/workspace-nav";
import type { ProjectDTO } from "@/lib/types";

/**
 * 정리 탭 (S12-F04 요약·핵심 발언·다음 질문 + S12-F05 질문하기).
 * - 데스크톱(lg 이상): 2단 [정리 | 질문하기 360~400px, 따라 내려오는 패널]
 * - 모바일: 정리 아래 '질문하기' 줄 → 오른쪽 옆 시트
 * askOpen: 예전 주소 ?tab=qa 로 들어오면 질문하기를 연 상태로 시작한다(데스크톱은 입력칸에 커서, 모바일은 시트가 열림).
 */
export function DraftsTab({ project, askOpen = false }: { project: ProjectDTO; askOpen?: boolean }) {
  const isDesktop = useMediaQuery("(min-width: 1024px)");
  const nav = useWorkspaceNav();
  const [sheetOpen, setSheetOpen] = React.useState(askOpen);
  const [prevAskOpen, setPrevAskOpen] = React.useState(askOpen);
  if (askOpen !== prevAskOpen) {
    setPrevAskOpen(askOpen);
    if (askOpen) setSheetOpen(true);
  }

  return (
    <div className="grid grid-cols-1 gap-4">
      <AiNotice projectId={project.id} />
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(360px,400px)]">
        {/* 정리 아래 ④ 원고·전달 (원고는 정리 결과를 자료로 쓴다) */}
        <div className="grid min-w-0 grid-cols-1 gap-8">
          <DraftsPanel project={project} />
          {isDesktop ? null : <AskLauncher projectId={project.id} onOpen={() => setSheetOpen(true)} />}
          <ScriptPanel project={project} />
        </div>
        {isDesktop ? (
          <aside aria-label="질문하기" data-testid="qa-aside" className="sticky top-6 flex max-h-[calc(100dvh-3rem)] min-h-0 flex-col rounded-xl border bg-card">
            <QaPanel project={project} layout="aside" autoFocus={askOpen} />
          </aside>
        ) : (
          <>
            <Dialog
              open={sheetOpen}
              onOpenChange={(o) => {
                setSheetOpen(o);
                // 예전 ?tab=qa 로 열었던 시트를 닫으면 주소도 정리 탭으로
                if (!o && nav.tab === "qa") nav.goTo({ tab: "drafts" }, { replace: true });
              }}
            >
              <SideSheetContent title="질문하기" description="전사문에 물으면 근거 문장과 함께 답해요" data-testid="qa-sheet">
                <QaPanel project={project} layout="sheet" />
              </SideSheetContent>
            </Dialog>
          </>
        )}
      </div>
    </div>
  );
}

/** 모바일: 정리 아래에 접혀 있는 '질문하기' — 누르면 옆 시트 (받아쓰기가 끝난 녹음도, 남은 답도 없으면 숨김) */
function AskLauncher({ projectId, onOpen }: { projectId: string; onOpen: () => void }) {
  const entriesQ = useQaEntries(projectId);
  const mediaQ = useMediaList(projectId);
  const count = entriesQ.data?.length ?? 0;
  // 실패한 질문은 시트를 열기 전에도 보이게 (데스크톱은 패널이 늘 옆에 있어 바로 보인다)
  const failed = (entriesQ.data ?? []).filter((e) => e.status === "failed").length;
  const ready = (mediaQ.data ?? []).some((m) => m.transcription.transcript);
  if (!ready && !count) return null;
  return (
    <button
      type="button"
      onClick={onOpen}
      data-testid="qa-open"
      aria-haspopup="dialog"
      className="press flex min-h-14 w-full items-center gap-3 rounded-xl border bg-card px-4 py-3 text-left transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      <MessagesSquare className="size-4 shrink-0 text-primary" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block text-base font-semibold">질문하기</span>
        <span className="block text-sm text-muted-foreground">
          전사문에 물으면 근거 문장과 함께 답해요{count ? <span className="tabular"> · 답 {count}개</span> : null}
          {failed ? (
            <span className="tabular text-destructive" data-testid="qa-open-failed">
              {" "}
              · 실패 {failed}개
            </span>
          ) : null}
        </span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
    </button>
  );
}
