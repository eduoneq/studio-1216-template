"use client";

/**
 * 촬영본 편집 (과업2 불필요 구간 제거 + 촬영본 편집 AI) — 내보내기 탭의 '바로 내려받기' 아래.
 * 화면 순서를 한 섹션 안에 그대로 둔다:
 *  1) 녹음 고르기 → 자막·텍스트 불러오기 → 숫자 4칸 → 버튼 4개(불필요 구간 찾기·하이라이트 찾기·텍스트 원고 만들기·삭제 표시 모두 해제)
 *     → 자막 줄 표(시간 | 자막 줄 | 사유) → '컷 구간을 확인했고 승인합니다'
 *  2) 파일 만들기: 뺄 구간(무음만·줄 삭제만·둘 다) · 민감도 · 최소 무음 길이 · 남길 여백 → 줄어드는 길이·구간 막대·들어 보기
 *     → 만들 파일(컷 목록 XML·EDL · 컷 리스트 CSV · 자막 2종 · 음성 · 영상) — 컷 목록·자막은 바로, 음성·영상은 작업으로
 *  3) 숏폼 후보 AI 초안 → 4) 텍스트 원고 AI 초안 (각각 승인 체크)
 * 결과물은 모두 아래 '내보낸 파일'에 남는다.
 */
import * as React from "react";
import { Captions, FileCode, FileMusic, FileSpreadsheet, Film, Info, ListVideo, Pause, Play, RotateCcw, Scissors } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox, Progress, Select, Skeleton } from "@/components/ui/controls";
import { CapsuleBars } from "@/components/common/capsule-bars";
import { DemoBadge, ErrorNotice } from "@/components/common/status";
import { ChoiceGroup } from "@/components/archive/choice-group";
import { ApiError, errorMessage } from "@/lib/client/api";
import { useCancelJob, useMediaList } from "@/lib/client/queries";
import { useWorkspaceNav } from "@/lib/client/workspace-nav";
import type { ExportAvailability } from "@/lib/exports/catalog";
import { useExports } from "@/components/archive/use-exports";
import { lineCutRanges, timedLines, type EditResponse } from "@/lib/media/edit/model";
import {
  CUT_MODES,
  CUT_MODE_INFO,
  CUT_OUTPUT_INFO,
  DEFAULT_CUT_SETTINGS,
  MIN_SILENCE_CHOICES,
  NOISE_LABELS,
  NOISE_LEVELS,
  PADDING_CHOICES,
  STT_QUALITY_LABEL,
  audioUsesTranscriptionCopy,
  cutOutputBlockReason,
  cutOutputLabel,
  defaultOutputs,
  formatClock,
  formatSeconds,
  formatSpan,
  type CutBlockReason,
  type CutLimits,
  type CutMode,
  type CutOutput,
  type CutTarget,
  type NoiseDb,
} from "@/lib/media/silence/options";
import { combineCutPlan, planCut, type CutPlan } from "@/lib/media/silence/plan";
import type { ErrorInfo, JobDTO, MediaDTO, ProjectDTO } from "@/lib/types";
import { cn } from "@/lib/utils";
import { EditListBlock } from "@/components/edit/edit-list";
import { HighlightsBlock } from "@/components/edit/highlights-block";
import { ScriptsBlock } from "@/components/edit/scripts-block";
import { useEditJobWatcher, useEditState } from "@/components/edit/use-edit";
import { SilenceBar } from "./silence-bar";
import { isJobActive, useCreateCut, useCutInfo, useCutJobWatcher, useSilenceAnalysis } from "./use-silence";
import { useSkipPreview } from "./use-skip-preview";

const OUTPUT_ORDER: CutOutput[] = ["xml", "edl", "csv", "srt", "srt_source", "vtt", "audio", "video"];
const OUTPUT_ICONS: Record<CutOutput, React.ElementType> = {
  xml: FileCode,
  edl: ListVideo,
  csv: FileSpreadsheet,
  srt: Captions,
  srt_source: Captions,
  vtt: Captions,
  audio: FileMusic,
  video: Film,
};

const EMPTY_AVAILABLE: ExportAvailability = { transcripts: [], draft: null, qa: { completed: 0, total: 0, demo: 0 } };

const isCuttable = (m: MediaDTO) => m.status === "ready" && m.hasAudio && Boolean(m.durationMs);

export function SilenceSection({ project }: { project: ProjectDTO }) {
  const nav = useWorkspaceNav();
  const mediaList = useMediaList(project.id);
  // 내보내기 탭과 같은 캐시 — 녹음별 전사문 유무(자막 막힌 사유)에 쓴다
  const exportsQuery = useExports(project.id);
  const available = exportsQuery.data?.available ?? EMPTY_AVAILABLE;
  const ready = (mediaList.data ?? []).filter(isCuttable);
  const [choice, setChoice] = React.useState("");
  const media = ready.find((m) => m.id === choice) ?? ready[0] ?? null;

  return (
    <section aria-labelledby="silence-title" className="grid grid-cols-1 gap-4 border-t pt-6" data-testid="silence-section">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h2 id="silence-title" className="text-base font-semibold">
            촬영본 편집
          </h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            촬영본을 전사한 자막(SRT)이나 텍스트를 불러와요. 프리미어 ‘자막 만들기’, 클로바노트, Whisper 결과를 그대로 쓰면 돼요. 무음과 고른 줄을 빼서 컷 목록이나 바로 쓸 음성·영상으로 만들어요
          </p>
        </div>
        {ready.length > 1 ? (
          <div className="grid gap-1 sm:w-64">
            <span className="text-xs text-muted-foreground" aria-hidden>
              녹음
            </span>
            <Select
              aria-label="편집할 녹음"
              value={media?.id}
              onValueChange={setChoice}
              options={ready.map((m) => ({ value: m.id, label: m.originalName, description: `${m.kind === "video" ? "영상" : "음성"} · ${formatClock(m.durationMs ?? 0)}` }))}
            />
          </div>
        ) : null}
      </div>

      {mediaList.isLoading || exportsQuery.isLoading ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground" aria-busy="true">
          <CapsuleBars size="xs" className="text-subtle-foreground" /> 녹음을 불러오는 중이에요
        </p>
      ) : !media ? (
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground" data-testid="silence-empty">
          <Info className="size-4 shrink-0" aria-hidden />
          <span>녹음 준비가 끝나면 촬영본을 편집할 수 있어요.</span>
          <Button type="button" variant="link" size="xs" className="h-auto p-0" onClick={() => nav.goTo({ tab: "files" })}>
            녹음으로 이동
          </Button>
        </p>
      ) : (
        <FootageWorkspace key={media.id} project={project} media={media} available={available} />
      )}
    </section>
  );
}

function FootageWorkspace({ project, media, available }: { project: ProjectDTO; media: MediaDTO; available: ExportAvailability }) {
  const editQ = useEditState(project.id, media.id);
  useEditJobWatcher(project.id, media.id, editQ.data?.jobs);
  const info = useCutInfo(project.id, media.id);
  const job = info.data?.job ?? null;
  useCutJobWatcher(project.id, job);

  if (editQ.isLoading) {
    return (
      <div className="grid gap-3" aria-busy="true">
        <Skeleton className="h-9 w-full rounded-lg" />
        <Skeleton className="h-16 w-full rounded-xl" />
        <Skeleton className="h-40 w-full rounded-xl" />
      </div>
    );
  }
  if (editQ.error || !editQ.data) {
    return (
      <ErrorNotice
        title="편집 내용을 불러오지 못했어요"
        error={toErrorInfo(editQ.error, "EDIT_LOAD_FAILED")}
        action={
          <Button size="xs" variant="outline" onClick={() => void editQ.refetch()} loading={editQ.isRefetching}>
            <RotateCcw /> 다시 시도
          </Button>
        }
      />
    );
  }
  const data = editQ.data;
  return (
    <div className="grid grid-cols-1 gap-6" data-media-id={media.id}>
      <EditListBlock projectId={project.id} media={media} data={data} />
      <CutWorkspace project={project} media={media} available={available} data={data} limits={info.data?.limits ?? null} job={job} />
      <HighlightsBlock projectId={project.id} media={media} data={data} limits={info.data?.limits ?? null} cutJob={job} />
      <ScriptsBlock projectId={project.id} media={media} data={data} onReload={() => void editQ.refetch()} />
    </div>
  );
}

function CutWorkspace({
  project,
  media,
  available,
  data,
  limits,
  job,
}: {
  project: ProjectDTO;
  media: MediaDTO;
  available: ExportAvailability;
  data: EditResponse;
  limits: CutLimits | null;
  job: JobDTO | null;
}) {
  const nav = useWorkspaceNav();
  const edit = data.edit;
  const hasLineCuts = edit.lines.some((l) => l.cut);
  const [mode, setMode] = React.useState<CutMode>(hasLineCuts ? "both" : "silence");
  const [noiseDb, setNoiseDb] = React.useState<NoiseDb>(DEFAULT_CUT_SETTINGS.noiseDb);
  const [minSilenceMs, setMinSilenceMs] = React.useState(DEFAULT_CUT_SETTINGS.minSilenceMs);
  const [paddingMs, setPaddingMs] = React.useState(DEFAULT_CUT_SETTINGS.paddingMs);
  const [requested, setRequested] = React.useState(false);
  const withSilence = mode !== "lines";

  const analysis = useSilenceAnalysis(media.id, noiseDb, requested && withSilence);
  const create = useCreateCut(project.id, media.id);

  const durationMs = analysis.data?.durationMs ?? media.durationMs ?? 0;
  const silencePlan = React.useMemo(
    () => (analysis.data ? planCut(analysis.data.durationMs, analysis.data.silences, { minSilenceMs, paddingMs }) : null),
    [analysis.data, minSilenceMs, paddingMs],
  );
  const lineCuts = React.useMemo(() => (mode === "silence" ? [] : lineCutRanges(edit.lines, durationMs)), [edit.lines, durationMs, mode]);
  const plan: CutPlan | null = React.useMemo(() => {
    if (mode === "silence") return silencePlan;
    if (mode === "lines") return combineCutPlan(durationMs, [lineCuts]);
    // 서버와 같은 규칙: 지운 줄 옆 무음의 여백처럼 말소리가 남지 않는 조각도 뺀다
    return silencePlan && analysis.data ? combineCutPlan(silencePlan.durationMs, [silencePlan.removed, lineCuts], { quiet: analysis.data.silences }) : null;
  }, [mode, silencePlan, lineCuts, durationMs, analysis.data]);

  // 자막 원본: 불러온 자막이 있으면 그 줄, 아니면 전사문
  const t = available.transcripts.find((x) => x.mediaId === media.id) ?? null;
  const subtitle =
    edit.source === "import" ? { hasTimestamps: timedLines(edit.lines).length > 0, isDemo: false } : t ? { hasTimestamps: t.hasTimestamps, isDemo: t.isDemo } : null;
  const target: CutTarget = { kind: media.kind, sizeBytes: media.sizeBytes, width: media.width, height: media.height, transcript: subtitle };
  const approved = Boolean(edit.approvals.cut);

  const ids = React.useId();
  const modeId = `${ids}-mode`;
  const noiseId = `${ids}-noise`;
  const minId = `${ids}-min`;
  const padId = `${ids}-pad`;

  return (
    <section aria-labelledby={`${ids}-title`} className="grid grid-cols-1 gap-5 border-t pt-5" data-testid="silence-cut">
      <h3 id={`${ids}-title`} className="text-base font-semibold">
        파일 만들기
      </h3>
      <div className="grid gap-3 sm:grid-cols-[8rem_minmax(0,1fr)] sm:items-center sm:gap-x-4">
        <span id={modeId} className="text-sm font-medium">
          뺄 구간
        </span>
        <div className="grid gap-1">
          <ChoiceGroup
            labelledBy={modeId}
            value={mode}
            onChange={(v) => setMode(v)}
            choices={CUT_MODES.map((m) => ({ value: m, label: CUT_MODE_INFO[m].label, muted: m !== "silence" && !hasLineCuts }))}
            testId="silence-mode"
          />
          <span className="text-xs text-muted-foreground">{CUT_MODE_INFO[mode].description}</span>
        </div>
        {withSilence ? (
          <>
            <span id={noiseId} className="text-sm font-medium">
              민감도
            </span>
            <ChoiceGroup
              labelledBy={noiseId}
              value={String(noiseDb)}
              onChange={(v) => setNoiseDb(Number(v) as NoiseDb)}
              choices={NOISE_LEVELS.map((db) => ({ value: String(db), label: NOISE_LABELS[db].label, hint: NOISE_LABELS[db].hint }))}
              testId="silence-noise"
            />
            <span id={minId} className="text-sm font-medium">
              최소 무음 길이
            </span>
            <ChoiceGroup
              labelledBy={minId}
              value={String(minSilenceMs)}
              onChange={(v) => setMinSilenceMs(Number(v))}
              choices={MIN_SILENCE_CHOICES.map((ms) => ({ value: String(ms), label: formatSeconds(ms) }))}
              testId="silence-min"
            />
            <span id={padId} className="text-sm font-medium">
              남길 여백
            </span>
            <ChoiceGroup
              labelledBy={padId}
              value={String(paddingMs)}
              onChange={(v) => setPaddingMs(Number(v))}
              choices={PADDING_CHOICES.map((p) => ({ value: String(p.value), label: p.label, hint: formatSeconds(p.value) }))}
              testId="silence-padding"
            />
          </>
        ) : null}
      </div>

      {mode !== "silence" && !hasLineCuts ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground" data-testid="silence-no-lines">
          <Info className="size-4 shrink-0" aria-hidden /> 위 목록에서 뺄 줄을 표시하면 줄 삭제를 반영할 수 있어요.
        </p>
      ) : withSilence && !requested ? (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
          <Button type="button" className="w-full sm:w-auto" onClick={() => setRequested(true)} data-testid="silence-analyze">
            <Scissors aria-hidden /> 무음 찾기
          </Button>
          <p className="text-xs text-muted-foreground">녹음 길이에 따라 몇 초에서 1분쯤 걸려요. 찾은 결과는 저장해 두고 다시 써요</p>
        </div>
      ) : withSilence && analysis.isLoading ? (
        <div className="grid gap-1.5" data-testid="silence-analyzing">
          <p className="flex items-center gap-2 text-sm font-medium" role="status">
            <CapsuleBars live size="xs" className="text-primary" /> 무음을 찾는 중이에요
          </p>
          <Progress value={0} indeterminate />
        </div>
      ) : withSilence && (analysis.error || !analysis.data) ? (
        <ErrorNotice
          title="무음을 찾지 못했어요"
          error={toErrorInfo(analysis.error, "SILENCE_ANALYZE_FAILED")}
          action={
            <Button size="xs" variant="outline" onClick={() => void analysis.refetch()} loading={analysis.isRefetching}>
              <RotateCcw /> 다시 시도
            </Button>
          }
        />
      ) : plan ? (
        <CutResult
          key={mode}
          media={media}
          mode={mode}
          approved={approved}
          editVersion={edit.version}
          target={target}
          demoTranscript={Boolean(subtitle?.isDemo)}
          plan={plan}
          durationMs={plan.durationMs || durationMs}
          settings={{ noiseDb, minSilenceMs, paddingMs }}
          limits={limits}
          job={job}
          create={create}
          onGoTo={(tab) => nav.goTo({ tab })}
        />
      ) : null}

      <CutJobStatus job={job} />
    </section>
  );
}

/** 요약 문장 앞말: '무음 23곳' · '삭제 줄 4곳' · '무음·삭제 줄 27곳' */
const SUMMARY_NOUN: Record<CutMode, string> = { silence: "무음", lines: "삭제 줄", both: "무음·삭제 줄" };

function CutResult({
  media,
  mode,
  approved,
  editVersion,
  target,
  demoTranscript,
  plan,
  durationMs,
  settings,
  limits,
  job,
  create,
  onGoTo,
}: {
  media: MediaDTO;
  mode: CutMode;
  approved: boolean;
  editVersion: number;
  target: CutTarget;
  demoTranscript: boolean;
  plan: CutPlan;
  durationMs: number;
  settings: { noiseDb: NoiseDb; minSilenceMs: number; paddingMs: number };
  limits: CutLimits | null;
  job: JobDTO | null;
  create: ReturnType<typeof useCreateCut>;
  onGoTo: (tab: "files" | "editor") => void;
}) {
  const preview = useSkipPreview(`/api/media/${media.id}/audio`, plan.removed, durationMs);
  const outputs = OUTPUT_ORDER.filter((o) => o !== "video" || media.kind === "video");
  const blocks = Object.fromEntries(
    outputs.map((o) => [o, limits ? cutOutputBlockReason(o, target, plan, limits) : null]),
  ) as Record<CutOutput, CutBlockReason | null>;
  const [picked, setPicked] = React.useState<Set<CutOutput>>(() => new Set([...defaultOutputs(media.kind), ...(mode !== "silence" ? (["csv", "srt_source"] as CutOutput[]) : [])]));
  const selected = outputs.filter((o) => picked.has(o) && !blocks[o]);
  const active = isJobActive(job);
  const needsJob = selected.some((o) => o === "audio" || o === "video");
  const nothing = plan.cutCount === 0;
  const allSilent = plan.keptMs === 0;
  const needsApproval = mode !== "silence" && !approved;
  const lowQuality = picked.has("audio") && limits ? audioUsesTranscriptionCopy(target, limits) : false;

  const toggle = (o: CutOutput, on: boolean) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (on) next.add(o);
      else next.delete(o);
      return next;
    });

  const submit = () =>
    create.mutate(
      { ...settings, outputs: selected, mode, ...(mode !== "silence" ? { editVersion } : {}) },
      {
        onSuccess: (res) => {
          const made = res.exports.length;
          const done = mode === "silence" ? "무음 뺀 파일을 만들었어요." : "컷을 반영한 파일을 만들었어요.";
          if (made && res.job) toast.success("컷 목록·자막을 만들었어요.", { description: "음성·영상은 만드는 중이에요. 다 되면 ‘내보낸 파일’에 들어가요." });
          else if (made) toast.success(done, { description: "아래 ‘내보낸 파일’에서 다시 열거나 내려받을 수 있어요." });
          else if (res.job) toast.success(mode === "silence" ? "무음 뺀 파일을 만들기 시작했어요." : "컷을 반영한 파일을 만들기 시작했어요.", { description: "다 되면 ‘내보낸 파일’에 들어가요." });
        },
      },
    );

  return (
    <div className="grid grid-cols-1 gap-5" data-testid="silence-result" data-mode={mode}>
      <div className="grid gap-3 rounded-xl border bg-card p-4">
        {allSilent ? (
          <p className="text-md font-semibold" data-testid="silence-summary">
            {mode === "silence" ? "녹음 전체가 무음으로 잡혔어요" : "빼고 나면 남는 구간이 없어요"}
          </p>
        ) : (
          <p className="text-md font-semibold" data-testid="silence-summary">
            {SUMMARY_NOUN[mode]} <span className="tabular">{plan.cutCount}</span>곳 · <span className="tabular">{formatSpan(plan.removedMs)}</span> 줄어요{" "}
            <span className="tabular font-normal text-muted-foreground">
              ({formatClock(plan.durationMs)} → {formatClock(plan.keptMs)})
            </span>
          </p>
        )}
        {allSilent ? (
          <p className="text-sm text-muted-foreground">{mode === "silence" ? "민감도를 ‘조용한 곳’으로 바꿔 다시 찾아 보세요." : "삭제 표시를 줄이거나 민감도를 바꿔 보세요."}</p>
        ) : nothing ? (
          <p className="text-sm text-muted-foreground">이 설정으로는 뺄 무음이 없어요. 최소 무음 길이를 줄이거나 민감도를 바꿔 보세요.</p>
        ) : null}
        <SilenceBar durationMs={plan.durationMs} removed={plan.removed} positionMs={preview.playing ? preview.positionMs : null} />
        {!nothing && !allSilent ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Button type="button" variant="outline" size="sm" onClick={preview.toggle} aria-pressed={preview.playing} data-testid="silence-listen">
              {preview.playing ? <Pause aria-hidden /> : <Play aria-hidden />}
              {preview.playing ? "멈추기" : "들어 보기"}
            </Button>
            <span className="text-xs text-muted-foreground">{preview.error ?? "원본을 재생하면서 뺄 부분은 건너뛰어요"}</span>
          </div>
        ) : null}
      </div>

      {!nothing && !allSilent ? (
        <fieldset className="grid min-w-0 gap-2">
          <legend className="mb-2 text-sm font-medium">만들 파일</legend>
          <ul className="grid gap-2 md:grid-cols-2" data-testid="silence-outputs">
            {outputs.map((o) => {
              const outputInfo = CUT_OUTPUT_INFO[o];
              const Icon = OUTPUT_ICONS[o];
              const block = blocks[o];
              const id = `silence-out-${media.id}-${o}`;
              return (
                <li key={o} className={cn("flex min-h-11 items-start gap-3 rounded-lg border bg-card px-3 py-2.5", block && "bg-muted")} data-output={o} data-blocked={block ? block.code : undefined}>
                  <Checkbox id={id} className="mt-1" checked={!block && picked.has(o)} disabled={Boolean(block)} onCheckedChange={(v) => toggle(o, v === true)} aria-describedby={`${id}-desc`} />
                  <div className="grid min-w-0 flex-1 gap-0.5">
                    <label htmlFor={id} className={cn("flex flex-wrap items-center gap-2 text-base font-medium", block ? "text-muted-foreground" : "cursor-pointer")}>
                      <Icon className="size-4 shrink-0 stroke-[1.75] text-muted-foreground" aria-hidden />
                      {cutOutputLabel(o, mode)}
                      <Badge variant="neutral">{outputInfo.format}</Badge>
                    </label>
                    <span id={`${id}-desc`} className="text-xs text-muted-foreground">
                      {block ? block.message : o === "srt_source" && mode === "silence" ? "원본 녹음 시간 그대로의 자막 — 원본 위에서 편집할 때" : outputInfo.description}
                      {o === "audio" && lowQuality && !block ? ` · 원본이 커서 ${STT_QUALITY_LABEL}로 만들어요` : null}
                    </span>
                    {block?.tab ? (
                      <Button type="button" variant="link" size="xs" className="h-auto w-fit p-0" onClick={() => onGoTo(block.tab!)}>
                        {block.tabLabel ?? "이동"}
                      </Button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
          {demoTranscript && (picked.has("srt") || picked.has("vtt") || picked.has("srt_source")) ? (
            <p className="mt-1 flex flex-wrap items-center gap-2 text-sm" data-testid="silence-demo-note">
              <DemoBadge />
              <span>데모 전사문으로 만든 자막이에요. 파일 이름과 내용에 ‘데모’가 붙어요</span>
            </p>
          ) : null}
        </fieldset>
      ) : null}

      {!nothing && !allSilent ? (
        <div className="grid gap-3">
          {create.error ? <ErrorNotice title="파일을 만들지 못했어요" error={toErrorInfo(create.error, "CUT_FAILED")} /> : null}
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
            <Button
              type="button"
              className="w-full sm:w-auto"
              onClick={submit}
              loading={create.isPending}
              disabled={!selected.length || create.isPending || (active && needsJob) || needsApproval}
              data-testid="silence-create"
            >
              <Scissors aria-hidden /> {mode === "silence" ? "무음 빼고 만들기" : "컷 반영해 만들기"}
            </Button>
            <p className="text-xs text-muted-foreground" data-testid="silence-create-hint">
              {needsApproval
                ? "위의 ‘컷 구간을 확인했고 승인합니다’를 체크하면 만들 수 있어요"
                : !selected.length
                  ? "만들 파일을 하나 이상 골라 주세요"
                  : active && needsJob
                    ? "음성·영상을 만드는 중이에요. 끝나면 다시 만들 수 있어요"
                    : needsJob
                      ? "컷 목록·자막은 바로 만들고, 음성·영상은 다 만들면 알려 드려요"
                      : "누르면 바로 만들어 ‘내보낸 파일’에 넣어요"}
            </p>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** 음성·영상 작업 — 만드는 중이면 진행률, 실패면 사유, 취소면 한 줄 (무음 뺀 · 컷 반영 · 숏폼 후보 공통) */
function CutJobStatus({ job }: { job: JobDTO | null }) {
  const cancel = useCancelJob();
  if (!job) return null;
  if (isJobActive(job)) {
    const queued = job.status === "queued";
    const pct = Math.round(job.progress * 100);
    return (
      <div className="grid gap-1.5" data-testid="silence-progress">
        <p className="flex items-center gap-2 text-sm font-medium" role="status">
          {queued ? <CapsuleBars size="xs" className="text-subtle-foreground" /> : <CapsuleBars live size="xs" className="text-primary" />}
          {queued ? (
            (job.stage ?? "파일을 만들 차례를 기다리는 중이에요")
          ) : (
            <span>
              음성·영상을 만드는 중이에요{pct > 0 ? <span className="tabular"> · {pct}%</span> : null}
            </span>
          )}
        </p>
        <div role="group" aria-label="파일 만들기 진행률">
          <Progress value={pct} indeterminate={queued || pct === 0} />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground">
            다른 화면으로 가도 계속돼요
            {job.stage && !queued ? <span data-testid="silence-stage"> · {job.stage}</span> : null}
          </p>
          <Button type="button" variant="outline" size="xs" onClick={() => cancel.mutate(job.id)} loading={cancel.isPending} data-testid="silence-cancel">
            취소
          </Button>
        </div>
      </div>
    );
  }
  if (job.status === "failed" && job.error) {
    return <ErrorNotice title="음성·영상을 만들지 못했어요" error={job.error} />;
  }
  if (job.status === "canceled") {
    return <p className="text-sm text-muted-foreground">음성·영상 만들기를 취소했어요.</p>;
  }
  return null;
}

function toErrorInfo(e: unknown, fallback: string): ErrorInfo {
  return e instanceof ApiError ? { code: e.code, message: e.message, detail: e.detail } : { code: fallback, message: errorMessage(e) };
}
