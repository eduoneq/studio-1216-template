"use client";

/**
 * 촬영본 편집 — 자막 줄 편집 목록 (화면 순서: 불러오기 → 숫자 4칸 → 버튼 4개 → 표 → 컷 승인).
 *  - 줄을 누르면(또는 Enter·Space) 유지/삭제가 바뀐다. 위아래 화살표로 줄을 옮겨 다닌다.
 *  - AI·규칙이 표시한 줄에는 사유 칩이 붙는다. 키가 없거나 데모면 '데모' 칩과 사유를 그대로 보여 준다.
 */
import * as React from "react";
import { ClipboardPaste, Eraser, FileUp, Info, RotateCcw, ScissorsLineDashed, Sparkles, TextQuote } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox, Progress } from "@/components/ui/controls";
import { Textarea } from "@/components/ui/input";
import { CapsuleBars } from "@/components/common/capsule-bars";
import { DemoBadge, ErrorNotice } from "@/components/common/status";
import { ApiError, errorMessage } from "@/lib/client/api";
import { useCancelJob } from "@/lib/client/queries";
import { formatDateTime } from "@/lib/format";
import {
  APPROVAL_LABEL,
  CUT_REASON_LABEL,
  EDIT_AI_LABEL,
  MANUAL_REASON_LABEL,
  MAX_IMPORT_CHARS,
  editStats,
  lineTime,
  type ApprovalKey,
  type EditAiKind,
  type EditLine,
  type EditResponse,
} from "@/lib/media/edit/model";
import { formatClock } from "@/lib/media/silence/options";
import type { ErrorInfo, JobDTO, MediaDTO } from "@/lib/types";
import { cn } from "@/lib/utils";
import { isJobActive } from "@/components/silence/use-silence";
import { useClearMarks, useImportEdit, useStartEditAi, useToggleLines, useApprove } from "./use-edit";

export function toErrorInfo(e: unknown, fallback: string): ErrorInfo {
  return e instanceof ApiError ? { code: e.code, message: e.message, detail: e.detail } : { code: fallback, message: errorMessage(e) };
}

/** 파일 내용 읽기 — UTF-8 이 아니면(옛 윈도우 자막) EUC-KR 로 다시 읽는다 */
async function readTextFile(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buf);
  } catch {
    return new TextDecoder("euc-kr").decode(buf);
  }
}

// ───────────────────────── 승인 체크 ─────────────────────────

export function ApprovalCheck({
  approvalKey,
  data,
  disabled,
  hint,
  projectId,
  mediaId,
}: {
  approvalKey: ApprovalKey;
  data: EditResponse;
  disabled?: boolean;
  hint?: string | null;
  projectId: string;
  mediaId: string;
}) {
  const approve = useApprove(projectId, mediaId);
  const at = data.edit.approvals[approvalKey];
  const id = `approve-${mediaId}-${approvalKey}`;
  return (
    <div className="grid gap-1.5" data-testid={`approve-${approvalKey}`} data-approved={at ? "true" : "false"}>
      <div className={cn("flex min-h-11 items-start gap-3 rounded-lg border bg-card px-3 py-2.5", disabled && "bg-muted")}>
        <Checkbox
          id={id}
          className="mt-0.5"
          checked={Boolean(at)}
          disabled={disabled || approve.isPending}
          onCheckedChange={(v) => approve.mutate({ key: approvalKey, approved: v === true, version: data.edit.version })}
          aria-describedby={`${id}-desc`}
        />
        <div className="grid min-w-0 flex-1 gap-0.5">
          <label htmlFor={id} className={cn("text-base font-medium", disabled ? "text-muted-foreground" : "cursor-pointer")}>
            {APPROVAL_LABEL[approvalKey]}
          </label>
          <span id={`${id}-desc`} className="text-xs text-muted-foreground">
            {at ? (
              <span>
                <span className="tabular">{formatDateTime(at)}</span>에 체크했어요. 내용을 바꾸면 체크가 풀려요
              </span>
            ) : (
              (hint ?? "내용을 바꾸면 체크가 풀려요")
            )}
          </span>
        </div>
      </div>
      {approve.error ? <ErrorNotice title="체크하지 못했어요" error={toErrorInfo(approve.error, "APPROVE_FAILED")} /> : null}
    </div>
  );
}

// ───────────────────────── AI 작업 한 줄 ─────────────────────────

export function EditAiJobLine({ kind, job }: { kind: EditAiKind; job: JobDTO | null }) {
  const cancel = useCancelJob();
  if (!job) return null;
  if (isJobActive(job)) {
    const queued = job.status === "queued";
    return (
      <div className="grid gap-1.5" data-testid={`edit-ai-progress-${kind}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="flex items-center gap-2 text-sm font-medium" role="status">
            {queued ? <CapsuleBars size="xs" className="text-subtle-foreground" /> : <CapsuleBars live size="xs" className="text-primary" />}
            {queued ? `${EDIT_AI_LABEL[kind].button} · 차례를 기다리는 중이에요` : EDIT_AI_LABEL[kind].running}
          </p>
          <Button className="max-sm:h-11" type="button" variant="outline" size="xs" onClick={() => cancel.mutate(job.id)} loading={cancel.isPending}>
            취소
          </Button>
        </div>
        <Progress value={Math.round(job.progress * 100)} indeterminate={queued || job.progress === 0} />
      </div>
    );
  }
  if (job.status === "failed" && job.error) return <ErrorNotice title={`${EDIT_AI_LABEL[kind].button}를 마치지 못했어요`} error={job.error} />;
  if (job.status === "canceled") return <p className="text-sm text-muted-foreground">{EDIT_AI_LABEL[kind].button}를 취소했어요.</p>;
  return null;
}

// ───────────────────────── 불러오기 ─────────────────────────

function ImportArea({ projectId, media, data }: { projectId: string; media: MediaDTO; data: EditResponse }) {
  const imp = useImportEdit(projectId, media.id);
  const fileRef = React.useRef<HTMLInputElement>(null);
  const [pasting, setPasting] = React.useState(false);
  const [text, setText] = React.useState("");
  const [fileError, setFileError] = React.useState<string | null>(null);
  const edit = data.edit;
  const busy = imp.isPending;
  const pasteId = `edit-paste-${media.id}`;

  const onFile = async (f: File | undefined) => {
    setFileError(null);
    if (!f) return;
    if (f.size > MAX_IMPORT_CHARS) {
      setFileError("파일이 너무 커요. 1MB 이하의 자막·텍스트 파일로 불러와 주세요.");
      return;
    }
    const body = await readTextFile(f);
    imp.mutate({ from: "text", text: body, fileName: f.name });
  };

  const sourceText =
    edit.source === "import"
      ? `불러온 자막 · ${edit.sourceName ?? "파일"}`
      : edit.transcriptVersion !== null
        ? `전사문 v${edit.transcriptVersion}`
        : "전사문 없음";

  return (
    <div className="grid gap-3" data-testid="edit-import">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
        <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm">
          <span className="text-muted-foreground">지금 목록</span>
          <span className="min-w-0 font-medium [overflow-wrap:anywhere]" data-testid="edit-source">
            {sourceText}
          </span>
          {edit.sourceIsDemo && edit.source === "transcript" ? <DemoBadge reason="데모 전사문으로 만든 목록이에요" /> : null}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Button className="max-sm:h-11" type="button" variant="outline" size="sm" onClick={() => fileRef.current?.click()} disabled={busy} data-testid="edit-import-file">
            <FileUp aria-hidden /> 파일 불러오기
          </Button>
          <Button className="max-sm:h-11" type="button" variant="ghost" size="sm" onClick={() => setPasting((v) => !v)} aria-expanded={pasting} aria-controls={pasteId} data-testid="edit-import-paste">
            <ClipboardPaste aria-hidden /> 붙여 넣기
          </Button>
          {edit.source === "import" || edit.transcriptChanged ? (
            <Button className="max-sm:h-11" type="button" variant="ghost" size="sm" onClick={() => imp.mutate({ from: "transcript" })} disabled={busy} data-testid="edit-import-transcript">
              <RotateCcw aria-hidden /> 전사문에서 다시 불러오기
            </Button>
          ) : null}
        </div>
      </div>
      <input
        ref={fileRef}
        type="file"
        hidden
        accept=".srt,.vtt,.txt,text/plain,application/x-subrip,text/vtt"
        data-testid="edit-import-input"
        onChange={(e) => {
          void onFile(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
        <Info className="mt-px size-3.5 shrink-0" aria-hidden />
        <span>SRT·VTT 자막, 클로바노트·Whisper 텍스트, ‘[00:04] 문장’처럼 시간이 붙은 글을 받아요. 불러오면 지금 목록을 바꿔요.</span>
      </p>
      {edit.transcriptChanged ? (
        <p className="flex flex-wrap items-center gap-2 text-sm" data-testid="edit-transcript-changed">
          <Badge variant="warning" dot>
            전사문이 바뀜
          </Badge>
          <span className="text-muted-foreground">목록을 만든 뒤 전사문을 고쳤어요. 다시 불러오면 같은 문장의 삭제 표시는 그대로 남아요.</span>
        </p>
      ) : null}
      {pasting ? (
        <div className="grid gap-2" id={pasteId}>
          <label htmlFor={`${pasteId}-text`} className="text-sm font-medium">
            자막·텍스트 붙여 넣기
          </label>
          <Textarea id={`${pasteId}-text`} rows={6} value={text} onChange={(e) => setText(e.target.value)} placeholder={"1\n00:00:04,000 --> 00:00:07,500\n안녕하세요, 오늘은 …"} data-testid="edit-paste-text" />
          <div className="flex flex-wrap items-center gap-2">
            <Button className="max-sm:h-11" type="button" variant="outline" size="sm" disabled={!text.trim() || busy} loading={busy} onClick={() => imp.mutate({ from: "text", text, fileName: null }, { onSuccess: () => { setPasting(false); setText(""); } })} data-testid="edit-paste-submit">
              불러오기
            </Button>
            <Button className="max-sm:h-11" type="button" variant="ghost" size="sm" onClick={() => setPasting(false)}>
              닫기
            </Button>
          </div>
        </div>
      ) : null}
      {fileError ? <ErrorNotice title="불러오지 못했어요" error={{ code: "IMPORT_TOO_LARGE", message: fileError }} /> : null}
      {imp.error ? <ErrorNotice title="불러오지 못했어요" error={toErrorInfo(imp.error, "IMPORT_FAILED")} /> : null}
    </div>
  );
}

// ───────────────────────── 숫자 4칸 ─────────────────────────

function StatCell({ label, value, testId }: { label: string; value: React.ReactNode; testId: string }) {
  return (
    <div className="grid gap-0.5 px-4 py-3" data-testid={testId}>
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="tabular text-lg font-semibold">{value}</dd>
    </div>
  );
}

function Stats({ lines, durationMs }: { lines: EditLine[]; durationMs: number }) {
  const s = editStats(lines, durationMs);
  return (
    <dl
      className="grid grid-cols-2 overflow-hidden rounded-xl border bg-card sm:grid-cols-4 [&>div:nth-child(even)]:border-l [&>div:nth-child(n+3)]:border-t sm:[&>div:nth-child(n+2)]:border-l sm:[&>div:nth-child(n+3)]:border-t-0"
      data-testid="edit-stats"
    >
      <StatCell label="전체 자막 줄" value={`${s.total}줄`} testId="edit-stat-total" />
      <StatCell label="삭제 표시" value={`${s.cut}줄`} testId="edit-stat-cut" />
      <StatCell label="원본 발화 길이" value={formatClock(s.speechMs)} testId="edit-stat-speech" />
      <StatCell label="남길 길이" value={formatClock(s.keptMs)} testId="edit-stat-kept" />
    </dl>
  );
}

// ───────────────────────── 표 ─────────────────────────

function reasonOf(l: EditLine): string | null {
  if (!l.cut) return null;
  return l.reason ? CUT_REASON_LABEL[l.reason] : MANUAL_REASON_LABEL;
}

function LineTable({ lines, onToggle }: { lines: EditLine[]; onToggle: (line: EditLine) => void }) {
  const [active, setActive] = React.useState(0);
  const refs = React.useRef<Array<HTMLButtonElement | null>>([]);
  const longForm = lines.some((l) => (l.startMs ?? 0) >= 3_600_000);
  const current = Math.min(active, Math.max(0, lines.length - 1));

  const move = (to: number) => {
    const i = Math.max(0, Math.min(lines.length - 1, to));
    setActive(i);
    refs.current[i]?.focus();
  };

  const onKeyDown = (e: React.KeyboardEvent, i: number) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      move(i + 1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      move(i - 1);
    } else if (e.key === "Home") {
      e.preventDefault();
      move(0);
    } else if (e.key === "End") {
      e.preventDefault();
      move(lines.length - 1);
    }
  };

  return (
    <div className="overflow-hidden rounded-xl border bg-card" data-testid="edit-table">
      <div className="grid grid-cols-[3.5rem_minmax(0,1fr)_auto] gap-x-3 border-b bg-muted px-3 py-2 text-xs font-medium text-muted-foreground sm:grid-cols-[4rem_minmax(0,1fr)_6rem]" aria-hidden>
        <span>시간</span>
        <span>자막 줄</span>
        <span className="text-right sm:text-left">사유</span>
      </div>
      <ul className="max-h-[28rem] overflow-y-auto overscroll-contain" aria-label="자막 줄 — 누르면 유지와 삭제가 바뀌어요">
        {lines.map((l, i) => {
          const reason = reasonOf(l);
          const time = lineTime(l, longForm);
          return (
            <li key={l.id} className="border-b last:border-b-0 [contain-intrinsic-size:auto_52px] [content-visibility:auto]">
              <button
                ref={(el) => {
                  refs.current[i] = el;
                }}
                type="button"
                tabIndex={i === current ? 0 : -1}
                aria-pressed={l.cut}
                aria-label={`${time}${l.speaker ? ` ${l.speaker}` : ""} ${l.text} — ${l.cut ? `삭제${reason ? `, 사유 ${reason}` : ""}` : "유지"}`}
                onClick={() => {
                  setActive(i);
                  onToggle(l);
                }}
                onFocus={() => setActive(i)}
                onKeyDown={(e) => onKeyDown(e, i)}
                className={cn(
                  "grid min-h-11 w-full grid-cols-[3.5rem_minmax(0,1fr)_auto] items-start gap-x-3 px-3 py-2.5 text-left transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:grid-cols-[4rem_minmax(0,1fr)_6rem]",
                  l.cut && "bg-muted",
                )}
                data-testid="edit-line"
                data-line-id={l.id}
                data-cut={l.cut ? "true" : "false"}
              >
                <span className="tabular pt-0.5 text-xs text-subtle-foreground">{time}</span>
                <span className={cn("min-w-0 text-base [overflow-wrap:anywhere]", l.cut && "text-muted-foreground line-through")}>
                  {l.speaker ? <span className="mr-1.5 text-sm font-medium text-muted-foreground no-underline">{l.speaker}</span> : null}
                  {l.text}
                </span>
                <span className="flex justify-end pt-0.5 sm:justify-start">
                  {reason ? (
                    <Badge variant={l.by === "user" ? "neutral" : "outline"} data-testid="edit-line-reason">
                      {reason}
                    </Badge>
                  ) : null}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// ───────────────────────── 묶음 ─────────────────────────

const AI_ICONS: Record<EditAiKind, React.ElementType> = { cuts: ScissorsLineDashed, highlights: Sparkles, scripts: TextQuote };

export function EditListBlock({ projectId, media, data }: { projectId: string; media: MediaDTO; data: EditResponse }) {
  const toggle = useToggleLines(projectId, media.id);
  const clear = useClearMarks(projectId, media.id);
  const start = useStartEditAi(projectId, media.id);
  const edit = data.edit;
  const lines = edit.lines;
  const hasCut = lines.some((l) => l.cut);
  const meta = edit.cutMeta;

  return (
    <div className="grid grid-cols-1 gap-4" data-testid="edit-list">
      <ImportArea projectId={projectId} media={media} data={data} />

      {lines.length ? (
        <>
          <Stats lines={lines} durationMs={data.durationMs} />

          <div className="grid gap-2">
            <div className="flex flex-wrap items-center gap-2" data-testid="edit-toolbar">
              {(["cuts", "highlights", "scripts"] as const).map((kind) => {
                const Icon = AI_ICONS[kind];
                const running = isJobActive(data.jobs[kind]);
                return (
                  <Button className="max-sm:h-11"
                    key={kind}
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => start.mutate(kind)}
                    loading={running || (start.isPending && start.variables === kind)}
                    disabled={running}
                    data-testid={`edit-ai-${kind}`}
                  >
                    <Icon aria-hidden /> {EDIT_AI_LABEL[kind].button}
                  </Button>
                );
              })}
              <Button className="max-sm:h-11" type="button" variant="ghost" size="sm" onClick={() => clear.mutate(undefined)} disabled={!hasCut || clear.isPending} data-testid="edit-clear">
                <Eraser aria-hidden /> 삭제 표시 모두 해제
              </Button>
            </div>
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
              {data.ai.isDemo ? <DemoBadge /> : null}
              <span>줄을 누르면 유지/삭제가 바뀌어요. AI가 표시한 줄에는 사유가 붙어요.</span>
              {data.ai.isDemo && data.ai.reason ? <span data-testid="edit-ai-demo-reason">{data.ai.reason}</span> : null}
              {!data.ai.isDemo && !data.ai.configured && data.ai.reason ? <span data-testid="edit-ai-missing-reason">{data.ai.reason}</span> : null}
            </p>
            {meta ? (
              <p className="text-xs text-muted-foreground" data-testid="edit-cut-meta">
                마지막 표시: {meta.isDemo ? "데모 규칙" : meta.provider} · <span className="tabular">{formatDateTime(meta.at)}</span>
                {meta.dropped ? <span> · 목록에 없는 줄 번호 {meta.dropped}개는 버렸어요</span> : null}
              </p>
            ) : null}
            {start.error ? <ErrorNotice title="시작하지 못했어요" error={toErrorInfo(start.error, "EDIT_AI_FAILED")} /> : null}
            {clear.error ? <ErrorNotice title="해제하지 못했어요" error={toErrorInfo(clear.error, "EDIT_CLEAR_FAILED")} /> : null}
            {toggle.error ? <ErrorNotice title="표시를 저장하지 못했어요" error={toErrorInfo(toggle.error, "EDIT_TOGGLE_FAILED")} /> : null}
            <EditAiJobLine kind="cuts" job={data.jobs.cuts} />
          </div>

          <LineTable lines={lines} onToggle={(l) => toggle.toggle(l.id, !l.cut)} />

          <ApprovalCheck
            approvalKey="cut"
            data={data}
            projectId={projectId}
            mediaId={media.id}
            disabled={!hasCut}
            hint={hasCut ? `삭제 표시 ${lines.filter((l) => l.cut).length}줄 · 체크하면 아래에서 컷을 반영한 파일을 만들 수 있어요` : "뺄 줄을 표시하면 체크할 수 있어요"}
          />
        </>
      ) : (
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground" data-testid="edit-empty">
          <Info className="size-4 shrink-0" aria-hidden />
          <span>아직 자막 줄이 없어요. 받아쓰기를 마치거나 자막·텍스트를 불러오면 줄 단위로 고를 수 있어요.</span>
        </p>
      )}
    </div>
  );
}

