"use client";

import * as React from "react";
import Link from "next/link";
import { AlertTriangle, Check, ChevronRight, ClipboardList, ListChecks } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/controls";
import { CapsuleBars } from "@/components/common/capsule-bars";
import { EmptyState } from "@/components/common/empty-state";
import { PageHeader, SectionTitle } from "@/components/common/page-header";
import { ErrorNotice } from "@/components/common/status";
import { StageBadge, intervieweeLine, recordingSummary } from "@/components/projects/project-card";
import { CoverThumb } from "@/components/projects/cover-thumb";
import { CreateProjectButton } from "@/components/projects/create-project-dialog";
import { usePreRequests } from "@/components/intake/use-pre-requests";
import { GuestDashboardCards } from "@/components/guest/dashboard-cards";
import { EMPTY_ART } from "@/lib/brand";
import { errorMessage } from "@/lib/client/api";
import { usePrefersReducedMotion } from "@/lib/client/hooks";
import { jobHref } from "@/lib/client/job-links";
import { useDashboard, useProjects } from "@/lib/client/queries";
import { formatDuration, formatRelative } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { DashboardDTO, JobType, ProjectDTO } from "@/lib/types";

/** 작업 종류 → 화면에 보이는 이름 (용어집) */
export const JOB_LABEL: Record<JobType, string> = {
  media_process: "녹음 분석",
  transcribe: "받아쓰기",
  ai_drafts: "정리",
  qa: "질문하기",
  visual: "비주얼",
  research: "사전 리서치",
  media_cut: "무음 빼기",
  pre_interview_note: "사전 인터뷰 노트",
  script: "원고",
  edit_ai: "촬영본 편집 AI",
};

// ───────────────────────── 확인할 일 ─────────────────────────

interface Todo {
  id: "intake" | "review" | "stt-failed";
  label: string;
  count: number;
  href: string;
  detail: string;
  icon: React.ElementType;
  iconClass: string;
}

function othersSuffix(n: number, unit: string): string {
  return n > 1 ? ` 외 ${n - 1}${unit}` : "";
}

function buildTodos(projects: ProjectDTO[], requests: Array<{ name: string; topic: string; status: string }>): Todo[] {
  const todos: Todo[] = [];
  const fresh = requests.filter((r) => r.status === "received");
  if (fresh.length) {
    todos.push({
      id: "intake",
      label: "새 출연 신청",
      count: fresh.length,
      href: "/intake",
      detail: `${fresh[0]!.name} · ${fresh[0]!.topic}${othersSuffix(fresh.length, "건")}`,
      icon: ClipboardList,
      iconClass: "text-muted-foreground",
    });
  }
  const review = projects.filter((p) => p.stats.draftStatus === "ready");
  if (review.length) {
    todos.push({
      id: "review",
      label: "검토할 정리",
      count: review.length,
      href: `/projects/${review[0]!.id}?tab=drafts`,
      detail: `${review[0]!.title}${othersSuffix(review.length, "건")}`,
      icon: ListChecks,
      iconClass: "text-warning",
    });
  }
  const failed = projects.filter((p) => p.stats.failedTranscriptionCount > 0);
  if (failed.length) {
    todos.push({
      id: "stt-failed",
      label: "받아쓰기 실패",
      count: failed.reduce((n, p) => n + p.stats.failedTranscriptionCount, 0),
      href: `/projects/${failed[0]!.id}?tab=files`,
      detail: `${failed[0]!.title}${othersSuffix(failed.length, "개 인터뷰")}`,
      icon: AlertTriangle,
      iconClass: "text-destructive",
    });
  }
  return todos;
}

function TodoList() {
  const projects = useProjects();
  const requests = usePreRequests();
  if (projects.isLoading || requests.isLoading) {
    return <Skeleton className="h-36 rounded-xl" />;
  }
  if (projects.error || requests.error) {
    return (
      <ErrorNotice
        title="확인할 일을 불러오지 못했어요"
        error={{ code: "LOAD_FAILED", message: errorMessage(projects.error ?? requests.error) }}
        action={
          <Button
            size="xs"
            variant="outline"
            loading={projects.isRefetching || requests.isRefetching}
            onClick={() => {
              void projects.refetch();
              void requests.refetch();
            }}
          >
            다시 시도
          </Button>
        }
      />
    );
  }
  const todos = buildTodos(projects.data ?? [], requests.data ?? []);
  if (!todos.length) {
    return (
      <p className="flex items-center gap-2.5 rounded-xl border bg-card px-4 py-3.5 text-sm text-muted-foreground" data-testid="todo-empty">
        <Check className="size-4 shrink-0 stroke-[1.75]" aria-hidden />
        확인할 일이 없어요
      </p>
    );
  }
  return (
    <ul className="enter-stagger divide-y overflow-hidden rounded-xl border bg-card" aria-label="확인할 일">
      {todos.map((t, i) => (
        <li key={t.id} style={{ "--i": i } as React.CSSProperties}>
          <Link href={t.href} data-testid={`todo-${t.id}`} className="flex min-h-14 items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
            <t.icon className={cn("size-4 shrink-0 stroke-[1.75]", t.iconClass)} aria-hidden />
            <span className="grid min-w-0 flex-1 gap-0.5 sm:flex sm:items-baseline sm:gap-3">
              <span className="shrink-0 font-medium">
                {t.label} <span className="tabular">{t.count}</span>건
              </span>
              <span className="truncate text-sm text-muted-foreground">{t.detail}</span>
            </span>
            <ChevronRight className="size-4 shrink-0 stroke-[1.75] text-subtle-foreground" aria-hidden />
          </Link>
        </li>
      ))}
    </ul>
  );
}

// ───────────────────────── 숫자 ─────────────────────────

/**
 * 처음 볼 때 한 번 0에서 올라가는 숫자(750ms, 끝에서 느려짐). 움직임 줄이기면 바로 최종값.
 * 글자는 DOM 에 직접 써서(리렌더 없음) 화면 읽기 프로그램에는 최종값만 읽힌다.
 */
function CountUp({ value }: { value: number }) {
  const ref = React.useRef<HTMLSpanElement>(null);
  const counted = React.useRef(false);
  const reduce = usePrefersReducedMotion();

  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (counted.current || reduce || value <= 0) {
      counted.current = true;
      el.textContent = String(value);
      return;
    }
    const start = performance.now();
    const duration = 750;
    let raf = 0;
    let done = false;
    el.textContent = "0";
    el.dataset.counting = "true";
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      el.textContent = String(Math.round(value * (1 - Math.pow(1 - t, 3))));
      if (t < 1) {
        raf = requestAnimationFrame(tick);
      } else {
        done = true;
        counted.current = true;
        delete el.dataset.counting;
      }
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      el.textContent = String(value);
      delete el.dataset.counting;
      // 끝나기 전에 멈췄으면(개발 모드 이중 실행 등) 다음 실행에서 다시 센다
      if (!done) counted.current = false;
    };
  }, [value, reduce]);

  return (
    <>
      <span ref={ref} aria-hidden className="tabular" data-testid="stat-value" data-value={value} />
      <span className="sr-only">{value}</span>
    </>
  );
}

/** 요약 한 줄 — 이름은 왼쪽, 숫자는 오른쪽 한 열(같은 자리수 정렬). 큰 숫자 타일 대신 조용한 표 */
function Stat({ label, value, hint, hintTone }: { label: string; value: number; hint?: string; hintTone?: "danger" }) {
  return (
    <li className="flex min-h-11 items-center gap-3 px-4 py-2">
      <span className="flex-1 text-sm text-muted-foreground">{label}</span>
      {hint ? <span className={cn("text-xs tabular text-subtle-foreground", hintTone === "danger" && "text-destructive")}>{hint}</span> : null}
      <span className="w-10 text-right text-lg font-semibold">
        <CountUp value={value} />
      </span>
    </li>
  );
}

function Stats({ totals }: { totals: DashboardDTO["totals"] | undefined }) {
  return (
    <section aria-label="요약" className="grid gap-3">
      <SectionTitle title="요약" />
      {totals ? (
        <ul className="divide-y overflow-hidden rounded-xl border bg-card" data-testid="stats">
          <Stat label="인터뷰" value={totals.projects} />
          <Stat label="녹음" value={totals.media} hint={totals.failedMedia ? `실패 ${totals.failedMedia}개` : undefined} hintTone={totals.failedMedia ? "danger" : undefined} />
          <Stat label="받아쓰기 완료" value={totals.transcribed} hint={totals.totalDurationMs ? `총 ${formatDuration(totals.totalDurationMs)}` : undefined} />
        </ul>
      ) : (
        <Skeleton className="h-[134px] rounded-xl" />
      )}
    </section>
  );
}

// ───────────────────────── 진행 중 작업 ─────────────────────────

function ActiveJobs({ jobs }: { jobs: DashboardDTO["activeJobs"] | undefined }) {
  return (
    <section aria-labelledby="active-jobs-title" className="grid gap-3">
      <h2 id="active-jobs-title" className="text-base font-semibold">
        진행 중 작업
      </h2>
      {!jobs ? (
        <Skeleton className="h-14 rounded-xl" />
      ) : jobs.length ? (
        <ul className="divide-y overflow-hidden rounded-xl border bg-card">
          {jobs.map((j) => {
            const running = j.status === "processing";
            const pct = Math.round(j.progress * 100);
            return (
              <li key={j.id}>
                <Link
                  href={jobHref(j)}
                  data-testid="active-job"
                  data-job-type={j.type}
                  className="flex min-h-12 items-center gap-3 px-4 py-2.5 transition-colors hover:bg-muted/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                >
                  <CapsuleBars live={running} size="sm" className={running ? "text-primary" : "text-subtle-foreground"} />
                  <span className="min-w-0 flex-1 truncate text-sm">
                    <span className="font-medium">{JOB_LABEL[j.type]}</span>
                    <span className="text-muted-foreground"> · {j.mediaName ?? j.projectTitle ?? "인터뷰"}</span>
                  </span>
                  <span className="tabular shrink-0 text-xs text-muted-foreground">{running ? (pct > 0 ? `${pct}%` : "시작하는 중") : "대기 중"}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="rounded-xl border bg-card px-4 py-3.5 text-sm text-muted-foreground">진행 중인 작업이 없어요</p>
      )}
    </section>
  );
}

// ───────────────────────── 최근 인터뷰 ─────────────────────────

function RecentInterviews({ projects, loading }: { projects: ProjectDTO[] | undefined; loading: boolean }) {
  return (
    <section aria-labelledby="recent-title" className="grid gap-3">
      <div className="flex items-center justify-between gap-2">
        <h2 id="recent-title" className="text-base font-semibold">
          최근 인터뷰
        </h2>
        <Button asChild variant="link" size="sm">
          <Link href="/projects">전체 보기</Link>
        </Button>
      </div>
      {loading ? (
        <Skeleton className="h-64 rounded-xl" />
      ) : projects && projects.length ? (
        <ul className="enter-stagger divide-y overflow-hidden rounded-xl border bg-card">
          {projects.map((p, i) => {
            const who = intervieweeLine(p);
            const rec = recordingSummary(p);
            return (
              <li key={p.id} style={{ "--i": i } as React.CSSProperties}>
                <Link
                  href={`/projects/${p.id}`}
                  data-testid="recent-interview"
                  className="flex items-center gap-3 px-3 py-3 transition-colors hover:bg-muted/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:gap-4 sm:px-4"
                >
                  <CoverThumb project={p} className="aspect-video w-20 sm:w-24" />
                  <span className="grid min-w-0 flex-1 gap-1">
                    <span className="truncate font-medium">{p.title}</span>
                    <span className="truncate text-sm text-muted-foreground">
                      {[who || null, rec.text].filter(Boolean).join(" · ")}
                    </span>
                    <span className="sm:hidden">
                      <StageBadge project={p} />
                    </span>
                  </span>
                  <span className="hidden shrink-0 flex-col items-end gap-1.5 sm:flex">
                    <StageBadge project={p} />
                    <span className="tabular text-xs text-subtle-foreground">{formatRelative(p.updatedAt)}</span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      ) : (
        <EmptyState compact image={EMPTY_ART.interviews} title="아직 인터뷰가 없어요" description="새 인터뷰를 만들면 여기에 보여요." />
      )}
    </section>
  );
}

// ───────────────────────── 홈 ─────────────────────────

export function Dashboard() {
  const { data, isLoading, error, refetch, isRefetching } = useDashboard();

  return (
    <div className="grid gap-8">
      <PageHeader title="홈" actions={<CreateProjectButton />} />

      {error ? (
        <ErrorNotice
          title="홈을 불러오지 못했어요"
          error={{ code: "LOAD_FAILED", message: errorMessage(error) }}
          action={
            <Button size="xs" variant="outline" loading={isRefetching} onClick={() => void refetch()}>
              다시 시도
            </Button>
          }
        />
      ) : null}

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="grid min-w-0 gap-8">
          <section aria-labelledby="todo-title" className="grid gap-3">
            <h2 id="todo-title" className="text-base font-semibold">
              확인할 일
            </h2>
            <TodoList />
          </section>
          <RecentInterviews projects={data?.recentProjects} loading={isLoading} />
        </div>
        <div className="grid min-w-0 gap-8">
          <Stats totals={data?.totals} />
          <GuestDashboardCards />
          <ActiveJobs jobs={data?.activeJobs} />
        </div>
      </div>
    </div>
  );
}
