"use client";

/**
 * S12-F05 전사 근거 AI 질의·출처 구간 표시 (버튼형 질의 + 자유 질문) — 화면 이름 '질문하기'
 * 검수 기준: 질문에 대한 답과 출처 구간이 함께 보이고, 그 구간으로 이동할 수 있다.
 *
 * 정리 탭 오른쪽 패널(데스크톱) 또는 옆 시트(모바일) 안에 들어간다:
 * 추천 질문 칩 + 입력 1칸 + 답 목록(답 글 + 근거 칩 → 누르면 전사문 그 문장으로).
 */
import * as React from "react";
import { ArrowUp } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox, Skeleton } from "@/components/ui/controls";
import { Textarea } from "@/components/ui/input";
import { ConfirmDialog } from "@/components/ui/dialog";
import { CapsuleBars } from "@/components/common/capsule-bars";
import { DemoBadge, ErrorNotice } from "@/components/common/status";
import { errorMessage } from "@/lib/client/api";
import { useMediaList, useProjectJobs } from "@/lib/client/queries";
import { useWorkspaceNav } from "@/lib/client/workspace-nav";
import type { QaPresetDTO } from "@/lib/ai/presets";
import { cn } from "@/lib/utils";
import type { MediaDTO, ProjectDTO, QaCitation, QaDTO } from "@/lib/types";
import { toErrorInfo } from "@/components/drafts/use-drafts";
import { QaEntryCard, type QaSourceState } from "./qa-entry";
import { isQaActive, useAskQuestion, useDeleteQa, useQaEntries, useQaPresets, type AskBody } from "./use-qa";

const DEMO_TRANSCRIPT_REASON = "데모 받아쓰기(실제 음성 인식이 아님)로 받은 답은 실제 인터뷰 내용과 달라요";

/** 질문 이후 근거 전사문 상태 (녹음 목록의 전사문 버전과 비교) — 녹음이 지워졌으면 "deleted", 전사문이 바뀌었으면 "changed" */
function sourceState(entry: QaDTO, media: MediaDTO[]): QaSourceState {
  let changed = false;
  for (const s of entry.sources) {
    const m = media.find((x) => x.id === s.mediaId);
    if (!m) return "deleted";
    const t = m.transcription.transcript;
    if (!t || t.id !== s.transcriptId || t.version !== s.version) changed = true;
  }
  return changed ? "changed" : "current";
}

export function QaPanel({ project, layout = "aside", autoFocus = false }: { project: ProjectDTO; layout?: "aside" | "sheet"; autoFocus?: boolean }) {
  const presetsQ = useQaPresets();
  const entriesQ = useQaEntries(project.id);
  const mediaQ = useMediaList(project.id);
  const jobsQ = useProjectJobs(project.id, true);
  const nav = useWorkspaceNav();
  const ask = useAskQuestion(project.id);
  const remove = useDeleteQa(project.id);
  const [question, setQuestion] = React.useState("");
  const [scope, setScope] = React.useState<string[] | null>(null);
  const [highlight, setHighlight] = React.useState<string | null>(null);
  const [pendingKey, setPendingKey] = React.useState<string | null>(null);
  const [deleteId, setDeleteId] = React.useState<string | null>(null);
  const [askError, setAskError] = React.useState<ReturnType<typeof toErrorInfo> | null>(null);
  const aside = layout === "aside";

  const heading = aside ? (
    <div className="grid gap-0.5">
      <div className="flex items-center gap-2">
        <h2 id="qa-title" className="text-lg font-semibold">
          질문하기
        </h2>
        {presetsQ.data?.provider.isDemo ? <DemoBadge reason="실제 AI 답이 아니라 데모 결과예요" /> : null}
      </div>
      <p className="text-sm text-muted-foreground">전사문에 물으면 근거 문장과 함께 답해요</p>
    </div>
  ) : null;

  if (presetsQ.isLoading || entriesQ.isLoading || mediaQ.isLoading) {
    return (
      <div className={cn("grid content-start gap-4", aside && "p-4")} aria-busy="true" aria-label="질문하기 불러오는 중">
        {heading}
        <Skeleton className="h-16" />
        <Skeleton className="h-10" />
        <Skeleton className="h-32" />
      </div>
    );
  }
  const loadError = presetsQ.error ?? entriesQ.error ?? mediaQ.error;
  if (loadError) {
    return (
      <div className={cn("grid content-start gap-4", aside && "p-4")}>
        {heading}
        <ErrorNotice title="질문하기를 불러오지 못했어요" error={toErrorInfo(loadError)} />
      </div>
    );
  }

  const presets = presetsQ.data?.presets ?? [];
  const freeformEnabled = presetsQ.data?.freeformEnabled ?? false;
  const provider = presetsQ.data?.provider;
  const entries = entriesQ.data ?? [];
  const media = mediaQ.data ?? [];
  const transcribed = media.filter((m) => m.transcription.transcript);
  const selected = (scope ?? transcribed.map((m) => m.id)).filter((id) => transcribed.some((m) => m.id === id));
  const allSelected = selected.length === transcribed.length;
  const jobsByTarget = new Map((jobsQ.data ?? []).filter((j) => j.type === "qa" && j.targetId).map((j) => [j.targetId!, j]));
  const presetByKey = new Map(presets.map((p) => [p.key, p]));
  const blocked = Boolean(provider && !provider.configured);
  const mediaNames = media.length > 1 ? new Map(media.map((m) => [m.id, m.originalName])) : null;
  const demoTranscripts = transcribed.filter((m) => m.transcription.transcript!.isDemo);

  const send = (body: AskBody, key: string) => {
    setAskError(null);
    setPendingKey(key);
    ask.mutate(
      { ...body, mediaIds: allSelected ? undefined : selected },
      {
        onSuccess: (res) => {
          if (!body.presetKey && !body.retryOf && !body.force) setQuestion("");
          setHighlight(res.entry.id);
          if (res.reused) {
            toast.info(res.entry.status === "completed" ? "같은 전사문으로 받은 이전 답이에요. 새로 받으려면 답 메뉴의 ‘지금 전사문으로 다시 묻기’를 누르면 돼요." : "같은 질문의 답을 만드는 중이에요");
          }
          requestAnimationFrame(() => document.getElementById(`qa-${res.entry.id}`)?.scrollIntoView({ behavior: "smooth", block: "nearest" }));
        },
        onError: (e) => {
          setAskError(toErrorInfo(e));
          toast.error(errorMessage(e));
        },
        onSettled: () => setPendingKey(null),
      },
    );
  };

  const submitFree = () => {
    const q = question.trim();
    if (q.length < 2 || ask.isPending) return;
    send({ question: q }, "free");
  };

  const availableMedia = new Set(media.map((m) => m.id));
  // 여러 문장 근거는 첫 문장~마지막 문장을 함께 강조한다(segEnd). 삭제된 녹음은 열지 않는다(칩이 막힘)
  const openCitation = (c: QaCitation) => {
    if (!availableMedia.has(c.mediaId)) return;
    nav.goTo({ tab: "editor", media: c.mediaId, seg: c.segmentIds[0] ?? null, segEnd: c.segmentIds.length > 1 ? (c.segmentIds.at(-1) ?? null) : null, t: c.startMs });
  };

  const composer = transcribed.length ? (
    <div className="grid grid-cols-1 gap-3">
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="추천 질문">
        {presets.map((p: QaPresetDTO) => {
          const running = entries.some((e) => e.presetKey === p.key && isQaActive(e));
          const busy = pendingKey === `preset:${p.key}`;
          return (
            <button
              key={p.key}
              type="button"
              title={p.description}
              disabled={blocked || busy || running || !selected.length}
              onClick={() => send({ presetKey: p.key }, `preset:${p.key}`)}
              data-testid={`qa-preset-${p.key}`}
              className="press inline-flex h-9 items-center gap-1.5 rounded-md border bg-card px-2.5 text-sm text-foreground transition-colors hover:border-primary/40 hover:bg-secondary/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-60 lg:h-8"
            >
              {busy || running ? <CapsuleBars live size="xs" className="text-primary" label="답을 만드는 중" /> : null}
              {p.label}
            </button>
          );
        })}
      </div>
      {freeformEnabled ? (
        <form
          className="grid gap-1"
          onSubmit={(e) => {
            e.preventDefault();
            submitFree();
          }}
        >
          <div className="flex items-end gap-2">
            <Textarea
              id="qa-question"
              aria-label="물어볼 질문"
              value={question}
              maxLength={500}
              rows={1}
              autoFocus={autoFocus}
              disabled={blocked}
              placeholder={blocked ? "AI 연결 후 물어볼 수 있어요" : "이 인터뷰에 물어볼 것을 적어 주세요"}
              className="max-h-40 min-h-10 resize-none py-2 [field-sizing:content]"
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  submitFree();
                }
              }}
            />
            <Button type="submit" size="icon" variant="secondary" className="size-10" aria-label="질문 보내기" disabled={blocked || question.trim().length < 2 || !selected.length} loading={pendingKey === "free"}>
              {pendingKey === "free" ? null : <ArrowUp />}
            </Button>
          </div>
          {question ? <p className="text-xs text-subtle-foreground tabular">Enter로 보내요 · Shift+Enter 줄바꿈 · {question.length}/500</p> : null}
        </form>
      ) : (
        <p className="text-sm text-muted-foreground">직접 질문은 꺼져 있어요. 추천 질문을 눌러 물어볼 수 있어요.</p>
      )}
      {transcribed.length > 1 ? (
        <fieldset className="grid gap-0.5">
          <legend className="mb-1 text-xs font-medium text-muted-foreground">물어볼 녹음</legend>
          {transcribed.map((m) => {
            const id = `qa-scope-${m.id}`;
            return (
              <label key={m.id} htmlFor={id} className="-mx-1.5 flex min-h-9 cursor-pointer items-center gap-2.5 rounded-md px-1.5 text-sm hover:bg-muted">
                <Checkbox
                  id={id}
                  checked={selected.includes(m.id)}
                  onCheckedChange={(v) => setScope(v === true ? [...new Set([...selected, m.id])] : selected.filter((x) => x !== m.id))}
                />
                <span className="min-w-0 flex-1 truncate">{m.originalName}</span>
                {m.transcription.transcript!.isDemo ? <DemoBadge label="데모 받아쓰기" reason={DEMO_TRANSCRIPT_REASON} /> : null}
              </label>
            );
          })}
        </fieldset>
      ) : demoTranscripts.length ? (
        <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          <DemoBadge label="데모 받아쓰기" reason={DEMO_TRANSCRIPT_REASON} />
          데모 전사문이라 답도 실제 인터뷰 내용과 달라요
        </p>
      ) : null}
      {askError ? <ErrorNotice error={askError} /> : null}
    </div>
  ) : (
    <p className="rounded-lg bg-muted px-3 py-3 text-sm text-muted-foreground">받아쓰기가 끝나면 물어볼 수 있어요</p>
  );

  const history = (
    <div className="grid grid-cols-1 content-start gap-4" data-testid="qa-history">
      {entries.length ? (
        entries.map((e) => {
          const preset = e.presetKey ? presetByKey.get(e.presetKey) : undefined;
          const retrying = pendingKey === `retry:${e.id}`;
          return (
            <QaEntryCard
              key={e.id}
              entry={e}
              job={jobsByTarget.get(e.id)}
              preset={preset}
              sourceState={sourceState(e, media)}
              availableMedia={availableMedia}
              mediaNames={mediaNames}
              highlighted={highlight === e.id}
              retrying={retrying}
              onOpen={openCitation}
              onRetry={() => send({ ...(e.presetKey ? { presetKey: e.presetKey } : { question: e.question }), force: true, retryOf: e.id }, `retry:${e.id}`)}
              onAskAgain={() => send({ ...(e.presetKey ? { presetKey: e.presetKey } : { question: e.question }), force: true }, `retry:${e.id}`)}
              onDelete={() => setDeleteId(e.id)}
            />
          );
        })
      ) : transcribed.length ? (
        <p className="py-4 text-center text-sm text-muted-foreground">아직 물어본 질문이 없어요. 추천 질문을 누르거나 직접 물어볼 수 있어요.</p>
      ) : null}
    </div>
  );

  return (
    <section aria-labelledby={aside ? "qa-title" : undefined} aria-label={aside ? undefined : "질문하기"} data-testid="qa-panel" className={cn("flex min-h-0 flex-col", aside ? "flex-1" : "gap-5")}>
      <div className={cn("grid shrink-0 grid-cols-1 gap-4", aside && "border-b p-4")}>
        {heading}
        {composer}
      </div>
      {!entries.length && !transcribed.length ? null : aside ? <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4">{history}</div> : history}
      <ConfirmDialog
        open={deleteId !== null}
        onOpenChange={(o) => {
          if (!o) setDeleteId(null);
        }}
        title="이 질문과 답을 삭제할까요?"
        description="질문, 답, 근거가 함께 삭제돼요. 아직 답을 만드는 중이면 멈춰요."
        confirmLabel="삭제"
        destructive
        loading={remove.isPending}
        onConfirm={() => {
          if (!deleteId) return;
          remove.mutate(deleteId, {
            onSuccess: () => {
              setDeleteId(null);
              toast.success("질문과 답을 삭제했어요");
            },
            onError: (err) => toast.error(errorMessage(err)),
          });
        }}
      />
    </section>
  );
}
