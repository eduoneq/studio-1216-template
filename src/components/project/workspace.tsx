"use client";

import * as React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowRight, ChevronLeft, Download, FileText, Info, ListChecks, Mic, NotebookPen } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger, Skeleton } from "@/components/ui/controls";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, SideSheetContent } from "@/components/ui/dialog";
import { CapsuleBars } from "@/components/common/capsule-bars";
import { ErrorNotice } from "@/components/common/status";
import { useQueryClient } from "@tanstack/react-query";
import { invalidateProject, useMediaList, useProject } from "@/lib/client/queries";
import { primaryTabOf, useWorkspaceNav, type PrimaryTab, type WorkspaceTab } from "@/lib/client/workspace-nav";
import { projectStage } from "@/lib/client/project-stage";
import { errorMessage } from "@/lib/client/api";
import { formatDate, formatDuration } from "@/lib/format";
import { OverviewTab } from "./tabs/overview-tab";
import { PrepTab } from "./tabs/prep-tab";
import { FilesTab } from "./tabs/files-tab";
import { EditorTab } from "./tabs/editor-tab";
import { DraftsTab } from "./tabs/drafts-tab";
import { ArchiveTab } from "./tabs/archive-tab";
import { requestLeaveEditor } from "@/components/editor/nav-guard";
import { useBrowserAutoTranscribe } from "@/components/stt/browser-auto";
import { useLiveSession } from "@/components/live/live-session";
import { GuestSheetSummary } from "@/components/guest/guest-section";

/** 작업 순서 5탭: 준비 → 녹음 → 전사문 → 정리 → 내보내기 (기본 탭은 녹음) */
const TAB_DEFS: Array<{ id: PrimaryTab; label: string; icon: React.ElementType }> = [
  { id: "prep", label: "준비", icon: NotebookPen },
  { id: "files", label: "녹음", icon: Mic },
  { id: "editor", label: "전사문", icon: FileText },
  { id: "drafts", label: "정리", icon: ListChecks },
  { id: "archive", label: "내보내기", icon: Download },
];

const TONE: Record<ReturnType<typeof projectStage>["tone"], "neutral" | "info" | "success" | "warning" | "danger"> = {
  neutral: "neutral",
  info: "info",
  success: "success",
  warning: "warning",
  danger: "danger",
};

export function WorkspaceSkeleton() {
  return (
    <div className="grid gap-3">
      <Skeleton className="h-10 w-2/3 max-w-md" />
      <Skeleton className="h-11" />
      <Skeleton className="h-96 rounded-xl" />
    </div>
  );
}

/**
 * 어느 탭에 있든 늘 떠 있는 감시 — 녹음 목록의 준비·받아쓰기 상태가 바뀌면
 * (1) 서버 받아쓰기가 없을 때의 자동 브라우저 받아쓰기를 이어 가고 (browser-auto.ts)
 * (2) 머리의 상태 칩(인터뷰 통계)을 다시 읽는다 — 준비가 끝난 뒤 서버가 받아쓰기 작업을 넣는 사이에도 칩이 멈추지 않게.
 */
function useWorkspaceMediaWatch(projectId: string) {
  const qc = useQueryClient();
  const { data: media } = useMediaList(projectId);
  useBrowserAutoTranscribe(projectId, media);
  const signature = media?.map((m) => `${m.id}:${m.status}:${m.transcription.status}`).join("|");
  const seen = React.useRef<string | undefined>(undefined);
  React.useEffect(() => {
    if (signature === undefined) return;
    if (seen.current !== undefined && seen.current !== signature) invalidateProject(qc, projectId);
    seen.current = signature;
  }, [signature, qc, projectId]);
}

export function ProjectWorkspace() {
  const params = useParams<{ projectId: string }>();
  const projectId = params.projectId;
  const { data: project, isLoading, error } = useProject(projectId);
  useWorkspaceMediaWatch(projectId);
  const nav = useWorkspaceNav();
  const [infoOpen, setInfoOpen] = React.useState(false);
  const primary = primaryTabOf(nav.tab);
  const live = useLiveSession();
  const tabRowRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const row = tabRowRef.current;
    if (!row || row.scrollWidth <= row.clientWidth) return;
    const active = row.querySelector<HTMLElement>('[role="tab"][data-state="active"]');
    if (active) row.scrollTo({ left: Math.max(0, active.offsetLeft - 16) });
  }, [primary, isLoading]);
  const liveHere = live.projectId === projectId && (live.phase === "recording" || live.phase === "paused");

  // 전사문 탭을 떠날 때 저장하지 않은 수정이 있으면 확인 대화상자 (S12-F03)
  const switchTab = (tab: WorkspaceTab) => {
    const go = () => nav.goTo({ tab });
    if (nav.tab === "editor" && tab !== "editor") requestLeaveEditor(go);
    else go();
  };

  if (isLoading) return <WorkspaceSkeleton />;
  if (error || !project) {
    return (
      <div className="grid gap-4">
        <Link href="/projects" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ChevronLeft className="size-4" /> 인터뷰 목록
        </Link>
        <ErrorNotice error={{ code: "PROJECT_LOAD_FAILED", message: error ? errorMessage(error) : "인터뷰를 찾을 수 없어요." }} />
      </div>
    );
  }

  const stage = projectStage(project.stats);
  const next = stage.next && primaryTabOf(stage.next.tab) !== primary ? stage.next : null;
  const infoSheetOpen = infoOpen || nav.tab === "overview";
  const meta = [
    project.interviewee || null,
    project.interviewDate ? formatDate(project.interviewDate) : null,
    project.stats.totalDurationMs ? formatDuration(project.stats.totalDurationMs) : null,
  ].filter(Boolean);

  return (
    <div className="grid lg:-mt-2">
      {/* 한 줄 헤더: 뒤로 · 제목 · 상태 칩 · 정보 · 다음 할 일 */}
      <header className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-2 py-1.5" data-testid="workspace-header">
        <Button asChild variant="ghost" size="icon-sm" className="-ml-2 text-muted-foreground">
          <Link href="/projects" aria-label="인터뷰 목록으로">
            <ChevronLeft />
          </Link>
        </Button>
        <div className="flex min-w-[min(100%,13rem)] flex-1 items-center gap-2.5">
          <h1 className="truncate text-xl font-semibold" title={project.title}>
            {project.title}
          </h1>
          {liveHere ? (
            // 바로 녹음 중에는 단계 대신 녹음 상태를 보인다
            <Badge variant={live.phase === "paused" ? "warning" : "default"} className="shrink-0" data-testid="project-stage">
              <span aria-hidden className="size-1.5 rounded-full bg-current" />
              {live.phase === "paused" ? "녹음 일시정지" : "바로 녹음 중"}
            </Badge>
          ) : (
            <Badge variant={TONE[stage.tone]} className="shrink-0" data-testid="project-stage">
              {stage.live ? <CapsuleBars live size="xs" /> : <span aria-hidden className="size-1.5 rounded-full bg-current" />}
              {stage.label}
            </Badge>
          )}
          {meta.length ? <span className="hidden min-w-0 truncate text-sm text-muted-foreground xl:inline">{meta.join(" · ")}</span> : null}
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <Button variant="ghost" size="sm" onClick={() => setInfoOpen(true)} data-testid="open-info">
            <Info /> 정보
          </Button>
          {next ? (
            <Button variant="outline" size="sm" onClick={() => switchTab(next.tab)} data-testid="next-step">
              {next.label} <ArrowRight />
            </Button>
          ) : null}
        </div>
      </header>

      <Tabs value={primary} onValueChange={(v) => switchTab(v as WorkspaceTab)} className="grid gap-3">
        {/* 좁은 화면에서 5탭이 넘치면 탭 줄만 가로로 밀어 본다(고른 탭은 보이는 자리로) */}
        <div ref={tabRowRef} className="-mx-4 overflow-x-auto [scrollbar-width:none] sm:mx-0 [&::-webkit-scrollbar]:hidden" data-testid="workspace-tab-row">
        <TabsList variant="underline" className="w-max min-w-full px-4 sm:w-auto sm:px-0" aria-label="인터뷰 작업 단계">
          {TAB_DEFS.map((t) => (
            <TabsTrigger key={t.id} variant="underline" value={t.id} data-testid={`tab-${t.id}`} className="flex-1 shrink-0 sm:flex-none">
              <t.icon aria-hidden />
              {t.label}
              {t.id === "files" && liveHere ? (
                <span className="size-1.5 rounded-full bg-primary" role="img" aria-label="바로 녹음 중" data-testid="tab-files-live" />
              ) : t.id === "files" && project.stats.transcribingCount + project.stats.processingCount > 0 ? (
                <CapsuleBars live size="xs" className="text-primary" label={project.stats.transcribingCount > 0 ? "받아쓰는 중" : "녹음 준비 중"} />
              ) : null}
            </TabsTrigger>
          ))}
        </TabsList>
        </div>
        <TabsContent value="prep" className="enter">
          <PrepTab project={project} />
        </TabsContent>
        <TabsContent value="files" className="enter">
          {/* 녹음 + 화상 답변(같은 목록 아래) — 예전 ?tab=interview 는 화상 답변으로 스크롤 */}
          <FilesTab project={project} focusVideoAnswers={nav.tab === "interview"} />
        </TabsContent>
        <TabsContent value="editor" className="enter">
          <EditorTab project={project} />
        </TabsContent>
        <TabsContent value="drafts" className="enter">
          {/* 정리 + 오른쪽 '질문하기' 패널 — 예전 ?tab=qa 는 질문하기를 연 상태 */}
          <DraftsTab project={project} askOpen={nav.tab === "qa"} />
        </TabsContent>
        <TabsContent value="archive" className="enter">
          {/* 내보내기 + 아래 '비주얼' 링크 — 예전 ?tab=visuals 는 비주얼을 연 상태 */}
          <ArchiveTab project={project} visualsOpen={nav.tab === "visuals"} />
        </TabsContent>
      </Tabs>

      <Dialog
        open={infoSheetOpen}
        onOpenChange={(o) => {
          setInfoOpen(o);
          if (!o && nav.tab === "overview") nav.goTo({ tab: "files" }, { replace: true });
        }}
      >
        <SideSheetContent title="인터뷰 정보" description="이름·인터뷰이·진행자·날짜·용어 힌트와 커버, 최근 활동" data-testid="info-sheet">
          <GuestSheetSummary
            projectId={project.id}
            onOpenPrep={() => {
              setInfoOpen(false);
              nav.goTo({ tab: "prep" });
            }}
          />
          <OverviewTab project={project} />
        </SideSheetContent>
      </Dialog>
    </div>
  );
}
