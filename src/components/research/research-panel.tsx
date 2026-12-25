"use client";

/**
 * 준비 탭 — 리서치·질문지 (작업 W1).
 * 흐름: (위 출연자 정보) → 리서치 입력 → 공개자료(직접 넣은 자료 + 웹 검색 결과, 한 목록 [1..N]) → 리서치 리포트 만들기
 *      → 리포트(출처 번호) + '출처와 대조했고 리포트를 승인합니다' → 질문지(단계·근거·채택) + '질문지를 검토했고 승인합니다'.
 * 고친 내용은 자동 저장된다(평소에는 '모든 변경 저장됨' 한 줄). 내용을 고치면 그 부분 승인이 풀린다.
 * 채택한 질문만 바로 녹음 질문 표시·화상 답변 질문지·내보내기로 넘어간다.
 * 출연자 정보가 있으면 이름·주제·하고 싶은 이야기·공개 링크는 그쪽 값을 쓴다(applyGuestFields — 연락처·이메일은 넘기지 않음).
 * 질문지 승인 아래에 성과 기록 '이번 인터뷰 자료조사에 걸린 시간 (분)'(출연자 정보 기능의 칸 그대로).
 *
 * 화면: 왼쪽 = 리서치 입력·공개자료·만들기, 오른쪽 = 리포트·질문지 (정리 탭과 같은 두 열, 휴대폰은 위에서 아래로 같은 순서).
 */
import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, ChevronRight, Download, FileText, ListChecks, ListVideo, MoreHorizontal, Plus, RotateCcw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/controls";
import { ConfirmDialog } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/menu";
import { CapsuleBars } from "@/components/common/capsule-bars";
import { EmptyState } from "@/components/common/empty-state";
import { DemoBadge, ErrorNotice } from "@/components/common/status";
import { toErrorInfo } from "@/components/drafts/use-drafts";
import { useRunExport } from "@/components/archive/use-exports";
import { WorkMinutesField } from "@/components/guest/work-minutes-field";
import { api, errorMessage } from "@/lib/client/api";
import { useCancelJob } from "@/lib/client/queries";
import { useWorkspaceNav } from "@/lib/client/workspace-nav";
import { sameValue } from "@/lib/ai/shared";
import { guestForAi } from "@/lib/guests/ai";
import { EMPTY_ART } from "@/lib/brand";
import {
  APPROVAL_TEXT,
  CONTACT_NOTICE,
  DEMO_NOTICE,
  RESEARCH_MAX_SEARCHES,
  addManualSource,
  adoptedQuestions,
  applyGuestFields,
  manualSources,
  newManualQuestion,
  removeSource,
  reportHasContent,
  sourceByNumber,
} from "@/lib/research/shared";
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { GuestDTO, ProjectDTO, ResearchDTO, ResearchInput, ResearchStateDTO, ResearchTarget } from "@/lib/types";
import { GUEST_BOUND_KEYS, ResearchInputFields, firstErrorFieldId, firstErrorKey, hasFieldErrors, serverFieldErrors, validateResearchInput, type FieldErrors } from "./research-form";
import { ResearchNotice } from "./research-notice";
import { ResearchProgress } from "./research-progress";
import { QuestionsEditor } from "./research-questions";
import { ApprovalCheck, ReportBody } from "./research-report";
import { SourcesEditor } from "./source-chips";
import {
  dropLocalResearch,
  editResearch,
  flushResearch,
  isDirty,
  overwriteWithMine,
  retrySave,
  snapshotOf,
  useDeleteResearch,
  useLocalResearch,
  useResearch,
  useStartResearch,
  type LocalResearch,
  type ResearchSnapshot,
} from "./use-research";

/** 화상 답변 질문지에 담을 수 있는 질문 수 (interviews API 한도) */
const MAX_VIDEO_QUESTIONS = 20;
const VIDEO_LIMIT_SEC = 90;

function makerLabel(r: ResearchDTO): string {
  if (r.isDemo || r.provider === "demo") return "데모";
  if (r.provider === "anthropic") return r.searchCount > 0 ? "Claude · 웹 검색" : "Claude";
  return "AI";
}

/** 출연자 정보 칸 id 꼬리 (guest-section 의 guest-<칸>) */
export type GuestField = "name" | "topic" | "story" | "links";

export function ResearchPanel({ project, guest = null, onEditGuest }: { project: ProjectDTO; guest?: GuestDTO | null; onEditGuest?: (field: GuestField) => void }) {
  const q = useResearch(project.id);
  if (q.isLoading) {
    return (
      <div className="grid gap-3" aria-busy="true" aria-label="리서치·질문지 불러오는 중">
        <Skeleton className="h-8 w-40" />
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
          <Skeleton className="h-96 rounded-xl" />
          <Skeleton className="h-96 rounded-xl" />
        </div>
      </div>
    );
  }
  if (q.error || !q.data) return <ErrorNotice title="리서치·질문지를 불러오지 못했어요" error={toErrorInfo(q.error ?? new Error("빈 응답"))} />;
  return <ResearchWorkspace project={project} state={q.data} guest={guest} onEditGuest={onEditGuest} />;
}

/** 저장 상태 한 줄 — 평소에는 조용히 '모든 변경 저장됨' (전사문 편집기와 같은 모양) */
function SaveLine({ local, projectId, hasRow }: { local: LocalResearch | undefined; projectId: string; hasRow: boolean }) {
  const dirty = isDirty(local);
  if (local?.status === "error") {
    return (
      <p role="alert" className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-destructive" data-testid="research-save-status" data-state="error">
        <AlertTriangle className="size-4 shrink-0" aria-hidden />
        <span className="[word-break:keep-all]">저장하지 못했어요. {local.error}</span>
        <Button size="xs" variant="outline" onClick={() => retrySave(projectId)}>
          <RotateCcw /> 다시 시도
        </Button>
      </p>
    );
  }
  if (local?.status === "conflict") return null;
  if (local?.status === "saving" || dirty) {
    return (
      <p role="status" className="flex items-center gap-1.5 text-sm text-muted-foreground" data-testid="research-save-status" data-state="saving">
        <CapsuleBars live size="xs" /> 저장하는 중
      </p>
    );
  }
  if (!hasRow && !local?.savedAt) return null;
  return (
    <p role="status" className="flex items-center gap-1.5 text-sm text-muted-foreground" data-testid="research-save-status" data-state="saved">
      <CheckCircle2 className="size-4 shrink-0 text-success" aria-hidden />
      모든 변경 저장됨
    </p>
  );
}

function ResearchWorkspace({
  project,
  state,
  guest,
  onEditGuest,
}: {
  project: ProjectDTO;
  state: ResearchStateDTO;
  guest: GuestDTO | null;
  onEditGuest?: (field: GuestField) => void;
}) {
  const qc = useQueryClient();
  const nav = useWorkspaceNav();
  const start = useStartResearch(project.id);
  const remove = useDeleteResearch(project.id);
  const cancel = useCancelJob();
  const { create: exportState, run: runExport } = useRunExport(project.id);
  const local = useLocalResearch(project.id);
  const research = state.research;

  // 로컬 상태가 서버 최신 버전보다 뒤처졌고 고친 것도 없으면(다른 곳에서 저장·만들기 완료) 서버 내용을 쓴다
  const stale = Boolean(local && research && !isDirty(local) && local.status !== "saving" && (local.baseVersion !== research.version || (local.researchId && local.researchId !== research.id)));
  React.useEffect(() => {
    if (stale) dropLocalResearch(project.id);
  }, [stale, project.id]);
  const mine = local && !stale ? local : undefined;
  const snap: ResearchSnapshot = mine?.current ?? snapshotOf(research, state.prefill);
  const { input, sources, content, approval } = snap;
  // 출연자 정보가 있으면 이름·주제·하고 싶은 이야기·공개 링크는 그쪽 값(서버도 만들기 시작 때 같은 함수로 덮는다)
  const fromGuest = guest ? applyGuestFields(input, guestForAi(guest)) : null;
  const effective = fromGuest?.input ?? input;

  const generating = research?.status === "generating";
  const readOnly = generating;
  const blocked = state.mode === "not_configured";
  const conflict = mine?.status === "conflict";
  const byNumber = React.useMemo(() => sourceByNumber(sources), [sources]);
  const adopted = adoptedQuestions(content.questions);
  const hasReport = reportHasContent(content.report);
  const manualCount = manualSources(sources).length;
  const webOn = state.mode === "anthropic" && input.webSearch;
  const aiQuestions = content.questions.some((q) => q.origin === "ai");

  const [errors, setErrors] = React.useState<FieldErrors>({});
  const [infoOpen, setInfoOpen] = React.useState(() => !hasReport);
  const [pendingTarget, setPendingTarget] = React.useState<ResearchTarget | null>(null);
  const [confirm, setConfirm] = React.useState<ResearchTarget | null>(null);
  const [startError, setStartError] = React.useState<unknown>(null);
  const [focusId, setFocusId] = React.useState<string | null>(null);
  const [videoOpen, setVideoOpen] = React.useState(false);
  const [videoPending, setVideoPending] = React.useState(false);
  const [deleteOpen, setDeleteOpen] = React.useState(false);

  // 고친 것이 아직 저장되지 않았으면 창을 닫기 전에 묻는다
  const unsaved = isDirty(mine) || mine?.status === "error" || conflict;
  React.useEffect(() => {
    if (!unsaved) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [unsaved]);

  const edit = (update: (s: ResearchSnapshot) => ResearchSnapshot) => editResearch(qc, project.id, { research, prefill: state.prefill }, update);

  const setInput = (next: ResearchInput) => {
    edit((s) => ({ ...s, input: next }));
    if (hasFieldErrors(errors)) {
      const found = validateResearchInput(guest ? applyGuestFields(next, guestForAi(guest)).input : next, { fromGuest: Boolean(guest) });
      setErrors(Object.fromEntries(Object.keys(errors).flatMap((k) => (found[k as keyof FieldErrors] ? [[k, found[k as keyof FieldErrors]]] : []))));
    }
  };

  // 공개자료·리포트를 고치면 리포트 승인이, 질문을 고치면 질문지 승인이 풀린다
  const onAddSource = (item: { title: string; url: string; body: string }) => edit((s) => ({ ...s, sources: addManualSource(s.sources, item), approval: { ...s.approval, report: false } }));
  const onEditSourceBody = (id: string, body: string) =>
    edit((s) => ({ ...s, sources: s.sources.map((x) => (x.id === id ? { ...x, body } : x)), approval: { ...s.approval, report: false } }));
  const onRemoveSource = (id: string) =>
    edit((s) => {
      const next = removeSource(s.sources, s.content, id);
      const questionsChanged = !sameValue(next.content.questions, s.content.questions);
      return { ...s, sources: next.sources, content: next.content, approval: { report: false, questions: questionsChanged ? false : s.approval.questions } };
    });
  const onQuestions = (questions: ResearchSnapshot["content"]["questions"]) => edit((s) => ({ ...s, content: { ...s.content, questions }, approval: { ...s.approval, questions: false } }));
  const addQuestion = () => {
    const q = newManualQuestion();
    setFocusId(q.id);
    onQuestions([...content.questions, q]);
  };
  const setApproval = (part: "report" | "questions", v: boolean) => edit((s) => ({ ...s, approval: { ...s.approval, [part]: v } }));

  // 서버가 칸별로 거절하면 그 칸 아래에 사유를 보인다
  const [prevError, setPrevError] = React.useState<unknown>(null);
  if (startError !== prevError) {
    setPrevError(startError);
    const fe = serverFieldErrors(startError);
    if (fe) {
      setErrors(fe);
      setInfoOpen(true);
    }
  }
  const otherError = startError && !serverFieldErrors(startError) ? toErrorInfo(startError) : null;

  /** 만들기 — 입력 검사 → 고친 것 먼저 저장 → 작업 시작 */
  const ask = (target: ResearchTarget) => {
    if (readOnly || blocked) return;
    setStartError(null);
    const found = validateResearchInput(effective, { fromGuest: Boolean(guest) });
    setErrors(found);
    if (hasFieldErrors(found)) {
      setInfoOpen(true);
      const key = firstErrorKey(found);
      if (guest && key && GUEST_BOUND_KEYS.includes(key) && onEditGuest) {
        onEditGuest(key === "urls" ? "links" : (key as GuestField));
        return;
      }
      const first = firstErrorFieldId(found);
      requestAnimationFrame(() => first && document.getElementById(first)?.focus());
      return;
    }
    const replaces = target === "report" ? hasReport || aiQuestions : aiQuestions;
    if (replaces) setConfirm(target);
    else void run(target);
  };

  const run = async (target: ResearchTarget) => {
    setPendingTarget(target);
    try {
      await flushResearch(project.id);
      await start.mutateAsync({ target, input: effective });
      setConfirm(null);
      setInfoOpen(false);
    } catch (e) {
      setStartError(e);
      setConfirm(null);
      if (!serverFieldErrors(e)) toast.error(errorMessage(e));
    } finally {
      setPendingTarget(null);
    }
  };

  const askVideo = () => {
    if (!adopted.length) return void toast.error("채택한 질문이 없어요");
    setVideoOpen(true);
  };

  const toVideoAnswers = async () => {
    setVideoPending(true);
    try {
      await flushResearch(project.id);
      await api(`/api/projects/${project.id}/interviews`, {
        method: "POST",
        json: {
          title: "사전 리서치 질문지",
          intro: "",
          followupEnabled: false,
          followupMax: 1,
          questions: adopted.slice(0, MAX_VIDEO_QUESTIONS).map((q) => ({ prompt: q.question.trim().slice(0, 300), limitSec: VIDEO_LIMIT_SEC })),
        },
      });
      await qc.invalidateQueries({ queryKey: ["interviews", project.id] });
      setVideoOpen(false);
      toast.success("화상 답변 질문지를 만들었어요", { description: "녹음 탭의 화상 답변에서 확인하고 초대 링크를 만들 수 있어요." });
      nav.goTo({ tab: "interview" });
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setVideoPending(false);
    }
  };

  const doExport = async () => {
    try {
      await flushResearch(project.id);
      runExport({ scope: "research", format: "docx" });
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const costLine = blocked
    ? (state.modeReason ?? "AI 연결 후 리포트를 만들 수 있어요.")
    : state.mode === "demo"
      ? "데모라서 AI 없이 직접 넣은 자료의 문장을 옮겨 리포트 틀을 만들어요."
      : webOn
        ? `웹 검색을 최대 ${RESEARCH_MAX_SEARCHES}번 해서 보통 1~3분 걸려요. Claude 사용료는 웹 검색(한 번에 0.01달러, 최대 ${(RESEARCH_MAX_SEARCHES * 0.01).toFixed(2)}달러)과 글 처리 토큰만큼 들고, 쓴 토큰은 활동 기록에 남아요.`
        : manualCount
          ? `직접 넣은 공개자료 ${manualCount}개로 만들어요. 보통 1분 안팎 걸려요.`
          : "공개자료를 하나 이상 넣으면 리포트를 만들 수 있어요.";
  const needsMaterials = !blocked && state.mode !== "demo" && !webOn && manualCount === 0;
  const both = Boolean(research && research.approval.report != null && research.approval.questions != null && approval.report && approval.questions);
  const who = [effective.name, effective.organization].filter(Boolean).join(" · ");

  return (
    <div className="grid grid-cols-1 gap-4" data-testid="research-panel">
      <header className="grid gap-1" data-testid="research-header">
        <div className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-2">
          <div className="flex min-w-0 flex-1 basis-56 flex-wrap items-center gap-x-3 gap-y-1">
            <h2 className="whitespace-nowrap text-lg font-semibold">리서치·질문지</h2>
            {generating ? (
              <Badge variant="info">
                <CapsuleBars live size="xs" /> {research?.target === "questions" ? "질문지 만드는 중" : "리포트 만드는 중"}
              </Badge>
            ) : both ? (
              <Badge variant="success" data-testid="research-approved-badge">
                <CheckCircle2 /> 승인 완료
              </Badge>
            ) : hasReport || content.questions.length ? (
              <Badge variant="neutral" dot>
                승인 전
              </Badge>
            ) : null}
          </div>
          {research ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" size="sm" onClick={askVideo} disabled={readOnly || !adopted.length} data-testid="research-to-video">
                <ListVideo /> 화상 답변 질문지로
              </Button>
              <Button variant="outline" size="sm" onClick={() => void doExport()} disabled={readOnly || (!hasReport && !adopted.length)} loading={exportState.isPending} data-testid="research-export">
                {exportState.isPending ? null : <Download />} 리포트 내보내기
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon-sm" className="size-9 text-muted-foreground sm:size-8" aria-label="리서치·질문지 메뉴" disabled={readOnly} data-testid="research-menu">
                    <MoreHorizontal />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent className="min-w-56">
                  <DropdownMenuItem destructive onSelect={() => setDeleteOpen(true)} data-testid="research-delete">
                    <Trash2 /> 리서치·질문지 지우기
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          ) : null}
        </div>
        <p className="max-w-[72ch] text-sm text-muted-foreground [word-break:keep-all]">
          공개자료를 모으고, 출처가 붙은 리포트와 질문지 초안을 만들어요.{" "}
          <span className="font-medium text-foreground" data-testid="research-contact-notice">
            {CONTACT_NOTICE}
          </span>
        </p>
        <SaveLine local={mine} projectId={project.id} hasRow={Boolean(research)} />
      </header>

      <ResearchNotice state={state} />

      {conflict && research ? (
        <div role="alert" className="grid gap-2 rounded-lg border border-warning/35 bg-warning-soft px-3.5 py-3 text-sm" data-testid="research-conflict">
          <p className="font-semibold text-warning">다른 곳에서 리서치·질문지를 먼저 저장했어요</p>
          <p className="text-foreground [word-break:keep-all]">새 내용을 불러오면 지금 고친 내용이 사라지고, 덮어쓰면 다른 곳에서 바꾼 내용이 사라져요.</p>
          <div className="flex flex-wrap gap-2">
            <Button size="xs" variant="outline" onClick={() => dropLocalResearch(project.id)}>
              새 내용 불러오기
            </Button>
            <Button size="xs" variant="outline" onClick={() => overwriteWithMine(project.id, research.version)}>
              내 수정으로 덮어쓰기
            </Button>
          </div>
        </div>
      ) : null}

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        {/* 왼쪽: 출연자 정보 · 공개자료 · 만들기 */}
        <div className="grid min-w-0 grid-cols-1 gap-4">
          <section className="rounded-xl border bg-card" aria-label="리서치 입력" data-testid="research-info" data-open={infoOpen ? "true" : "false"}>
            <h3>
              <button
                type="button"
                aria-expanded={infoOpen}
                aria-controls="research-info-body"
                onClick={() => setInfoOpen(!infoOpen)}
                data-testid="research-info-toggle"
                className="flex min-h-12 w-full items-center gap-2 rounded-xl py-2 pl-3 pr-3 text-left transition-colors hover:bg-muted/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:pl-4"
              >
                <ChevronRight className={cn("size-4 shrink-0 text-muted-foreground transition-transform duration-200", infoOpen && "rotate-90")} aria-hidden />
                <span className="whitespace-nowrap text-base font-semibold">리서치 입력</span>
                {!infoOpen && (who || effective.topic) ? <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">{[who, effective.topic].filter(Boolean).join(" · ")}</span> : null}
                {hasFieldErrors(errors) && !infoOpen ? (
                  <Badge variant="danger" className="ml-auto">
                    <AlertTriangle /> 확인 필요
                  </Badge>
                ) : null}
              </button>
            </h3>
            {infoOpen ? (
              <div id="research-info-body" className="border-t px-4 py-4 sm:px-5">
                <ResearchInputFields
                  value={input}
                  onChange={setInput}
                  errors={errors}
                  readOnly={readOnly}
                  mode={state.mode}
                  guest={
                    fromGuest
                      ? {
                          name: fromGuest.input.name,
                          topic: fromGuest.input.topic,
                          story: fromGuest.input.story,
                          urls: fromGuest.input.urls,
                          skippedLinks: fromGuest.skippedLinks,
                          storyCut: fromGuest.storyCut,
                          onEdit: () => onEditGuest?.(errors.topic && !errors.name ? "topic" : "name"),
                        }
                      : null
                  }
                />
              </div>
            ) : null}
          </section>

          <SourcesEditor
            sources={sources}
            readOnly={readOnly}
            stats={research && research.searchCount > 0 ? `웹 검색 ${research.searchCount}회 · 페이지 ${research.fetchCount}개 읽음` : null}
            onEditBody={onEditSourceBody}
            onRemove={(s) => onRemoveSource(s.id)}
            onAdd={onAddSource}
          >
            <div className="grid gap-3 border-t pt-4">
              {otherError ? <ErrorNotice title="만들기를 시작하지 못했어요" error={otherError} /> : null}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <Button onClick={() => ask("report")} disabled={blocked || readOnly || needsMaterials} loading={pendingTarget === "report"} data-testid="research-make-report">
                  {pendingTarget === "report" ? null : <FileText />} 리서치 리포트 만들기
                </Button>
                <p className="min-w-0 flex-1 basis-52 text-xs text-muted-foreground [word-break:keep-all]" data-testid="research-cost">
                  {costLine}
                </p>
              </div>
            </div>
          </SourcesEditor>
        </div>

        {/* 오른쪽: 진행 · 리포트 · 질문지 */}
        <div className="grid min-w-0 grid-cols-1 gap-4">
          {generating && research ? (
            <ResearchProgress
              research={research}
              web={state.mode === "anthropic" && research.input.webSearch}
              canceling={cancel.isPending}
              onCancel={(jobId) => cancel.mutate(jobId, { onError: (e) => toast.error(errorMessage(e)) })}
            />
          ) : null}

          {research?.status === "failed" && research.error ? (
            research.error.code === "CANCELED" ? (
              <p role="status" className="text-sm text-muted-foreground" data-error-code="CANCELED">
                만들기를 취소했어요. 이전 내용은 그대로 있어요.
              </p>
            ) : (
              <ErrorNotice
                title={research.target === "questions" ? "질문지를 만들지 못했어요. 이전 내용은 그대로 있어요" : "리포트를 만들지 못했어요. 이전 내용은 그대로 있어요"}
                error={research.error}
                action={
                  <Button size="xs" variant="outline" disabled={blocked || pendingTarget !== null} onClick={() => ask(research.target ?? "report")}>
                    <RotateCcw /> 다시 시도
                  </Button>
                }
              />
            )
          ) : null}

          {hasReport ? (
            <section aria-labelledby="research-report-title" className="rounded-xl border bg-card" data-testid="research-report">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-4 pt-4 sm:px-5">
                <h3 id="research-report-title" className="text-base font-semibold">
                  리서치 리포트
                </h3>
                {research?.isDemo ? <DemoBadge reason={DEMO_NOTICE} /> : <Badge variant="info">AI 초안</Badge>}
                {research?.generatedAt ? (
                  <span className="text-xs text-muted-foreground" data-testid="research-meta">
                    {makerLabel(research)} · {formatDateTime(research.generatedAt)}
                  </span>
                ) : null}
              </div>
              <div className="px-4 py-4 sm:px-5 sm:py-5">
                <ReportBody report={content.report} byNumber={byNumber} isDemo={Boolean(research?.isDemo)} />
              </div>
              <ApprovalCheck
                id="research-approve-report"
                label={APPROVAL_TEXT.report}
                checked={approval.report}
                approvedAt={approval.report ? (research?.approval.report ?? null) : null}
                disabled={readOnly}
                hint={approval.report ? null : "공개자료나 리포트를 고치면 승인이 풀려요."}
                onChange={(v) => setApproval("report", v)}
              />
            </section>
          ) : !generating ? (
            <EmptyState
              compact
              image={EMPTY_ART.transcript}
              title="아직 리포트가 없어요"
              description={
                state.mode === "demo"
                  ? "공개자료를 넣고 '리서치 리포트 만들기'를 누르면 자료 문장에 출처 번호를 붙여 틀을 만들어요."
                  : "공개자료를 넣고 '리서치 리포트 만들기'를 누르면 출처 번호가 붙은 리포트가 여기에 나와요."
              }
            />
          ) : null}

          <section aria-labelledby="research-questions-title" className="rounded-xl border bg-card" data-testid="research-questions">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 pt-4 sm:px-5">
              <h3 id="research-questions-title" className="min-w-40 flex-1 text-base font-semibold [word-break:keep-all]">
                질문지{" "}
                <span className="font-normal text-muted-foreground tabular" data-testid="research-adopted-count">
                  ({adopted.length}/{content.questions.length} 채택)
                </span>
              </h3>
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="outline" size="sm" onClick={() => ask("questions")} disabled={blocked || readOnly} loading={pendingTarget === "questions"} data-testid="research-make-questions">
                  {pendingTarget === "questions" ? null : <ListChecks />} 질문지 초안 만들기
                </Button>
                <Button variant="ghost" size="sm" onClick={addQuestion} disabled={readOnly} data-testid="research-add-question">
                  <Plus /> 질문 직접 추가
                </Button>
              </div>
            </div>
            <div className="px-3 py-4 sm:px-5">
              <QuestionsEditor questions={content.questions} byNumber={byNumber} readOnly={readOnly} onChange={onQuestions} focusId={focusId} />
            </div>
            <ApprovalCheck
              id="research-approve-questions"
              label={APPROVAL_TEXT.questions}
              checked={approval.questions}
              approvedAt={approval.questions ? (research?.approval.questions ?? null) : null}
              disabled={readOnly || !adopted.length}
              hint={!adopted.length ? "채택한 질문이 있어야 승인할 수 있어요." : approval.questions ? null : "질문을 고치거나 채택을 바꾸면 승인이 풀려요."}
              onChange={(v) => setApproval("questions", v)}
            />
            {/* 성과 기록 — 질문지 승인 아래 (홈 성과 기록에 평균으로 모인다) */}
            <div className="border-t px-4 py-4 sm:px-5" data-testid="research-work-minutes">
              <WorkMinutesField projectId={project.id} kind="research" />
            </div>
          </section>
        </div>
      </div>

      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={confirm === "questions" ? "질문지 초안을 다시 만들까요?" : "리서치 리포트를 다시 만들까요?"}
        description={
          confirm === "questions"
            ? "AI가 만든 질문이 새 초안으로 바뀌어요. 직접 추가한 질문은 그대로 있어요. 질문지 승인은 풀려요."
            : `지금 리포트와 AI가 만든 질문이 새 결과로 바뀌어요. 직접 넣은 공개자료와 직접 추가한 질문은 그대로 있어요${webOn ? "(웹 검색 결과는 새로 찾아요)" : ""}. 리포트·질문지 승인은 풀려요.`
        }
        confirmLabel="다시 만들기"
        loading={pendingTarget !== null}
        onConfirm={() => confirm && void run(confirm)}
      />
      <ConfirmDialog
        open={videoOpen}
        onOpenChange={setVideoOpen}
        title="화상 답변 질문지로 옮길까요?"
        description={
          adopted.length > MAX_VIDEO_QUESTIONS
            ? `채택한 질문 ${adopted.length}개 중 앞의 ${MAX_VIDEO_QUESTIONS}개로 ‘사전 리서치 질문지’를 새로 만들어요(화상 답변은 질문을 ${MAX_VIDEO_QUESTIONS}개까지 담아요). 질문마다 답변 시간은 ${VIDEO_LIMIT_SEC}초로 두고, 녹음 탭에서 고칠 수 있어요.`
            : `채택한 질문 ${adopted.length}개로 ‘사전 리서치 질문지’를 새로 만들어요. 질문마다 답변 시간은 ${VIDEO_LIMIT_SEC}초로 두고, 녹음 탭에서 고칠 수 있어요.`
        }
        confirmLabel="질문지 만들기"
        loading={videoPending}
        onConfirm={() => void toVideoAnswers()}
      />
      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="리서치·질문지를 지울까요?"
        description="리서치 입력·공개자료·리포트·질문지가 모두 지워져요. 출연자 정보와 자료조사 시간, 이미 만든 화상 답변 질문지와 내보낸 파일은 그대로 있어요."
        confirmLabel="지우기"
        destructive
        loading={remove.isPending}
        onConfirm={() =>
          remove.mutate(undefined, {
            onSuccess: () => {
              setDeleteOpen(false);
              toast.success("리서치·질문지를 지웠어요");
            },
            onError: (e) => toast.error(errorMessage(e)),
          })
        }
      />
    </div>
  );
}
