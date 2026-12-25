"use client";

/**
 * ④ 원고·전달 — 정리 탭 왼쪽 열, 정리 아래.
 * 사전 인터뷰(질문지·답변·전사문·정리)로 촬영 대본과 인터뷰 기사 초안을 만들고, 담당자가 직접 고치거나
 * 피드백으로 다듬은 뒤 승인하고 출연자·채널에 보낸다.
 *
 * 화면: 머리(제목 · 상태 칩 · 원고 다시 만들기) → 원고 카드(촬영 대본 / 기사 초안 세그먼트 탭, 자동 저장)
 *      → 내 피드백 → 승인 체크 → 전달 → 전달 기록.
 * 채운 보라 버튼은 원고가 없을 때의 '원고 만들기' 하나뿐(정리가 아직 없으면 그것도 outline).
 */
import * as React from "react";
import Image from "next/image";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, CircleDashed, FlaskConical, RefreshCw, RotateCcw, X } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox, Skeleton, Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/controls";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Field, Textarea } from "@/components/ui/input";
import { CapsuleBars } from "@/components/common/capsule-bars";
import { DemoBadge, ErrorNotice } from "@/components/common/status";
import { ProcessingVisual } from "@/components/common/processing-visual";
import { useNow } from "@/components/drafts/use-now";
import { toErrorInfo, useDraft } from "@/components/drafts/use-drafts";
import { errorMessage } from "@/lib/client/api";
import { useCancelJob } from "@/lib/client/queries";
import { EMPTY_ART } from "@/lib/brand";
import { hasAnyContent } from "@/lib/ai/shared";
import { countHumanEdits } from "@/lib/script/edits";
import { FEEDBACK_MAX_CHARS, SCRIPT_LABEL, SCRIPT_MAX_CHARS } from "@/lib/script/shared";
import { formatDateTime, formatTimestamp } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { ProjectDTO, ScriptChecks, ScriptDTO, ScriptInputItem, ScriptResponse } from "@/lib/types";
import { DeliveryCard, DeliveryLogCard } from "./delivery-card";
import {
  clearScriptEdits,
  editScriptField,
  overwriteScriptEdits,
  retryScriptSave,
  useApproveScript,
  useGenerateScript,
  useLocalScriptEdits,
  useScript,
  useScriptFeedback,
  type LocalScriptEdits,
  type ScriptFields,
} from "./use-script";

const HEAD_TEXT = "사전 인터뷰를 바탕으로 촬영 대본과 인터뷰 기사 초안을 만들고, 피드백으로 다듬은 뒤 출연자와 채널에 보내요.";

/** 화면에 보이는 만든 곳 이름 (정리와 같은 말) */
function makerLabel(provider: string | null, isDemo: boolean): string {
  if (isDemo || provider === "demo") return "데모 뼈대";
  if (provider === "anthropic") return "Claude";
  return provider ?? "AI";
}

/** 지금 보이는 값 = 저장 전 수정(있으면) 또는 서버 값 */
export function viewFields(script: ScriptDTO, local: LocalScriptEdits | undefined): ScriptFields {
  const f = local && local.scriptId === script.id ? local.fields : {};
  return {
    shootingScript: f.shootingScript ?? script.shootingScript,
    article: f.article ?? script.article,
    feedback: f.feedback ?? script.feedback,
    deliveryNote: f.deliveryNote ?? script.deliveryNote,
    recipients: f.recipients ?? script.recipients,
  };
}

export function ScriptPanel({ project }: { project: ProjectDTO }) {
  const scriptQ = useScript(project.id);
  const draftQ = useDraft(project.id);
  const generate = useGenerateScript(project.id);

  if (scriptQ.isLoading) {
    return (
      <section className="grid gap-3" aria-busy="true" aria-label="원고 불러오는 중" data-testid="script-panel">
        <Skeleton className="h-8 w-40" />
        <Skeleton className="h-40 rounded-xl" />
      </section>
    );
  }
  if (scriptQ.error || !scriptQ.data) {
    return (
      <section className="grid gap-3" data-testid="script-panel">
        <ScriptHeader />
        <ErrorNotice title="원고를 불러오지 못했어요" error={toErrorInfo(scriptQ.error)} />
      </section>
    );
  }

  const data = scriptQ.data;
  const script = data.script;
  // 정리 카드에 '정리 만들기'(보라)가 보이는 동안에는 원고 만들기를 outline 으로 둔다(한 화면에 보라 버튼 하나)
  const draft = draftQ.data?.draft ?? null;
  const draftReady = Boolean(draft && (draft.status === "generating" || hasAnyContent(draft.content)));
  const firstRun = Boolean(script && script.status === "generating" && !script.shootingScript && !script.article);

  if (!script || (script.status !== "generating" && !script.shootingScript && !script.article)) {
    return (
      <section className="grid gap-3" data-testid="script-panel" aria-labelledby="script-title">
        <ScriptHeader />
        <GenerateScriptCard
          data={data}
          primary={draftReady}
          pending={generate.isPending}
          failure={script?.status === "failed" ? script.error : null}
          onGenerate={() => generate.mutate(undefined, { onError: (e) => toast.error(errorMessage(e)) })}
        />
      </section>
    );
  }

  return <ScriptWorkspace key={script.id} project={project} data={data} script={script} firstRun={firstRun} />;
}

function ScriptHeader({ children }: { children?: React.ReactNode }) {
  return (
    <>
      <header className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-1" data-testid="script-header">
        <h2 id="script-title" className="text-lg font-semibold">
          원고·전달
        </h2>
        {children}
      </header>
      <p className="-mt-1 max-w-[64ch] text-sm text-muted-foreground">{HEAD_TEXT}</p>
    </>
  );
}

/** 원고에 쓰는 자료 — 있는 것은 성공 체크, 없는 것은 '아직 없어요' */
function InputsList({ inputs }: { inputs: ScriptInputItem[] }) {
  return (
    <ul className="grid gap-x-6 gap-y-0.5 sm:grid-cols-2" data-testid="script-inputs" aria-label="원고에 쓰는 자료">
      {inputs.map((i) => (
        <li key={i.key} data-key={i.key} data-ready={i.ready ? "true" : "false"} className="flex min-h-8 min-w-0 items-center gap-2 text-sm">
          {i.ready ? <CheckCircle2 className="size-4 shrink-0 text-success" aria-hidden /> : <CircleDashed className="size-4 shrink-0 text-subtle-foreground" aria-hidden />}
          <span className="shrink-0 font-medium">{i.label}</span>
          <span className={cn("ml-auto min-w-0 truncate text-right tabular", i.ready ? "text-muted-foreground" : "text-subtle-foreground")}>{i.detail}</span>
        </li>
      ))}
    </ul>
  );
}

/** 아직 원고가 없을 때 — 자료 목록과 '원고 만들기' */
function GenerateScriptCard({
  data,
  primary,
  pending,
  failure,
  onGenerate,
}: {
  data: ScriptResponse;
  primary: boolean;
  pending: boolean;
  failure: ScriptDTO["error"];
  onGenerate: () => void;
}) {
  const anyInput = data.inputs.some((i) => i.ready && i.key !== "guest" && i.key !== "channel");
  const retry = Boolean(failure && failure.code !== "CANCELED");
  return (
    <section className="grid gap-5 rounded-xl border bg-card p-5 sm:p-6" data-testid="script-generate-card" aria-labelledby="script-generate-title">
      <div className="flex items-start gap-5">
        <div className="relative hidden h-24 w-36 shrink-0 overflow-hidden rounded-lg bg-muted sm:block">
          <Image src={EMPTY_ART.export} alt="" fill sizes="144px" className="object-cover" />
        </div>
        <div className="grid gap-1.5">
          <h3 id="script-generate-title" className="text-lg font-semibold">
            {retry ? "원고를 만들지 못했어요" : "원고를 아직 만들지 않았어요"}
          </h3>
          <p className="max-w-[56ch] text-sm text-muted-foreground">아래 자료로 촬영 대본과 인터뷰 기사 초안을 만들어요. 원문에서 찾지 못한 인용은 따옴표를 빼고 ‘확인 필요’를 붙여요.</p>
        </div>
      </div>
      <InputsList inputs={data.inputs} />
      {failure ? (
        failure.code === "CANCELED" ? (
          <p role="status" className="text-sm text-muted-foreground" data-error-code="CANCELED">
            만들기를 취소했어요. 언제든 다시 만들 수 있어요.
          </p>
        ) : (
          <ErrorNotice error={failure} />
        )
      ) : null}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button variant={primary ? "default" : "outline"} onClick={onGenerate} disabled={!anyInput} loading={pending} data-testid="script-generate">
          {retry ? "원고 다시 만들기" : "원고 만들기"}
        </Button>
        {!anyInput ? (
          <span className="text-sm text-muted-foreground">질문지·사전 인터뷰 답변·전사문 중 하나가 있으면 만들 수 있어요</span>
        ) : data.demoMode ? (
          <span className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground" data-testid="script-demo-mode">
            <DemoBadge reason="AI 연결 전에는 질문지와 실제 답변으로 뼈대만 만들어요. 인용을 지어내지 않아요." />
            <span>AI 연결 전이라 뼈대만 만들어요</span>
          </span>
        ) : null}
      </div>
    </section>
  );
}

function stageText(job: ScriptDTO["job"], demo: boolean): string {
  if (!job || job.status === "queued") return job?.stage?.includes("재시도") ? "잠시 뒤 다시 시도해요" : "차례를 기다리는 중이에요";
  const p = job.progress ?? 0;
  if (p < 0.15) return "자료를 모으는 중이에요";
  if (p < 0.9) return demo ? "뼈대를 만드는 중이에요" : "AI가 원고를 쓰는 중이에요";
  return "인용을 원문과 맞춰 보는 중이에요";
}

/** 만드는 중 — 정리의 '정리하는 중' 카드와 같은 모양 */
function ScriptGeneratingCard({ script, demo, canceling, onCancel }: { script: ScriptDTO; demo: boolean; canceling: boolean; onCancel: (jobId: string) => void }) {
  const job = script.job;
  const now = useNow();
  const elapsed = job?.startedAt && now > job.startedAt ? now - job.startedAt : null;
  const pct = job && job.status === "processing" && job.progress ? Math.round(job.progress * 100) : null;
  const feedback = script.checks.lastMode === "feedback" || job?.stage?.includes("피드백");
  return (
    <section className="enter flex flex-col gap-4 rounded-xl border bg-card p-4 sm:flex-row sm:items-center sm:p-5" role="status" data-testid="script-generating">
      <ProcessingVisual className="h-20 w-full shrink-0 sm:h-16 sm:w-28" label="원고를 쓰는 중" />
      <div className="grid min-w-0 flex-1 gap-1">
        <p className="text-base font-semibold">
          {feedback ? "피드백을 반영하는 중이에요" : "원고를 쓰는 중이에요"}
          {pct ? <span className="tabular"> · {pct}%</span> : null}
        </p>
        <p className="text-sm text-muted-foreground">
          {stageText(job, demo)}
          {elapsed !== null ? <span className="tabular"> · {formatTimestamp(elapsed)} 지남</span> : null}
        </p>
        <p className="text-xs text-subtle-foreground">다른 화면으로 가도 계속돼요</p>
      </div>
      {job && (job.status === "queued" || job.status === "processing") ? (
        <Button variant="outline" size="sm" onClick={() => onCancel(job.id)} loading={canceling} className="self-start sm:self-center">
          {canceling ? null : <X />} 원고 만들기 취소
        </Button>
      ) : null}
    </section>
  );
}

/** 저장 상태 한 줄 — 정리 저장 막대의 '평소' 모양 */
function SaveLine({ local, version, onRetry }: { local: LocalScriptEdits | undefined; version: number; onRetry: () => void }) {
  const state = local?.state ?? "idle";
  if (local?.conflict) return null;
  return (
    <p className="flex min-h-8 items-center gap-1.5 text-sm text-muted-foreground" role="status" data-testid="script-save-state" data-state={state}>
      {state === "saving" ? (
        <>
          <CapsuleBars live size="xs" /> 저장하는 중
        </>
      ) : state === "pending" ? (
        <>
          <span className="size-2 shrink-0 rounded-full bg-warning" aria-hidden /> 고친 내용을 곧 저장해요
        </>
      ) : state === "error" ? (
        <>
          <AlertTriangle className="size-4 shrink-0 text-destructive" aria-hidden />
          <span className="text-destructive">저장하지 못했어요</span>
          <Button variant="ghost" size="xs" onClick={onRetry}>
            다시 시도
          </Button>
        </>
      ) : (
        <>
          <CheckCircle2 className="size-4 shrink-0 text-success" aria-hidden />
          <span>
            모든 변경 저장됨 · <span className="tabular">v{version}</span>
          </span>
        </>
      )}
    </p>
  );
}

/** 마지막 AI 작업의 확인 결과 — 확인 필요 인용 · 되돌린 줄 · 되돌리지 못한 줄 */
function ChecksNotice({ checks }: { checks: ScriptChecks }) {
  const { unverifiedQuotes: unverified, restoredLines: restored, unrestoredLines: unrestored } = checks;
  if (!unverified.length && !restored.length && !unrestored.length && !checks.changeSummary && !checks.basedOnDemo) return null;
  return (
    <div className="grid gap-2" data-testid="script-checks">
      {checks.changeSummary ? (
        <p className="text-sm text-muted-foreground" data-testid="script-change-summary">
          <span className="font-medium text-foreground">피드백 반영</span> · {checks.changeSummary}
        </p>
      ) : null}
      {unverified.length ? (
        <div role="note" className="grid gap-1.5 rounded-lg border border-warning/35 bg-warning-soft px-3.5 py-2.5 text-sm" data-testid="script-unverified">
          <p className="flex items-start gap-2 font-medium text-warning">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>
              원문에서 찾지 못한 인용 <span className="tabular">{unverified.length}</span>개는 따옴표를 빼고 ‘확인 필요’를 붙였어요
            </span>
          </p>
          <ul className="grid gap-1 pl-6 text-foreground">
            {unverified.slice(0, 6).map((q, i) => (
              <li key={i} className="line-clamp-2">
                {q}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {unrestored.length ? (
        <div role="note" className="grid gap-1.5 rounded-lg border border-warning/35 bg-warning-soft px-3.5 py-2.5 text-sm" data-testid="script-unrestored">
          <p className="flex items-start gap-2 font-medium text-warning">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>
              직접 고친 줄 <span className="tabular">{unrestored.length}</span>개는 새 원고에서 자리를 찾지 못했어요. 원고에서 확인해 주세요
            </span>
          </p>
          <ul className="grid gap-1 pl-6 text-foreground">
            {unrestored.slice(0, 6).map((q, i) => (
              <li key={i} className="line-clamp-2">
                {q}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {restored.length ? (
        <p className="flex items-start gap-2 text-sm text-muted-foreground" data-testid="script-restored">
          <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
          <span>
            AI가 바꾼 줄 중 직접 고친 <span className="tabular">{restored.length}</span>줄은 고친 대로 되돌렸어요
          </span>
        </p>
      ) : null}
      {checks.basedOnDemo ? (
        <p className="flex items-start gap-2 text-sm text-muted-foreground">
          <FlaskConical className="mt-0.5 size-4 shrink-0 text-demo" aria-hidden />
          <span>데모 받아쓰기를 근거로 만든 원고예요. 실제 인터뷰 내용과 달라요.</span>
        </p>
      ) : null}
    </div>
  );
}

function ScriptWorkspace({ project, data, script, firstRun }: { project: ProjectDTO; data: ScriptResponse; script: ScriptDTO; firstRun: boolean }) {
  const qc = useQueryClient();
  const local = useLocalScriptEdits(project.id);
  const generate = useGenerateScript(project.id);
  const feedbackM = useScriptFeedback(project.id);
  const approve = useApproveScript(project.id);
  const cancel = useCancelJob();
  const [tab, setTab] = React.useState<"shooting" | "article">("shooting");
  const [confirmRegen, setConfirmRegen] = React.useState(false);

  const mine = local && local.scriptId === script.id ? local : undefined;
  const view = viewFields(script, mine);
  const generating = script.status === "generating";
  const textDirty = Boolean(mine && (("shootingScript" in mine.fields && mine.fields.shootingScript !== script.shootingScript) || ("article" in mine.fields && mine.fields.article !== script.article)));
  const pendingSave = Boolean(mine && (mine.state === "pending" || mine.state === "saving"));
  // 누르는 즉시 체크가 바뀌도록(저장은 뒤따른다) — 끝나면 서버 값으로 돌아간다
  const [optimistic, setOptimistic] = React.useState<boolean | null>(null);
  const approved = optimistic ?? (script.approvedAt !== null && !textDirty);
  const humanEdits = countHumanEdits(script.generatedShootingScript, view.shootingScript) + countHumanEdits(script.generatedArticle, view.article);
  const feedbackText = view.feedback.trim();
  const demo = data.demoMode;

  // 저장 전 수정이 있으면 새로고침·창 닫기 전에 경고
  React.useEffect(() => {
    if (!pendingSave) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [pendingSave]);

  const edit = <K extends keyof ScriptFields>(key: K, value: ScriptFields[K]) => editScriptField(qc, project.id, script, key, value);

  const startRegenerate = () => {
    setConfirmRegen(false);
    generate.mutate(undefined, {
      onSuccess: () => toast.success("원고를 다시 만들기 시작했어요"),
      onError: (e) => toast.error(errorMessage(e)),
    });
  };
  const askRegenerate = () => {
    if (humanEdits > 0) setConfirmRegen(true);
    else startRegenerate();
  };

  const sendFeedback = () => {
    if (!feedbackText) return;
    feedbackM.mutate(feedbackText, {
      onSuccess: () => toast.success("피드백을 반영하기 시작했어요"),
      onError: (e) => toast.error(errorMessage(e)),
    });
  };

  const setApproved = (value: boolean) => {
    setOptimistic(value);
    approve.mutate(value, {
      onSuccess: () => toast.success(value ? "원고를 승인했어요" : "승인을 풀었어요"),
      onError: (e) => toast.error(errorMessage(e)),
      onSettled: () => setOptimistic(null),
    });
  };

  const sources = data.inputs.filter((i) => i.ready && i.key !== "guest" && i.key !== "channel").map((i) => `${i.label} ${i.detail}`);

  return (
    <section className="grid grid-cols-1 gap-3" data-testid="script-panel" aria-labelledby="script-title">
      <ScriptHeader>
        {generating ? (
          <Badge variant="info">
            <CapsuleBars live size="xs" /> 원고 쓰는 중
          </Badge>
        ) : script.status === "failed" ? (
          <Badge variant="danger">
            <AlertTriangle /> 다시 만들지 못함
          </Badge>
        ) : approved ? (
          <Badge variant="success" data-testid="script-approved-chip">
            <CheckCircle2 /> 승인함
          </Badge>
        ) : (
          <Badge variant="info" dot>
            확인 전
          </Badge>
        )}
        {script.isDemo ? <DemoBadge label="데모 뼈대" reason="AI 연결 전이라 질문지와 실제 답변으로 뼈대만 만들었어요. 실제 AI 원고가 아니에요." /> : null}
        <Button variant="outline" size="sm" className="ml-auto" onClick={askRegenerate} disabled={generating || pendingSave} loading={generate.isPending} data-testid="script-regenerate">
          {generate.isPending ? null : <RefreshCw />} 원고 다시 만들기
        </Button>
      </ScriptHeader>

      {generating ? <ScriptGeneratingCard script={script} demo={demo} canceling={cancel.isPending} onCancel={(jobId) => cancel.mutate(jobId, { onError: (e) => toast.error(errorMessage(e)) })} /> : null}

      {script.status === "failed" && script.error ? (
        script.error.code === "CANCELED" ? (
          <p role="status" className="text-sm text-muted-foreground" data-error-code="CANCELED">
            다시 만들기를 취소했어요. 이전 원고는 그대로 있어요.
          </p>
        ) : (
          <ErrorNotice
            title="원고를 다시 만들지 못했어요. 이전 원고는 그대로 있어요"
            error={script.error}
            action={
              <Button size="xs" variant="outline" loading={generate.isPending} onClick={startRegenerate}>
                {generate.isPending ? null : <RotateCcw />} 다시 시도
              </Button>
            }
          />
        )
      ) : null}

      {mine?.conflict ? (
        <div role="alert" className="grid gap-2 rounded-lg border border-warning/35 bg-warning-soft px-3.5 py-3 text-sm" data-testid="script-conflict">
          <p className="font-semibold text-warning">다른 곳에서 원고를 먼저 저장했어요</p>
          <p className="text-foreground">새 내용을 불러오면 지금 고친 내용이 사라지고, 덮어쓰면 다른 곳에서 바꾼 내용이 사라져요.</p>
          <div className="flex flex-wrap gap-2">
            <Button size="xs" variant="outline" onClick={() => clearScriptEdits(project.id)}>
              새 내용 불러오기
            </Button>
            <Button size="xs" variant="outline" onClick={() => void overwriteScriptEdits(qc, project.id).catch((e: unknown) => toast.error(errorMessage(e)))}>
              내 수정으로 덮어쓰기
            </Button>
          </div>
        </div>
      ) : null}

      {firstRun ? null : (
        <>
          <section className="rounded-xl border bg-card" data-testid="script-editor" aria-label="원고">
            <Tabs value={tab} onValueChange={(v) => setTab(v as "shooting" | "article")}>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 pb-3 pt-4 sm:px-5">
                <TabsList aria-label="원고 종류">
                  <TabsTrigger value="shooting" data-testid="script-tab-shooting">
                    {SCRIPT_LABEL.shooting}
                  </TabsTrigger>
                  <TabsTrigger value="article" data-testid="script-tab-article">
                    기사 초안
                  </TabsTrigger>
                </TabsList>
                <div className="ml-auto">
                  <SaveLine local={mine} version={script.version} onRetry={() => retryScriptSave(qc, project.id)} />
                </div>
              </div>
              <TabsContent value="shooting" className="px-4 pb-4 sm:px-5">
                <Textarea
                  aria-label={SCRIPT_LABEL.shooting}
                  data-testid="script-text-shooting"
                  value={view.shootingScript}
                  readOnly={generating}
                  maxLength={SCRIPT_MAX_CHARS}
                  spellCheck={false}
                  onChange={(e) => edit("shootingScript", e.target.value)}
                  className="field-sizing-content max-h-[70vh] min-h-80 resize-y text-md leading-7"
                />
              </TabsContent>
              <TabsContent value="article" className="px-4 pb-4 sm:px-5">
                <Textarea
                  aria-label={SCRIPT_LABEL.article}
                  data-testid="script-text-article"
                  value={view.article}
                  readOnly={generating}
                  maxLength={SCRIPT_MAX_CHARS}
                  spellCheck={false}
                  onChange={(e) => edit("article", e.target.value)}
                  className="field-sizing-content max-h-[70vh] min-h-80 resize-y text-md leading-7"
                />
              </TabsContent>
            </Tabs>
            <div className="grid gap-3 px-4 pb-4 sm:px-5">
              <ChecksNotice checks={script.checks} />
            </div>
            <p className="border-t px-4 py-3 text-xs text-muted-foreground sm:px-5" data-testid="script-meta">
              {makerLabel(script.provider, script.isDemo)}
              {script.model && !script.isDemo ? ` ${script.model}` : ""}
              {script.generatedAt ? ` · ${formatDateTime(script.generatedAt)} 만듦` : ""}
              {humanEdits ? (
                <>
                  {" · "}
                  <span className="tabular" data-testid="script-human-edits">
                    직접 고친 곳 {humanEdits}곳
                  </span>
                </>
              ) : null}
              {sources.length ? ` · 근거 ${sources.join(", ")}` : ""}
            </p>
          </section>

          <section className="grid gap-3 rounded-xl border bg-card p-4 sm:p-5" data-testid="script-feedback">
            <Field
              label="내 피드백"
              htmlFor="script-feedback-text"
              hint={
                demo ? (
                  <span data-testid="script-feedback-demo">
                    피드백 반영은 AI 연결 후 쓸 수 있어요. 지금은 원고를 직접 고칠 수 있어요.{" "}
                    <Link href="/settings#connect" className="whitespace-nowrap font-medium text-primary underline-offset-4 hover:underline">
                      설정 보기
                    </Link>
                  </span>
                ) : (
                  "고칠 방향을 적으면 AI가 두 원고에 반영해요. 직접 고친 부분은 유지하라고 함께 알려요."
                )
              }
            >
              <Textarea
                id="script-feedback-text"
                value={view.feedback}
                maxLength={FEEDBACK_MAX_CHARS}
                readOnly={generating}
                rows={3}
                placeholder="예: 도입 질문을 더 가볍게, 실패 이야기를 앞으로, 기사 제목은 숫자로 시작"
                onChange={(e) => edit("feedback", e.target.value)}
              />
            </Field>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <Button variant="outline" onClick={sendFeedback} disabled={demo || generating || !feedbackText} loading={feedbackM.isPending} data-testid="script-feedback-submit">
                피드백 반영해서 고치기
              </Button>
              {humanEdits && !demo ? (
                <span className="text-sm text-muted-foreground tabular">직접 고친 곳 {humanEdits}곳은 그대로 두라고 알려요</span>
              ) : null}
            </div>
          </section>

          <section id="script-approval" className="scroll-mt-20 rounded-xl border bg-card p-4 sm:p-5" data-testid="script-approval" aria-label="승인">
            <label htmlFor="script-approve" className="flex min-h-11 cursor-pointer items-start gap-3">
              <Checkbox id="script-approve" className="mt-0.5" checked={approved} disabled={generating || approve.isPending} onCheckedChange={(v) => setApproved(v === true)} />
              <span className="grid gap-0.5">
                <span className="text-base font-medium">원고를 확인했고 출연자에게 보내도 돼요</span>
                <span className="text-sm text-muted-foreground" data-testid="script-approved-at">
                  {approved && script.approvedAt && !textDirty ? (
                    <>
                      <span className="tabular">{formatDateTime(script.approvedAt)}</span> 승인 · 원고를 고치면 승인이 풀려요
                    </>
                  ) : (
                    "승인하면 내려받기와 보내기를 쓸 수 있어요. 원고를 고치면 승인이 풀려요."
                  )}
                </span>
              </span>
            </label>
          </section>

          <DeliveryCard project={project} data={data} script={script} view={view} approved={approved && !pendingSave} onEdit={edit} />
          <DeliveryLogCard logs={data.logs} />
        </>
      )}

      <ConfirmDialog
        open={confirmRegen}
        onOpenChange={setConfirmRegen}
        title="원고를 다시 만들까요?"
        description={`직접 고친 곳 ${humanEdits}곳이 새 원고로 바뀌어요. 고친 내용을 지키면서 다듬으려면 ‘피드백 반영해서 고치기’를 쓰면 돼요.`}
        confirmLabel="다시 만들기"
        loading={generate.isPending}
        onConfirm={startRegenerate}
      />
    </section>
  );
}
