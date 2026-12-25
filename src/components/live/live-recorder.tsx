"use client";

import * as React from "react";
import { toast } from "sonner";
import { AlertTriangle, Download, Info, Mic, MicOff, Pause, Play, Plus, RotateCcw, Square, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Select, Switch } from "@/components/ui/controls";
import { CapsuleBars } from "@/components/common/capsule-bars";
import { planCaptions } from "@/lib/live/captions";
import { formatClock } from "@/lib/live/clock";
import { cn } from "@/lib/utils";
import type { UploadPrefs } from "@/components/media/use-upload-prefs";
import {
  cancelLive,
  closeIfNotRecording,
  cloudCaptionsChosen,
  downloadLocalCaptions,
  finishRecording,
  markQuestion,
  openLive,
  pauseRecording,
  removeMarker,
  resumeRecording,
  retryCaptions,
  selectDevice,
  setCloudCaptions,
  startRecording,
  useLiveLevels,
  useLiveSession,
  type LiveMarkerItem,
  type LiveState,
} from "./live-session";
import { useLiveQuestions, type LiveQuestion } from "./use-live-questions";

/**
 * 녹음 탭 '바로 녹음' — 왼쪽에 녹음(시각·소리 크기·조작)과 실시간 자막, 오른쪽에 질문.
 * 마치면 파일이 녹음 목록으로 올라가고 받아쓰기 → 정리가 이어진다(use-live-uploads.ts).
 */
export function LiveRecorder({ projectId, prefs }: { projectId: string; prefs: UploadPrefs }) {
  const live = useLiveSession();

  // 녹음 탭을 떠날 때 아직 녹음을 시작하지 않았으면 마이크를 닫는다(녹음 중이면 그대로 둔다)
  React.useEffect(() => () => closeIfNotRecording(), []);

  return (
    <div className="enter grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start" data-testid="live-recorder" data-phase={live.phase}>
      <RecordCard live={live} prefs={prefs} projectId={projectId} />
      <QuestionsCard live={live} projectId={projectId} />
      <CaptionsCard live={live} />
    </div>
  );
}

// ───────────────────────── 녹음 ─────────────────────────

const PHASE_CHIP: Record<LiveState["phase"], { label: string; variant: "default" | "neutral" | "warning" | "danger" }> = {
  idle: { label: "녹음 대기", variant: "neutral" },
  preparing: { label: "마이크 여는 중", variant: "neutral" },
  blocked: { label: "녹음할 수 없음", variant: "danger" },
  ready: { label: "녹음 대기", variant: "neutral" },
  recording: { label: "녹음 중", variant: "default" },
  paused: { label: "일시정지", variant: "warning" },
  finishing: { label: "저장하는 중", variant: "neutral" },
};

/** 휴대폰·태블릿(손가락 입력) — 화면이 꺼지면 녹음이 멈출 수 있다는 안내를 더한다 */
function useTouchDevice(): boolean {
  return React.useSyncExternalStore(
    (cb) => {
      if (typeof window === "undefined" || !window.matchMedia) return () => undefined;
      const mq = window.matchMedia("(pointer: coarse)");
      mq.addEventListener?.("change", cb);
      return () => mq.removeEventListener?.("change", cb);
    },
    () => typeof window !== "undefined" && Boolean(window.matchMedia?.("(pointer: coarse)").matches),
    () => false,
  );
}

function RecordCard({ live, prefs, projectId }: { live: LiveState; prefs: UploadPrefs; projectId: string }) {
  const levels = useLiveLevels();
  const touch = useTouchDevice();
  const [confirmDiscard, setConfirmDiscard] = React.useState(false);
  const { phase } = live;
  const active = phase === "recording" || phase === "paused";
  const chip = PHASE_CHIP[phase];

  const helper = (() => {
    if (phase === "preparing") return "브라우저가 마이크 권한을 물으면 허용해 주세요.";
    if (phase === "ready") return prefs.autoOn ? "마치면 녹음 목록에 올라가고 받아쓰기와 정리가 이어서 시작돼요." : "마치면 녹음 목록에 올라가요. 받아쓰기는 목록에서 시작할 수 있어요.";
    const screenNote = touch ? " 휴대폰은 화면이 꺼지거나 다른 앱으로 넘어가면 녹음이 멈출 수 있어요. 녹음하는 동안 이 화면을 켜 두세요." : "";
    if (active && !live.persisted) return `이 브라우저는 녹음을 임시로 적어 둘 수 없어요. 녹음을 마칠 때까지 이 탭을 닫지 마세요.${screenNote}`;
    if (active) return `녹음은 이 브라우저에도 2초마다 적어 두어요. 탭이 닫혀도 녹음 탭에서 되살릴 수 있어요.${screenNote}`;
    if (phase === "finishing") return "녹음 파일을 만들고 있어요.";
    return null;
  })();

  return (
    <section className="grid gap-5 rounded-xl border bg-card p-5 lg:col-start-1 lg:row-start-1" aria-label="바로 녹음">
      <div className="flex items-center justify-between gap-3">
        <Badge variant={chip.variant} dot={phase !== "finishing" && phase !== "preparing"} data-testid="live-phase">
          {phase === "finishing" || phase === "preparing" ? <CapsuleBars live size="xs" /> : null}
          {chip.label}
        </Badge>
        {phase === "ready" || phase === "blocked" || phase === "preparing" ? (
          <Button variant="ghost" size="icon-sm" aria-label="바로 녹음 닫기" onClick={() => void cancelLive()} data-testid="live-close">
            <X />
          </Button>
        ) : null}
      </div>

      {phase === "blocked" ? (
        <div role="alert" className="flex items-start gap-2.5 rounded-lg border border-destructive/25 bg-destructive-soft px-3.5 py-3 text-sm" data-testid="live-blocked">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
          <div className="grid min-w-0 flex-1 gap-2">
            <p className="text-foreground">{live.error}</p>
            <Button variant="outline" size="sm" className="w-fit" onClick={() => void openLive(projectId, prefs.language)}>
              다시 시도
            </Button>
          </div>
        </div>
      ) : (
        <>
          <div className="flex flex-col items-center gap-4 py-2 sm:flex-row sm:justify-center sm:gap-6">
            <span
              className={cn("tabular text-2xl font-semibold leading-none", phase === "paused" && "text-muted-foreground")}
              role="timer"
              aria-label={`녹음 시간 ${formatClock(live.elapsedMs)}`}
              data-testid="live-timer"
            >
              {formatClock(live.elapsedMs)}
            </span>
            <CapsuleBars
              size="xl"
              levels={phase === "paused" || phase === "finishing" ? undefined : (levels ?? undefined)}
              className={cn("text-primary", (phase === "paused" || phase === "finishing" || phase === "preparing") && "opacity-40")}
              label={phase === "recording" ? "마이크 소리 크기" : undefined}
            />
          </div>

          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-center">
            {phase === "ready" || phase === "preparing" ? (
              <Button size="lg" className="sm:min-w-44" disabled={phase !== "ready"} onClick={() => void startRecording()} data-testid="live-start">
                <Mic />
                녹음 시작
              </Button>
            ) : null}
            {phase === "recording" ? (
              <Button variant="outline" size="lg" className="sm:min-w-36" onClick={pauseRecording} data-testid="live-pause">
                <Pause />
                일시정지
              </Button>
            ) : null}
            {phase === "paused" ? (
              <Button variant="outline" size="lg" className="sm:min-w-36" onClick={resumeRecording} data-testid="live-resume">
                <Play />
                이어서 녹음
              </Button>
            ) : null}
            {active || phase === "finishing" ? (
              <Button size="lg" className="sm:min-w-44" loading={phase === "finishing"} disabled={phase === "finishing"} onClick={() => void finishRecording()} data-testid="live-finish">
                {phase === "finishing" ? null : <Square />}
                녹음 마치기
              </Button>
            ) : null}
          </div>

          {live.error ? (
            <p role="alert" className="text-center text-sm text-destructive">
              {live.error}
            </p>
          ) : null}

          {active && live.micMuted ? (
            <div role="alert" className="flex items-start gap-2.5 rounded-lg border border-warning/35 bg-warning-soft px-3.5 py-3 text-sm" data-testid="live-muted">
              <MicOff className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
              <p className="min-w-0 text-foreground">마이크 소리가 들어오지 않아요. 다른 프로그램이 마이크를 쓰고 있거나 마이크가 꺼져 있는지 확인해 주세요. 소리가 다시 들어오면 그대로 이어서 녹음돼요.</p>
            </div>
          ) : null}

          {live.resumed && (active || phase === "ready" || phase === "preparing") ? (
            <p role="status" className="flex items-start gap-2 text-sm text-muted-foreground" data-testid="live-resumed">
              <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span className="min-w-0">
                {live.resumed.kind === "track" ? "마이크 연결이 끊긴" : "녹음이 멈춘"} 앞부분(<span className="tabular">{formatClock(live.resumed.savedMs)}</span>)은 녹음 목록에 따로 올려요. 지금은 이어서 녹음하는 {live.resumed.part}번째 파일이에요.
              </span>
            </p>
          ) : null}

          <div className="flex flex-col gap-3 border-t pt-4 sm:flex-row sm:items-center sm:justify-between">
            <MicLine live={live} />
            {active ? (
              <Button variant="ghost" size="sm" className="w-fit text-muted-foreground hover:text-destructive" onClick={() => setConfirmDiscard(true)} data-testid="live-discard">
                녹음 버리기
              </Button>
            ) : null}
          </div>
          {helper ? <p className="text-sm text-muted-foreground">{helper}</p> : null}
        </>
      )}

      <ConfirmDialog
        open={confirmDiscard}
        onOpenChange={setConfirmDiscard}
        title="이 녹음을 버릴까요?"
        description={`지금까지 녹음한 ${formatClock(live.elapsedMs)}와 질문 표시가 지워지고 되돌릴 수 없어요.`}
        confirmLabel="버리기"
        destructive
        onConfirm={() => {
          setConfirmDiscard(false);
          void cancelLive();
        }}
      />
    </section>
  );
}

function MicLine({ live }: { live: LiveState }) {
  // 지금 쓰는 장치가 목록에 없으면(브라우저 '기본' 장치) 맨 앞에 넣어 선택 상자가 비어 보이지 않게
  const options = live.devices.map((d) => ({ value: d.id, label: d.label }));
  if (live.deviceId && !options.some((o) => o.value === live.deviceId)) options.unshift({ value: live.deviceId, label: live.deviceLabel || "기본 마이크" });
  if (live.phase === "ready" && options.length > 1) {
    return (
      <div className="flex min-w-0 items-center gap-2" data-testid="live-mic">
        <Mic className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <Select
          aria-label="마이크"
          className="h-8 min-w-0 max-w-72 text-sm"
          value={live.deviceId ?? undefined}
          onValueChange={(id) => void selectDevice(id)}
          options={options}
        />
      </div>
    );
  }
  return (
    <p className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground" data-testid="live-mic">
      <Mic className="size-4 shrink-0" aria-hidden />
      <span className="truncate">{live.deviceLabel || "기본 마이크"}</span>
    </p>
  );
}

// ───────────────────────── 질문 ─────────────────────────

function QuestionsCard({ live, projectId }: { live: LiveState; projectId: string }) {
  const { groups, loading, addCustom, removeCustom } = useLiveQuestions(projectId);
  const [adding, setAdding] = React.useState(false);
  const [draft, setDraft] = React.useState("");
  const canMark = live.phase === "recording" || live.phase === "paused";
  const current = live.markers.at(-1)?.text ?? null;
  const total = groups.reduce((n, g) => n + g.questions.length, 0);

  const mark = (text: string) => {
    const m = markQuestion(text);
    if (!m) return;
    toast.success(`${formatClock(m.atMs)} 질문을 표시했어요`, {
      description: m.text,
      action: { label: "되돌리기", onClick: () => removeMarker(m.id) },
    });
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const t = draft.trim();
    if (!t) return;
    addCustom(t);
    if (canMark) mark(t);
    setDraft("");
    setAdding(false);
  };

  // 묶음을 넘어 이어지는 질문 번호
  const starts = groups.map((_, i) => groups.slice(0, i).reduce((sum, g) => sum + g.questions.length, 0));
  return (
    <section className="grid gap-4 rounded-xl border bg-card p-5 lg:col-start-2 lg:row-span-2 lg:row-start-1" aria-label="질문" data-testid="live-questions">
      <div className="grid gap-1">
        <h3 className="flex items-baseline gap-2 text-md font-semibold">
          질문
          {total ? <span className="tabular text-sm font-normal text-muted-foreground">{total}개</span> : null}
        </h3>
        <p className="text-sm text-muted-foreground">{"질문을 꺼낼 때 '이 질문으로'를 누르면 그 시각이 전사문에 질문으로 들어가요."}</p>
      </div>

      {loading ? null : total === 0 ? (
        <p className="rounded-lg bg-muted px-3.5 py-3 text-sm text-muted-foreground">적어 둔 질문이 없어요. 아래에서 질문을 추가하면 녹음하면서 볼 수 있어요.</p>
      ) : (
        <div className="grid gap-4">
          {groups.map((g, gi) => (
            <div key={g.id} className="grid gap-1">
              {groups.length > 1 ? <p className="px-2 text-xs font-medium text-muted-foreground">{g.title}</p> : null}
              <ol className="grid gap-0.5">
                {g.questions.map((q, qi) => {
                  return (
                    <QuestionRow
                      key={q.key}
                      index={starts[gi]! + qi + 1}
                      question={q}
                      marks={live.markers.filter((m) => m.text === q.text)}
                      current={current === q.text}
                      canMark={canMark}
                      onMark={() => mark(q.text)}
                      onRemove={q.source === "custom" ? () => removeCustom(q.text) : undefined}
                    />
                  );
                })}
              </ol>
            </div>
          ))}
        </div>
      )}

      {adding ? (
        <form className="grid gap-2" onSubmit={submit}>
          <Input autoFocus value={draft} maxLength={500} placeholder="질문을 적어 주세요" aria-label="추가할 질문" onChange={(e) => setDraft(e.target.value)} data-testid="live-question-input" />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => (setAdding(false), setDraft(""))}>
              취소
            </Button>
            <Button type="submit" variant="outline" size="sm" disabled={!draft.trim()} data-testid="live-question-add">
              {canMark ? "추가하고 표시" : "추가"}
            </Button>
          </div>
        </form>
      ) : (
        <Button variant="outline" className="w-full" onClick={() => setAdding(true)} data-testid="live-question-new">
          <Plus />
          질문 추가
        </Button>
      )}

      {live.markers.length ? <MarkerLog markers={live.markers} /> : null}
    </section>
  );
}

function QuestionRow({
  index,
  question,
  marks,
  current,
  canMark,
  onMark,
  onRemove,
}: {
  index: number;
  question: LiveQuestion;
  marks: LiveMarkerItem[];
  current: boolean;
  canMark: boolean;
  onMark: () => void;
  onRemove?: () => void;
}) {
  const last = marks.at(-1);
  return (
    <li className={cn("group flex items-start gap-3 rounded-lg px-2 py-2.5 transition-colors", current && "bg-muted")} data-current={current ? "true" : undefined} data-testid="live-question-row">
      <span className={cn("tabular w-5 shrink-0 pt-px text-sm font-medium text-muted-foreground", current && "text-primary")}>{index}.</span>
      <p className="min-w-0 flex-1 text-base text-pretty [word-break:keep-all] [overflow-wrap:anywhere]">{question.text}</p>
      <div className="flex shrink-0 items-center gap-1">
        {last ? (
          <span className="tabular rounded-sm bg-card px-1.5 py-px text-xs text-muted-foreground ring-1 ring-border" title={marks.map((m) => formatClock(m.atMs)).join(" · ")}>
            {formatClock(last.atMs)}
          </span>
        ) : null}
        {canMark && !current ? (
          <Button variant="outline" size="xs" onClick={onMark} data-testid="live-mark">
            이 질문으로
          </Button>
        ) : null}
        {onRemove && !marks.length ? (
          <Button variant="ghost" size="icon-xs" aria-label="이 질문 빼기" className="text-muted-foreground" onClick={onRemove}>
            <X />
          </Button>
        ) : null}
      </div>
    </li>
  );
}

/** 표시한 질문 — 시각 순서. 잘못 누른 것은 여기서 뺀다 */
function MarkerLog({ markers }: { markers: LiveMarkerItem[] }) {
  return (
    <div className="grid gap-1.5 border-t pt-4" data-testid="live-marker-log">
      <p className="text-sm font-medium">표시한 질문 {markers.length}개</p>
      <ul className="grid gap-0.5">
        {[...markers].reverse().map((m) => (
          <li key={m.id} className="flex items-center gap-2 text-sm">
            <span className="tabular w-12 shrink-0 text-xs text-muted-foreground">{formatClock(m.atMs)}</span>
            <span className="min-w-0 flex-1 truncate text-muted-foreground">{m.text}</span>
            <Button variant="ghost" size="icon-xs" aria-label={`${formatClock(m.atMs)} 표시 빼기`} className="text-muted-foreground" onClick={() => removeMarker(m.id)}>
              <X />
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ───────────────────────── 실시간 자막 ─────────────────────────

function CaptionsCard({ live }: { live: LiveState }) {
  const { captions, phase } = live;
  const support = captions.support;
  const cloudOn = typeof window !== "undefined" && cloudCaptionsChosen();
  const plan = planCaptions(support, cloudOn);
  const engine = captions.engine;
  const showCloudSwitch = Boolean(support?.api && support.cloud && support.local !== "available");
  const listRef = React.useRef<HTMLDivElement>(null);
  const stick = React.useRef(true);

  // 맨 아래를 보고 있을 때만 새 줄을 따라 내려간다
  React.useLayoutEffect(() => {
    const el = listRef.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [captions.lines.length, captions.interim]);

  const meta = engine === "local" ? "미리보기 · 이 기기에서 처리" : engine === "cloud" ? "미리보기 · 브라우저 음성 인식 서버" : "꺼짐";

  return (
    <section className="grid gap-4 rounded-xl border bg-card p-5 lg:col-start-1 lg:row-start-2" aria-label="실시간 자막" data-testid="live-captions" data-engine={engine ?? "off"}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 className="text-md font-semibold">실시간 자막</h3>
        <span className="text-xs text-muted-foreground">{meta}</span>
      </div>

      {!support ? null : !support.api ? (
        <p className="text-sm text-muted-foreground">이 브라우저는 실시간 자막을 지원하지 않아요. 녹음과 받아쓰기는 그대로 돼요.</p>
      ) : (
        <>
          {engine ? (
            <div
              ref={listRef}
              className="grid max-h-96 min-h-28 content-start gap-3 overflow-y-auto"
              onScroll={(e) => {
                const el = e.currentTarget;
                stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
              }}
              data-testid="live-caption-lines"
            >
              {captions.lines.length === 0 && !captions.interim ? (
                <p className="text-sm text-muted-foreground">{phase === "recording" ? "말을 시작하면 여기에 자막이 나와요." : "녹음을 시작하면 여기에 자막이 나와요."}</p>
              ) : null}
              <div role="log" aria-label="자막" className="grid gap-3">
                {captions.lines.map((l, i) => (
                  <CaptionRow key={`${l.atMs}-${i}`} atMs={l.atMs} text={l.text} />
                ))}
              </div>
              {captions.interim ? <CaptionRow atMs={captions.interimAtMs ?? live.elapsedMs} text={captions.interim} interim /> : null}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              {plan.canDownload || captions.downloading
                ? "이 컴퓨터 안에서 자막을 만들려면 한국어 음성 인식 파일을 한 번 내려받아야 해요."
                : "녹음을 마치면 받아쓰기가 전사문을 만들어요. 녹음하는 동안 자막을 보려면 아래에서 켜 주세요."}
            </p>
          )}

          {captions.error ? (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <p role="alert" className="text-sm text-destructive">
                {captions.error}
              </p>
              {phase === "recording" && captions.status === "error" ? (
                <Button variant="outline" size="sm" onClick={retryCaptions} data-testid="live-captions-retry">
                  <RotateCcw />
                  자막 다시 켜기
                </Button>
              ) : null}
            </div>
          ) : null}

          {(plan.canDownload || captions.downloading) && engine !== "local" ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" size="sm" loading={captions.downloading} disabled={captions.downloading} onClick={downloadLocalCaptions} data-testid="live-captions-download">
                {captions.downloading ? null : <Download />}
                {captions.downloading ? "기기 안 자막 내려받는 중" : "기기 안 자막 내려받기"}
              </Button>
              <span className="text-xs text-muted-foreground">말소리가 이 컴퓨터 밖으로 나가지 않아요.</span>
            </div>
          ) : null}

          {showCloudSwitch ? (
            <label className="flex cursor-pointer items-start gap-3 rounded-lg border px-3.5 py-3">
              <Switch checked={engine === "cloud"} onCheckedChange={(on) => setCloudCaptions(on)} className="mt-0.5" data-testid="live-captions-cloud" />
              <span className="grid gap-1">
                <span className="text-sm font-medium">브라우저 음성 인식 서버로 자막 보기</span>
                <span className="text-xs text-muted-foreground">
                  켜면 녹음하는 동안 말소리가 브라우저 회사(Chrome 은 Google, Safari 는 Apple)의 음성 인식 서버로 보내져 자막이 만들어져요. 녹음 파일과 전사문은 그대로 스튜디오 서버에서 만들어요.
                </span>
              </span>
            </label>
          ) : null}
        </>
      )}
    </section>
  );
}

function CaptionRow({ atMs, text, interim = false }: { atMs: number; text: string; interim?: boolean }) {
  return (
    <div className="grid grid-cols-[3.5rem_minmax(0,1fr)] gap-3" data-interim={interim ? "true" : undefined}>
      <span className="tabular pt-0.5 text-xs text-muted-foreground">{formatClock(atMs)}</span>
      <p className={cn("text-md leading-7 [word-break:keep-all] [overflow-wrap:anywhere]", interim && "text-muted-foreground")}>{text}</p>
    </div>
  );
}
