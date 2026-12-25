"use client";

/**
 * S12-F04 요약·핵심 발언·다음 질문 — 정리를 만들고 담당자가 검토·수정한다.
 * 검수 기준: 요약, 핵심 발언, 질문지 초안이 생성되고, 고쳐 저장할 수 있다.
 *
 * 화면: 섹션 3개는 접힌 카드(머리: 제목 · 검토 상태 · '검토 완료' 토글 · 더보기 메뉴).
 * 펼치면 편집, 접혀 있으면 읽기용 미리 보기. 고친 곳이 있을 때만 아래 저장 막대가 올라온다.
 */
import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, RotateCcw, Save } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Kbd, Skeleton } from "@/components/ui/controls";
import { ConfirmDialog } from "@/components/ui/dialog";
import { CapsuleBars } from "@/components/common/capsule-bars";
import { EmptyState } from "@/components/common/empty-state";
import { ErrorNotice } from "@/components/common/status";
import { ApiError, errorMessage } from "@/lib/client/api";
import { qk, useCancelJob, useMediaList, useSystemStatus } from "@/lib/client/queries";
import { useWorkspaceNav } from "@/lib/client/workspace-nav";
import { EMPTY_ART } from "@/lib/brand";
import { DRAFT_SECTIONS, hasAnyContent, sameValue, sectionEquals } from "@/lib/ai/shared";
import { formatDateTime } from "@/lib/format";
import type { DraftContent, DraftDTO, DraftReviewState, DraftSection, MediaDTO, ProjectDTO, SegmentRef, SystemStatusDTO } from "@/lib/types";
import { DRAFT_LABEL, QuestionsEditor, QuestionsPreview, QuotesEditor, QuotesPreview, SectionCard, SummaryEditor, SummaryPreview } from "./draft-sections";
import { GenerateCard, GeneratingCard, RegenerateDialog } from "./generate-panel";
import {
  setLocalDraftEdits,
  setSectionOpen,
  toErrorInfo,
  useDraft,
  useGenerateDraft,
  useLocalDraftEdits,
  useOpenSections,
  useSaveDraft,
  type DraftResponse,
  type LocalDraftEdits,
} from "./use-drafts";

type LlmStatus = SystemStatusDTO["llm"]["provider"] | undefined;

const UNSAVED_FIRST = "저장하지 않은 수정이 있어요. 먼저 저장하거나 변경을 취소해야 다시 만들 수 있어요.";

function reviewFlags(review: DraftReviewState): Record<DraftSection, boolean> {
  return { summary: review.summary.reviewed, keyQuotes: review.keyQuotes.reviewed, questionnaire: review.questionnaire.reviewed };
}

function withSection(content: DraftContent, section: DraftSection, from: DraftContent): DraftContent {
  const copy = structuredClone(from);
  if (section === "summary") return { ...content, summary: copy.summary };
  if (section === "keyQuotes") return { ...content, keyQuotes: copy.keyQuotes };
  return { ...content, questionnaire: copy.questionnaire };
}

function sectionCount(content: DraftContent, section: DraftSection): number {
  if (section === "summary") return content.summary ? content.summary.keyPoints.length : 0;
  return content[section].length;
}

/** id 로 맞춘 목록에서 바뀐 항목 수 (추가·삭제·수정 각각 1, 순서만 바뀌면 1) */
function listChanges<T extends { id: string }>(a: T[], b: T[]): number {
  const before = new Map(a.map((x) => [x.id, x]));
  const after = new Set(b.map((x) => x.id));
  let n = 0;
  for (const x of b) {
    const prev = before.get(x.id);
    if (!prev || !sameValue(prev, x)) n++;
  }
  for (const x of a) if (!after.has(x.id)) n++;
  if (n === 0 && !sameValue(a.map((x) => x.id), b.map((x) => x.id))) n = 1;
  return n;
}

/** 저장 막대의 "고친 내용 N곳" — 입력칸·항목·검토 표시 단위 */
function countChanges(edits: LocalDraftEdits): number {
  const a = edits.baseContent;
  const b = edits.content;
  let n = 0;
  if (!sameValue(a.summary, b.summary)) {
    if (!a.summary || !b.summary) n++;
    else {
      if (a.summary.headline !== b.summary.headline) n++;
      if (a.summary.overview !== b.summary.overview) n++;
      n += listChanges(a.summary.keyPoints, b.summary.keyPoints);
      if (!sameValue(a.summary.topics, b.summary.topics)) n++;
    }
  }
  n += listChanges(a.keyQuotes, b.keyQuotes);
  n += listChanges(a.questionnaire, b.questionnaire);
  for (const s of DRAFT_SECTIONS) if (edits.baseReview[s] !== edits.review[s]) n++;
  return Math.max(1, n);
}

/** 화면에 보이는 만든 곳 이름 (데모는 '데모'로만) */
function makerLabel(provider: string | null): string {
  switch (provider) {
    case "anthropic":
      return "Claude";
    case "openai-compatible":
      return "AI 서버";
    case "demo":
      return "데모";
    case "seed":
      return "예시 데이터";
    default:
      return provider ?? "AI";
  }
}

export function DraftsPanel({ project }: { project: ProjectDTO }) {
  const draftQ = useDraft(project.id);
  const mediaQ = useMediaList(project.id);
  const status = useSystemStatus();
  const nav = useWorkspaceNav();
  const generate = useGenerateDraft(project.id);

  if (draftQ.isLoading || mediaQ.isLoading) {
    return (
      <div className="grid gap-3" aria-busy="true" aria-label="정리 불러오는 중">
        <Skeleton className="h-8 w-40" />
        <Skeleton className="h-24 rounded-xl" />
        <Skeleton className="h-36 rounded-xl" />
        <Skeleton className="h-24 rounded-xl" />
      </div>
    );
  }
  if (draftQ.error) return <ErrorNotice title="정리를 불러오지 못했어요" error={toErrorInfo(draftQ.error)} />;

  const media = mediaQ.data ?? [];
  const transcribed = media.filter((m) => m.transcription.transcript);
  const draft = draftQ.data?.draft ?? null;
  const llm = status.data?.llm.provider;

  // 아직 정리가 없음 (만든 적이 없거나, 내용 없이 실패·취소됨)
  if (!draft || (draft.status !== "generating" && !hasAnyContent(draft.content))) {
    if (!transcribed.length) {
      return (
        <EmptyState
          image={EMPTY_ART.summary}
          title={media.length ? "받아쓰기가 끝나면 정리를 만들 수 있어요" : "아직 녹음이 없어요"}
          description={media.length ? "녹음 탭에서 받아쓰기 상태를 볼 수 있어요." : "녹음을 올리면 받아쓰기를 하고, 그 전사문으로 정리를 만들어요."}
          action={
            <Button variant="outline" onClick={() => nav.goTo({ tab: "files" })}>
              녹음 탭으로 가기
            </Button>
          }
        />
      );
    }
    return (
      <GenerateCard
        media={transcribed}
        llm={llm}
        pending={generate.isPending}
        error={generate.error ? toErrorInfo(generate.error) : null}
        failure={draft?.status === "failed" ? draft.error : null}
        onGenerate={(mediaIds) => generate.mutate({ mediaIds }, { onError: (e) => toast.error(errorMessage(e)) })}
      />
    );
  }

  return <DraftWorkspace key={draft.id} project={project} draft={draft} lastRequest={draftQ.data?.lastRequest ?? null} media={media} transcribed={transcribed} llm={llm} />;
}

function DraftWorkspace({
  project,
  draft,
  lastRequest,
  media,
  transcribed,
  llm,
}: {
  project: ProjectDTO;
  draft: DraftDTO;
  lastRequest: DraftResponse["lastRequest"];
  media: MediaDTO[];
  transcribed: MediaDTO[];
  llm: LlmStatus;
}) {
  const qc = useQueryClient();
  const nav = useWorkspaceNav();
  const save = useSaveDraft(project.id);
  const generate = useGenerateDraft(project.id);
  const cancel = useCancelJob();
  const local = useLocalDraftEdits(project.id);
  const openSections = useOpenSections(project.id);
  const [regenOpen, setRegenOpen] = React.useState(false);
  const [regenSection, setRegenSection] = React.useState<DraftSection | null>(null);
  const [pendingSection, setPendingSection] = React.useState<DraftSection | null>(null);

  const serverReview = reviewFlags(draft.review);
  // 저장하지 않은 수정이 있을 때만 로컬 내용을 쓴다(수정이 없으면 항상 서버 최신 내용)
  const mine: LocalDraftEdits | undefined =
    local && local.draftId === draft.id && (!sameValue(local.content, local.baseContent) || !sameValue(local.review, local.baseReview)) ? local : undefined;
  const content = mine?.content ?? draft.content;
  const review = mine?.review ?? serverReview;
  const dirty = Boolean(mine);
  /** 수정을 시작한 뒤 다른 곳(다른 탭·다시 만들기)에서 서버 버전이 바뀜 */
  const conflict = Boolean(mine && mine.baseVersion !== draft.version);
  const generating = draft.status === "generating";
  const readOnly = generating;
  const generated = draft.generatedContent;
  /** 첫 만들기 중(아직 내용 없음) — 진행 표시만 */
  const firstRun = generating && !hasAnyContent(draft.content);
  /** AI 연결이 빠져 다시 만들 수 없음(데모는 만들 수 있음) */
  const cannotGenerate = Boolean(llm && !llm.configured);

  const mediaNames = React.useMemo(() => new Map(media.map((m) => [m.id, m.originalName])), [media]);
  const multipleMedia = new Set(draft.sources.map((s) => s.mediaId)).size > 1;
  const originals = React.useMemo(() => new Map((generated?.keyQuotes ?? []).map((q) => [q.id, q.quote])), [generated]);
  const sourceMediaIds = draft.sources.map((s) => s.mediaId).filter((id) => transcribed.some((m) => m.id === id));
  const hasEdits = Boolean(generated && !sameValue(generated, draft.content)) || DRAFT_SECTIONS.some((s) => draft.review[s].reviewed);

  // 저장하지 않은 수정이 있으면 새로고침·창 닫기 전에 경고
  React.useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);

  const update = (next: { content?: DraftContent; review?: Record<DraftSection, boolean> }) => {
    const base = mine ?? { draftId: draft.id, baseVersion: draft.version, baseContent: draft.content, baseReview: serverReview };
    setLocalDraftEdits(project.id, {
      draftId: base.draftId,
      baseVersion: base.baseVersion,
      baseContent: base.baseContent,
      baseReview: base.baseReview,
      content: next.content ?? content,
      review: next.review ?? review,
    });
  };
  const discard = () => setLocalDraftEdits(project.id, undefined);

  const doSave = (baseVersion?: number) => {
    if (!mine) return;
    save.mutate(
      {
        draftId: draft.id,
        body: {
          baseVersion: baseVersion ?? mine.baseVersion,
          content: mine.content,
          review: { summary: { reviewed: mine.review.summary }, keyQuotes: { reviewed: mine.review.keyQuotes }, questionnaire: { reviewed: mine.review.questionnaire } },
        },
      },
      {
        onSuccess: () => {
          setLocalDraftEdits(project.id, undefined);
          toast.success("정리를 저장했어요");
        },
        onError: (e) => {
          if (e instanceof ApiError && e.code === "VERSION_CONFLICT") {
            void qc.invalidateQueries({ queryKey: qk.drafts(project.id) });
            toast.error("다른 곳에서 먼저 저장한 내용이 있어요. 위 안내에서 어떻게 할지 고를 수 있어요.");
          } else toast.error(errorMessage(e));
        },
      },
    );
  };

  // Ctrl/⌘+S 저장
  React.useEffect(() => {
    if (!dirty || generating) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        document.querySelector<HTMLButtonElement>("[data-testid='draft-save']")?.click();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dirty, generating]);

  const startGenerate = (body: { mediaIds?: string[]; sections?: DraftSection[] }, done?: () => void) => {
    generate.mutate(body, {
      onSuccess: () => {
        setLocalDraftEdits(project.id, undefined);
        done?.();
        toast.success(body.sections ? `${body.sections.map((s) => DRAFT_LABEL[s]).join("·")} 다시 만들기를 시작했어요` : "정리를 다시 만들기 시작했어요");
      },
      onError: (e) => toast.error(errorMessage(e)),
      onSettled: () => setPendingSection(null),
    });
  };

  const askRegenerateAll = () => {
    if (dirty) {
      toast.error(UNSAVED_FIRST);
      return;
    }
    if (cannotGenerate) {
      toast.error("AI 정리는 연결 후 다시 만들 수 있어요");
      return;
    }
    setRegenOpen(true);
  };

  const askRegenerateSection = (section: DraftSection) => {
    if (dirty) {
      toast.error(UNSAVED_FIRST);
      return;
    }
    if (cannotGenerate) {
      toast.error("AI 정리는 연결 후 다시 만들 수 있어요");
      return;
    }
    setRegenSection(section);
  };

  const openRef = (ref: SegmentRef) => nav.goTo({ tab: "editor", media: ref.mediaId, seg: ref.segmentId, t: ref.startMs });
  const refProps = { mediaNames, multipleMedia, onOpenRef: openRef };
  const reviewedCount = DRAFT_SECTIONS.filter((s) => review[s]).length;

  const card = (section: DraftSection, preview: React.ReactNode, editor: React.ReactNode) => (
    <SectionCard
      section={section}
      count={sectionCount(content, section)}
      reviewed={review[section]}
      onReviewedChange={(v) => update({ review: { ...review, [section]: v } })}
      readOnly={readOnly}
      open={openSections.has(section)}
      onOpenChange={(o) => setSectionOpen(project.id, section, o)}
      canRevert={Boolean(generated) && !sectionEquals(generated, content, section)}
      onRevert={() => generated && update({ content: withSection(content, section, generated) })}
      onRegenerate={() => askRegenerateSection(section)}
      onRegenerateAll={askRegenerateAll}
      regenerating={pendingSection === section}
      preview={preview}
    >
      {editor}
    </SectionCard>
  );

  const sourceText = draft.sources.map((s) => `${mediaNames.get(s.mediaId) ?? "삭제된 녹음"} 전사문 버전 ${s.version}${s.isDemo ? "(데모 받아쓰기)" : ""}`).join(", ");

  return (
    <div className="grid grid-cols-1 gap-3">
      <header className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-1" data-testid="draft-header">
        <h2 className="text-lg font-semibold">정리</h2>
        {generating ? (
          <Badge variant="info">
            <CapsuleBars live size="xs" /> 정리하는 중
          </Badge>
        ) : draft.status === "failed" ? (
          <Badge variant="danger">
            <AlertTriangle /> 다시 만들지 못함
          </Badge>
        ) : reviewedCount === DRAFT_SECTIONS.length ? (
          <Badge variant="success">
            <CheckCircle2 /> 검토 완료
          </Badge>
        ) : reviewedCount > 0 ? (
          <span className="text-sm text-muted-foreground tabular">
            {DRAFT_SECTIONS.length}개 중 {reviewedCount}개 검토 완료
          </span>
        ) : (
          <span className="text-sm text-muted-foreground">펼쳐서 확인하고 섹션마다 검토 완료를 켜 주세요</span>
        )}
      </header>

      {generating ? <GeneratingCard draft={draft} canceling={cancel.isPending} onCancel={(jobId) => cancel.mutate(jobId, { onError: (e) => toast.error(errorMessage(e)) })} /> : null}

      {draft.status === "failed" && draft.error ? (
        draft.error.code === "CANCELED" ? (
          <p role="status" className="text-sm text-muted-foreground" data-error-code="CANCELED">
            다시 만들기를 취소했어요. 이전 정리는 그대로 있어요.
          </p>
        ) : (
          <ErrorNotice
            title="정리를 다시 만들지 못했어요. 이전 정리는 그대로 있어요"
            error={draft.error}
            action={
              <Button size="xs" variant="outline" loading={generate.isPending} disabled={cannotGenerate} onClick={() => startGenerate(lastRequest ?? {})}>
                {generate.isPending ? null : <RotateCcw />} 다시 시도
              </Button>
            }
          />
        )
      ) : null}

      {draft.stale && !generating ? (
        <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-warning/35 bg-warning-soft px-3.5 py-2 text-sm" data-testid="draft-stale">
          <AlertTriangle className="size-4 shrink-0 text-warning" aria-hidden />
          <span className="min-w-0 flex-1">전사문이 바뀌었어요. 정리를 다시 만들면 반영돼요</span>
          <Button size="xs" variant="outline" disabled={cannotGenerate} onClick={askRegenerateAll}>
            다시 만들기
          </Button>
        </div>
      ) : null}

      {conflict ? (
        <div role="alert" className="grid gap-2 rounded-lg border border-warning/35 bg-warning-soft px-3.5 py-3 text-sm">
          <p className="font-semibold text-warning">다른 곳에서 정리를 먼저 저장했어요</p>
          <p className="text-foreground">새 내용을 불러오면 지금 고친 내용이 사라지고, 덮어쓰면 다른 곳에서 바꾼 내용이 사라져요.</p>
          <div className="flex flex-wrap gap-2">
            <Button size="xs" variant="outline" onClick={discard}>
              새 내용 불러오기
            </Button>
            <Button size="xs" variant="outline" onClick={() => doSave(draft.version)} loading={save.isPending}>
              내 수정으로 덮어쓰기
            </Button>
          </div>
        </div>
      ) : null}

      {firstRun ? null : (
        <>
          {card(
            "summary",
            <SummaryPreview summary={content.summary} />,
            <SummaryEditor summary={content.summary} readOnly={readOnly} onChange={(summary) => update({ content: { ...content, summary } })} {...refProps} />,
          )}
          {card(
            "keyQuotes",
            <QuotesPreview quotes={content.keyQuotes} {...refProps} />,
            <QuotesEditor quotes={content.keyQuotes} originals={originals} readOnly={readOnly} onChange={(keyQuotes) => update({ content: { ...content, keyQuotes } })} {...refProps} />,
          )}
          {card(
            "questionnaire",
            <QuestionsPreview questions={content.questionnaire} />,
            <QuestionsEditor questions={content.questionnaire} readOnly={readOnly} onChange={(questionnaire) => update({ content: { ...content, questionnaire } })} {...refProps} />,
          )}
          <p className="px-1 pt-1 text-xs text-muted-foreground" data-testid="draft-meta">
            {makerLabel(draft.provider)}
            {draft.model ? ` ${draft.model}` : ""}
            {draft.generatedAt ? ` · ${formatDateTime(draft.generatedAt)} 만듦` : ""}
            {sourceText ? (
              <>
                {" · "}
                <span data-testid="draft-sources">근거 {sourceText}</span>
              </>
            ) : null}
          </p>
        </>
      )}

      {dirty && !generating && mine ? (
        <div role="region" aria-label="저장 상태" className="enter sticky bottom-3 z-20 flex min-h-12 flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-warning/40 bg-card px-3 py-2 shadow-[var(--shadow-pop)]">
          <p className="flex min-w-0 items-center gap-1.5 text-sm font-medium" role="status" data-testid="draft-dirty">
            <span className="size-2 shrink-0 rounded-full bg-warning" aria-hidden />
            <span>
              고친 내용 <span className="tabular">{countChanges(mine)}</span>곳이 아직 저장되지 않았어요
            </span>
          </p>
          <div className="ml-auto flex items-center gap-1">
            <Button variant="ghost" size="sm" onClick={discard} disabled={save.isPending}>
              변경 취소
            </Button>
            <Button size="sm" onClick={() => doSave()} loading={save.isPending} data-testid="draft-save">
              {save.isPending ? null : <Save />} 저장
              <Kbd className="hidden border-white/25 bg-white/10 text-primary-foreground sm:inline-flex">Ctrl S</Kbd>
            </Button>
          </div>
        </div>
      ) : null}

      <RegenerateDialog
        open={regenOpen}
        onOpenChange={setRegenOpen}
        media={transcribed}
        defaultIds={sourceMediaIds}
        hasEdits={hasEdits}
        pending={generate.isPending}
        onConfirm={(mediaIds) => startGenerate({ mediaIds }, () => setRegenOpen(false))}
      />
      <ConfirmDialog
        open={regenSection !== null}
        onOpenChange={(o) => {
          if (!o) setRegenSection(null);
        }}
        title={regenSection ? `${DRAFT_LABEL[regenSection]}만 다시 만들까요?` : ""}
        description="이 섹션만 새로 만들고 다른 섹션은 그대로 둬요. 이 섹션에서 고친 내용과 검토 완료 표시는 새 결과로 바뀌어요."
        confirmLabel="다시 만들기"
        loading={generate.isPending}
        onConfirm={() => {
          if (!regenSection) return;
          const section = regenSection;
          setPendingSection(section);
          setRegenSection(null);
          startGenerate({ sections: [section], mediaIds: sourceMediaIds.length ? sourceMediaIds : undefined });
        }}
      />
    </div>
  );
}
