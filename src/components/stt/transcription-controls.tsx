"use client";

/**
 * [S12-F02 받아쓰기] 녹음 목록 한 줄(업로드가 끝난 녹음)에 붙는 받아쓰기 조각들.
 *  - useTranscriptionRow: 상태 계산과 행동(바로 시작·다시 시도·취소·전사문 열기·설정 대화상자)
 *  - TranscriptionChip: 받아쓰기 전 / 받아쓰기 완료 / 받아쓰기 실패 / 취소됨 (진행 중에는 칩 대신 진행 막대)
 *  - TranscriptionAction: 줄의 주요 행동 1개 (받아쓰기 시작 · 취소 · 다시 받아쓰기)
 *  - TranscriptionMenuItems: 더보기 메뉴 항목 (설정을 골라 받아쓰기 · 다시 받아쓰기)
 *  - TranscriptionBody: 진행률(받아쓰는 중이에요 · 40%) · 실패 사유와 다시 시도 · 미리보기 3줄
 *  - 브라우저 Whisper 실행(transformers.js Web Worker): 모델 내려받기 %, 받아쓰기 %, 탭을 닫으면 멈춘다는 안내
 *
 * TranscribeAllButton: 전사문이 없고 진행 중인 작업도 없는 준비된 녹음을 서버에서 한 번에 받아쓴다.
 */
import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowRight, Ban, CheckCircle2, CircleDashed, Play, RefreshCw, RotateCcw, Settings2, TriangleAlert, Wand2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress, Select, Skeleton } from "@/components/ui/controls";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenuItem } from "@/components/ui/menu";
import { Label } from "@/components/ui/input";
import { CapsuleBars } from "@/components/common/capsule-bars";
import { DemoBadge, ErrorNotice } from "@/components/common/status";
import { api } from "@/lib/client/api";
import { qk, useSystemStatus } from "@/lib/client/queries";
import { useWorkspaceNav } from "@/lib/client/workspace-nav";
import { formatBytes, formatTimestamp } from "@/lib/format";
import { STT_LANGUAGES, languageLabel, providerDisplayName, shortModelName } from "@/lib/stt/options";
import type { JobDTO, MediaDTO, ProjectDTO, SttProviderId, TranscriptDTO, TranscriptSummary } from "@/lib/types";
import { isRunActive, runProgress, useBrowserRun, useBrowserRuns, useWebGpuSupport, type BrowserRunState } from "./browser-runner";
import { loadChoice, resolveStartChoice } from "./prefs";
import { AdvancedSettings, StartTranscriptionDialog, methodLabel, type StartMode } from "./start-transcription-dialog";
import { invalidateTranscription, startMany, useCancelTranscription, useStartTranscription } from "./use-transcription";

const DEMO_NOTE = "데모 결과예요. 실제 받아쓰기가 아니에요.";

function useServerLabel(): string | undefined {
  const { data } = useSystemStatus();
  return data?.stt.providers.find((p) => p.id === "openai")?.label;
}

function summaryLine(t: TranscriptSummary, serverLabel: string | undefined): string {
  const parts = [`문장 ${t.segmentCount}개`];
  // 데모는 칩(데모) 한 곳에서만 알린다
  if (!t.isDemo) {
    parts.push(providerDisplayName(t.provider, { serverLabel }));
    const m = shortModelName(t.model);
    if (m) parts.push(m);
  }
  parts.push(languageLabel(t.language));
  if (!t.hasTimestamps) parts.push("시간 정보 없음");
  return parts.join(" · ");
}

/** 상태 전환(완료·실패·취소) 시 전사문·버전 기록·인터뷰 통계 캐시를 새로 고치고, 서버 받아쓰기 결과를 토스트로 알린다 */
function useInvalidateOnTransition(media: MediaDTO, projectId: string): void {
  const qc = useQueryClient();
  const key = `${media.transcription.job?.id ?? "-"}:${media.transcription.status}:${media.transcription.transcript?.version ?? 0}`;
  const prev = React.useRef({ key, status: media.transcription.status });
  React.useEffect(() => {
    if (prev.current.key === key) return;
    const before = prev.current.status;
    prev.current = { key, status: media.transcription.status };
    const s = media.transcription.status;
    if (s === "completed" || s === "failed" || s === "canceled") {
      void qc.invalidateQueries({ queryKey: qk.transcript(media.id) });
      invalidateTranscription(qc, projectId, media.id);
      // 브라우저 실행은 실행기가 직접 알린다
      const wasRunning = before === "queued" || before === "processing";
      if (wasRunning && media.transcription.job?.provider !== "browser") {
        if (s === "completed") toast.success("받아쓰기 완료", { description: `${media.originalName} · 전사문을 확인해 주세요` });
        else if (s === "failed") toast.error("받아쓰지 못했어요", { description: media.originalName });
      }
    }
  }, [key, media.id, media.originalName, media.transcription.job?.provider, media.transcription.status, projectId, qc]);
}

export type TranscriptionView = "local" | "local-done" | "foreign-browser" | "queued" | "processing" | "failed" | "canceled" | "completed" | "none";

/** 받아쓰기 상태와 행동 — 녹음 줄(MediaRow)이 칩·행동·메뉴·본문 자리에 나눠 그린다 */
export function useTranscriptionRow(media: MediaDTO, project: ProjectDTO) {
  const nav = useWorkspaceNav();
  const serverLabel = useServerLabel();
  const { data: status } = useSystemStatus();
  const run = useBrowserRun(media.id);
  const runs = useBrowserRuns();
  const gpu = useWebGpuSupport();
  const start = useStartTranscription(project.id);
  const cancel = useCancelTranscription(project.id);
  const [dialog, setDialog] = React.useState<StartMode | null>(null);
  useInvalidateOnTransition(media, project.id);

  const st = media.transcription;
  const job = st.job;
  const transcript = st.transcript;
  const localRun = run && isRunActive(run) ? run : undefined;
  // 브라우저 결과를 저장했지만 목록이 아직 새로 고쳐지지 않은 짧은 순간
  const localDone = Boolean(run && run.phase === "done" && st.status !== "completed");
  const view: TranscriptionView = localRun
    ? "local"
    : localDone
      ? "local-done"
      : (st.status === "processing" || st.status === "queued") && job?.provider === "browser"
        ? "foreign-browser"
        : st.status;
  const inProgress = view === "local" || view === "local-done" || view === "foreign-browser" || view === "queued" || view === "processing";
  const state = view === "local" ? "processing" : view === "local-done" ? "completed" : st.status;

  // 고르지 않고 바로 시작할 때의 방법 — 이 브라우저가 다른 녹음을 받아쓰는 중이면 기다린다
  const browserBusy = Object.values(runs).some((r) => isRunActive(r) && r.mediaId !== media.id);
  const quick = resolveStartChoice(status, null, { webgpuFp16: gpu.available && gpu.fp16 });
  const startBlocked = !quick ? "받아쓸 방법이 없어요. 설정을 확인해 주세요." : quick.provider === "browser" && browserBusy ? "다른 녹음을 이 브라우저에서 받아쓰는 중이에요." : null;

  const openEditor = () => nav.goTo({ tab: "editor", media: media.id, seg: null, t: null });

  const startNow = () => {
    const remembered = loadChoice(media.id) ?? loadChoice(`project:${project.id}`);
    const choice = resolveStartChoice(status, remembered, { webgpuFp16: gpu.available && gpu.fp16 });
    if (!choice) return;
    if (choice.provider === "browser" && browserBusy) {
      toast.error("다른 녹음을 이 브라우저에서 받아쓰는 중이에요", { description: "끝난 뒤 다시 시작할 수 있어요" });
      return;
    }
    start.mutate({ media, provider: choice.provider, language: choice.language, model: choice.model ?? null });
  };

  const retry = () => {
    // 같은 설정(마지막 선택)으로 다시 — 없으면 실패한 작업의 제공자·기본 언어
    const choice = loadChoice(media.id);
    const provider: SttProviderId = choice?.provider ?? (job?.provider as SttProviderId | undefined) ?? status?.stt.defaultProvider ?? "browser";
    const language = choice?.language ?? status?.stt.language ?? "ko";
    start.mutate({ media, provider, language, model: choice?.model ?? null });
  };

  const cancelNow = () => {
    if (localRun) cancel.mutate({ media, job: job ?? ({ id: localRun.jobId } as JobDTO), local: true });
    else if (job) cancel.mutate({ media, job, local: false });
  };

  return {
    media,
    project,
    serverLabel,
    view,
    state,
    inProgress,
    job,
    transcript,
    localRun,
    start,
    cancel,
    startBlocked,
    startNow,
    retry,
    cancelNow,
    openEditor,
    dialog,
    setDialog,
  };
}

export type TranscriptionRowState = ReturnType<typeof useTranscriptionRow>;

/** 줄의 상태 칩 — 진행 중에는 칩 대신 본문의 진행 막대가 상태를 보여 준다 */
export function TranscriptionChip({ t }: { t: TranscriptionRowState }) {
  const demo = t.transcript?.isDemo && (t.view === "completed" || t.view === "failed" || t.view === "canceled") ? <DemoBadge reason={DEMO_NOTE} /> : null;
  let chip: React.ReactNode = null;
  if (t.view === "none") {
    chip = (
      <Badge variant="outline">
        <CircleDashed /> 받아쓰기 전
      </Badge>
    );
  } else if (t.view === "completed") {
    chip = (
      <Badge variant="success">
        <CheckCircle2 /> 받아쓰기 완료
      </Badge>
    );
  } else if (t.view === "failed") {
    chip = (
      <Badge variant="danger">
        <AlertTriangle /> 받아쓰기 실패
      </Badge>
    );
  } else if (t.view === "canceled") {
    chip = (
      <Badge variant="neutral">
        <Ban /> 취소됨
      </Badge>
    );
  }
  if (!chip && !demo) return null;
  return (
    <>
      {chip}
      {demo}
    </>
  );
}

/** 줄의 주요 행동 1개 */
export function TranscriptionAction({ t }: { t: TranscriptionRowState }) {
  if (t.view === "none") {
    return (
      <Button size="sm" variant="secondary" onClick={t.startNow} loading={t.start.isPending} disabled={Boolean(t.startBlocked)} title={t.startBlocked ?? undefined} data-testid="transcribe-start">
        <Play /> 받아쓰기 시작
      </Button>
    );
  }
  if (t.view === "queued" || t.view === "processing" || t.view === "local" || t.view === "foreign-browser") {
    return (
      <Button size="sm" variant="outline" onClick={t.cancelNow} loading={t.cancel.isPending} disabled={t.localRun?.phase === "saving" || t.localRun?.phase === "done"}>
        <Ban /> 취소
      </Button>
    );
  }
  if (t.view === "canceled") {
    return t.transcript ? (
      <Button size="sm" variant="outline" onClick={() => t.setDialog("retranscribe")}>
        <Play /> 다시 받아쓰기
      </Button>
    ) : (
      <Button size="sm" variant="secondary" onClick={t.startNow} loading={t.start.isPending} disabled={Boolean(t.startBlocked)} title={t.startBlocked ?? undefined}>
        <Play /> 다시 받아쓰기
      </Button>
    );
  }
  return null;
}

/** 더보기 메뉴의 받아쓰기 항목 */
export function TranscriptionMenuItems({ t }: { t: TranscriptionRowState }) {
  if (t.view === "none" || t.view === "canceled") {
    return (
      <DropdownMenuItem onSelect={() => t.setDialog("start")} data-testid="transcribe-with-settings">
        <Settings2 /> 설정을 골라 받아쓰기
      </DropdownMenuItem>
    );
  }
  if (t.view === "completed") {
    return (
      <DropdownMenuItem onSelect={() => t.setDialog("retranscribe")}>
        <RefreshCw /> 다시 받아쓰기
      </DropdownMenuItem>
    );
  }
  if (t.view === "failed") {
    return (
      <DropdownMenuItem onSelect={() => t.setDialog("retry")}>
        <Settings2 /> 설정을 바꿔 다시 받아쓰기
      </DropdownMenuItem>
    );
  }
  return null;
}

export function TranscriptionDialogHost({ t }: { t: TranscriptionRowState }) {
  return (
    <StartTranscriptionDialog
      open={t.dialog !== null}
      onOpenChange={(o) => t.setDialog(o ? (t.dialog ?? "start") : null)}
      media={t.media}
      project={t.project}
      mode={t.dialog ?? "start"}
    />
  );
}

function EditorLink({ onOpen, label = "전사문에서 보기" }: { onOpen: () => void; label?: string }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="inline-flex min-h-9 items-center gap-1 text-sm font-medium text-primary underline-offset-4 hover:underline"
      data-testid="open-editor"
    >
      {label} <ArrowRight className="size-4 stroke-[1.75]" aria-hidden />
    </button>
  );
}

/** 줄 아래 본문 — 진행률 · 실패 사유 · 취소 안내 · 미리보기 */
export function TranscriptionBody({ t }: { t: TranscriptionRowState }) {
  const { view, job, transcript } = t;
  if (view === "queued" || view === "processing") return <ServerProgress job={job} queued={view === "queued"} />;
  if (view === "local" && t.localRun) return <BrowserProgress run={t.localRun} />;
  if (view === "local-done") {
    return (
      <div className="grid gap-1.5">
        <p className="flex items-center gap-2 text-sm font-medium">
          <CapsuleBars live size="xs" className="text-primary" /> 받아쓰기를 마무리하는 중이에요
        </p>
        <Progress value={100} />
      </div>
    );
  }
  if (view === "foreign-browser") {
    const pct = Math.round((job?.progress ?? 0) * 100);
    return (
      <div className="grid gap-1.5" role="note">
        <p className="flex items-center gap-2 text-sm font-medium">
          <CapsuleBars live size="xs" className="text-primary" />
          <span>
            다른 탭이나 기기의 브라우저에서 받아쓰는 중이에요{pct > 0 ? <span className="tabular"> · {pct}%</span> : null}
          </span>
        </p>
        <Progress value={pct} indeterminate={pct === 0} />
        <p className="text-xs text-muted-foreground">
          그 탭이 닫혔다면 2분 안에 실패로 바뀌어요. 지금 취소하고 다시 시작할 수도 있어요.
          {job?.stage ? <span data-testid="transcription-stage"> · {job.stage}</span> : null}
        </p>
      </div>
    );
  }
  if (view === "failed") {
    return (
      <div className="grid gap-1.5">
        <ErrorNotice
          title="받아쓰지 못했어요"
          error={job?.error ?? { code: "STT_FAILED", message: "원인을 알 수 없어요." }}
          action={
            <Button size="xs" variant="outline" onClick={t.retry} loading={t.start.isPending} data-testid="transcribe-retry">
              <RotateCcw /> 다시 시도
            </Button>
          }
        />
        {transcript ? (
          <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
            <span>
              이전 전사문(문장 <span className="tabular">{transcript.segmentCount}</span>개)은 그대로 있어요.
            </span>
            <EditorLink onOpen={t.openEditor} />
          </p>
        ) : null}
      </div>
    );
  }
  if (view === "canceled") {
    return (
      <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
        <span>
          받아쓰기를 취소했어요.
          {transcript ? (
            <>
              {" "}
              이전 전사문(문장 <span className="tabular">{transcript.segmentCount}</span>개)은 그대로 있어요.
            </>
          ) : null}
        </span>
        {transcript ? <EditorLink onOpen={t.openEditor} /> : null}
      </p>
    );
  }
  if (view === "completed" && transcript) {
    return (
      <div className="grid gap-1">
        <TranscriptPreview mediaId={t.media.id} summary={transcript} />
        <div className="flex flex-wrap items-center justify-between gap-x-3">
          <span className="tabular text-xs text-subtle-foreground" data-testid="transcript-summary">
            {summaryLine(transcript, t.serverLabel)}
          </span>
          <EditorLink onOpen={t.openEditor} />
        </div>
      </div>
    );
  }
  return null;
}

function ServerProgress({ job, queued }: { job: JobDTO | null; queued: boolean }) {
  const pct = Math.round((job?.progress ?? 0) * 100);
  return (
    <div className="grid gap-1.5" data-testid="transcription-progress">
      <p className="flex items-center gap-2 text-sm font-medium" role="status">
        {queued ? <CapsuleBars size="xs" className="text-subtle-foreground" /> : <CapsuleBars live size="xs" className="text-primary" />}
        {queued ? (
          "받아쓰기 차례를 기다리는 중이에요"
        ) : (
          <span>
            받아쓰는 중이에요{pct > 0 ? <span className="tabular"> · {pct}%</span> : null}
          </span>
        )}
      </p>
      <div role="group" aria-label="받아쓰기 진행률">
        <Progress value={pct} indeterminate={queued || pct === 0} />
      </div>
      <p className="text-xs text-muted-foreground">
        다른 화면으로 가도 계속돼요
        {job?.stage ? <span data-testid="transcription-stage"> · {job.stage}</span> : null}
        {job && job.attempts > 1 ? (
          <span className="tabular">
            {" "}
            · {job.attempts}/{job.maxAttempts}번째 시도
          </span>
        ) : null}
      </p>
    </div>
  );
}

function BrowserProgress({ run }: { run: BrowserRunState }) {
  const overall = Math.round(runProgress(run) * 100);
  const dl = run.download;
  const dlPct = dl ? Math.round(dl.progress * 100) : run.phase === "transcribing" || run.phase === "saving" || run.phase === "done" ? 100 : 0;
  const tr = run.transcribe;
  const trPct = tr && tr.total ? Math.round((tr.done / tr.total) * 100) : run.phase === "saving" || run.phase === "done" ? 100 : 0;
  const phaseText =
    run.phase === "fetching"
      ? "녹음을 불러오는 중이에요"
      : run.phase === "decoding"
        ? "소리를 읽는 중이에요"
        : run.phase === "loading-model"
          ? dl && dl.progress < 1
            ? "받아쓰기 모델을 내려받는 중이에요"
            : "받아쓰기 모델을 준비하는 중이에요"
          : run.phase === "transcribing"
            ? "받아쓰는 중이에요"
            : run.phase === "saving"
              ? "결과를 저장하는 중이에요"
              : "완료";
  return (
    <div className="grid gap-1.5" data-testid="browser-progress">
      <p className="flex items-center gap-2 text-sm font-medium" role="status">
        <CapsuleBars live size="xs" className="text-primary" />
        <span>
          받아쓰는 중이에요<span className="tabular"> · {overall}%</span>
        </span>
      </p>
      <div role="group" aria-label="받아쓰기 진행률">
        <Progress value={overall} />
      </div>
      <p className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
        <span data-testid="transcription-stage">
          {phaseText}
          {run.audioSeconds ? <span className="tabular"> · 녹음 {formatTimestamp(run.audioSeconds * 1000)}</span> : null}
        </span>
        <span>
          모델 {run.modelCached ? "(저장된 모델) " : ""}
          <span className="tabular" data-testid="browser-download-pct">
            {dlPct}%{dl && dl.total ? ` · ${formatBytes(dl.loaded)} / ${formatBytes(dl.total)}` : ""}
          </span>
        </span>
        <span>
          받아쓰기{" "}
          <span className="tabular" data-testid="browser-transcribe-pct">
            {trPct}%{tr ? ` · ${tr.done}/${tr.total} 부분` : ""}
          </span>
        </span>
      </p>
      {run.partialText ? (
        <p className="line-clamp-2 text-sm text-muted-foreground" role="status">
          “{run.partialText}”
        </p>
      ) : null}
      <p className="flex items-center gap-1.5 text-xs font-medium text-warning" role="status">
        <TriangleAlert className="size-3.5 shrink-0 stroke-[1.75]" aria-hidden /> 다른 화면으로 가도 계속돼요. 이 브라우저에서 받아쓰는 중이라 탭을 닫으면 멈춰요.
      </p>
    </div>
  );
}

/** 받아쓰기 결과 첫 3문장 — 시간 · 화자 · 글을 조용하게 */
function TranscriptPreview({ mediaId, summary }: { mediaId: string; summary: TranscriptSummary }) {
  const { data, isLoading, error } = useQuery({
    queryKey: [...qk.transcript(mediaId), "preview", summary.version],
    queryFn: () => api<{ transcript: TranscriptDTO | null }>(`/api/media/${mediaId}/transcript`).then((r) => r.transcript),
    staleTime: 60_000,
  });
  if (isLoading) {
    return (
      <div className="grid gap-1.5 py-0.5">
        <Skeleton className="h-4 w-11/12" />
        <Skeleton className="h-4 w-4/5" />
        <Skeleton className="h-4 w-2/3" />
      </div>
    );
  }
  if (error || !data) return null;
  const first = data.segments.slice(0, 3);
  return (
    <ol className="grid gap-1" data-testid="transcript-preview">
      {first.map((s) => (
        <li key={s.id} className="grid grid-cols-[3rem_minmax(0,1fr)] items-baseline gap-x-2 text-sm">
          <span className="tabular text-xs text-subtle-foreground">{data.hasTimestamps ? formatTimestamp(s.startMs) : `#${s.idx + 1}`}</span>
          <p className="line-clamp-2 text-muted-foreground sm:line-clamp-1">
            {s.speaker ? <span className="mr-1.5 font-medium text-foreground">{s.speaker}</span> : null}
            {s.text}
          </p>
        </li>
      ))}
    </ol>
  );
}

/** 받아쓰기 전인 준비된 녹음을 서버에서 한 번에 받아쓰기 */
export function TranscribeAllButton({ project, media }: { project: ProjectDTO; media: MediaDTO[] }) {
  const qc = useQueryClient();
  const { data: status } = useSystemStatus();
  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [providerOverride, setProvider] = React.useState<SttProviderId | null>(null);
  const [languageOverride, setLanguage] = React.useState<string | null>(null);

  const eligible = media.filter(
    (m) => m.status === "ready" && m.hasAudio && !m.transcription.transcript && m.transcription.status !== "queued" && m.transcription.status !== "processing",
  );
  const serverProviders = (status?.stt.providers ?? []).filter((p) => p.runsIn === "server" && p.configured);
  // 하나뿐이면 그 줄의 '받아쓰기 시작'과 같은 일 — 버튼을 겹쳐 두지 않는다
  if (eligible.length < 2 || !serverProviders.length) return null;

  const defaultProvider = serverProviders.find((p) => p.id === status?.stt.defaultProvider)?.id ?? serverProviders.find((p) => !p.demo)?.id ?? serverProviders[0]!.id;
  const provider = providerOverride ?? defaultProvider;
  const language = languageOverride ?? status?.stt.language ?? "ko";
  const selected = serverProviders.find((p) => p.id === provider);

  const run = async () => {
    setBusy(true);
    try {
      const r = await startMany(eligible.map((m) => ({ media: m, provider, language })));
      if (r.ok) toast.success(`녹음 ${r.ok}개 받아쓰기를 시작했어요`);
      for (const f of r.failed) toast.error(`${f.name}: ${f.message}`);
      setOpen(false);
    } finally {
      setBusy(false);
      invalidateTranscription(qc, project.id);
    }
  };

  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)} data-testid="transcribe-all">
        <Wand2 /> 받아쓰기 전 녹음 모두 받아쓰기 <span className="tabular">({eligible.length})</span>
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>녹음 {eligible.length}개를 받아쓸까요?</DialogTitle>
            <DialogDescription>받아쓰기 전인 녹음을 서버에서 차례로 받아써요.</DialogDescription>
          </DialogHeader>
          <ul className="grid max-h-40 gap-1 overflow-y-auto border-y py-2 text-sm text-muted-foreground">
            {eligible.map((m) => (
              <li key={m.id} className="truncate" title={m.originalName}>
                {m.originalName}
              </li>
            ))}
          </ul>
          <AdvancedSettings summary={`${selected?.demo ? "데모" : methodLabel(provider)} · ${languageLabel(language)}`}>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <Label htmlFor="transcribe-all-provider">방법</Label>
                <Select
                  id="transcribe-all-provider"
                  aria-label="한꺼번에 받아쓰기 방법"
                  value={provider}
                  onValueChange={(v) => setProvider(v as SttProviderId)}
                  options={serverProviders.map((p) => ({ value: p.id, label: p.demo ? `${p.label} (데모)` : p.label, description: p.model ?? undefined }))}
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="transcribe-all-language">언어</Label>
                <Select id="transcribe-all-language" aria-label="한꺼번에 받아쓰기 언어" value={language} onValueChange={setLanguage} options={STT_LANGUAGES.map((l) => ({ value: l.value, label: l.label }))} />
              </div>
            </div>
            {project.glossary ? <p className="text-sm text-muted-foreground">용어 힌트를 함께 보내요: {project.glossary.slice(0, 120)}</p> : null}
          </AdvancedSettings>
          {selected?.demo ? (
            <p className="flex items-center gap-2 text-sm text-demo">
              <DemoBadge /> {DEMO_NOTE}
            </p>
          ) : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              취소
            </Button>
            <Button onClick={() => void run()} loading={busy} data-testid="transcribe-all-confirm">
              <span className="tabular">{eligible.length}</span>개 받아쓰기 시작
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
