"use client";

import * as React from "react";
import Link from "next/link";
import { Progress as ProgressPrimitive } from "radix-ui";
import { AlertTriangle, Check, ChevronDown, Info, Mic, Square } from "lucide-react";
import { Logo } from "@/components/layout/logo";
import { CapsuleBars } from "@/components/common/capsule-bars";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox, Skeleton } from "@/components/ui/controls";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Field, Input, Textarea } from "@/components/ui/input";
import { ApiError } from "@/lib/client/api";
import { LEGAL_PATHS } from "@/lib/public-paths";
import { answersCopyText, buildResultMailPreview, canInsertFollowup, CONFIRM_STEP, hasAnswer, isEmail } from "@/lib/pre-interview/shared";
import type { PreChannel, PreItemDTO, PrePublicStateDTO } from "@/lib/types";
import { cn } from "@/lib/utils";
import type { PreAdapter } from "./adapter";
import { canRecordAudio, useSpeechAnswer } from "./use-speech-answer";

type Phase = "loading" | "unavailable" | "closed" | "start" | "ask" | "confirm" | "done";
type SaveStatus = "idle" | "saving" | "saved" | "retrying" | "failing";

/** 꼬리 질문을 기다리는 시간 — 넘으면 꼬리 질문 없이 다음 질문으로 */
const FOLLOWUP_WAIT_MS = 10_000;
/** 글을 멈추고 이만큼 지나면 저장한다 */
const SAVE_DEBOUNCE_MS = 700;
/** 이만큼 잇달아 실패하면 출연자에게 알린다(그 전에는 조용히 다시 저장한다) */
const SAVE_ALERT_AFTER = 3;

/** 서버가 준 한국어 안내는 그대로, 브라우저가 낸 영어 오류는 상황에 맞는 한국어 안내로 */
function readableError(err: unknown, fallback: string): string {
  if (err instanceof ApiError && err.code.startsWith("HTTP_")) return fallback;
  const message = err instanceof Error ? err.message : "";
  return /[가-힣]/.test(message) ? message : fallback;
}

/** 다시 저장해도 소용없는 실패(링크가 바뀌었거나 이미 보냄) */
function isFinalSaveError(err: unknown): boolean {
  return err instanceof ApiError && [404, 409, 410].includes(err.status);
}

function clock(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function itemTag(item: PreItemDTO): string {
  return item.kind === "followup" ? "꼬리 질문" : `질문 ${item.number}`;
}

/** 서버 상태 → 화면 단계와 질문 위치(이어 하기) */
function resumePoint(data: PrePublicStateDTO): { phase: Phase; index: number } {
  if (data.state !== "open") return { phase: "closed", index: 0 };
  if (!data.run?.consented) return { phase: "start", index: 0 };
  if (data.run.status === "completed") return { phase: "done", index: 0 };
  if (!data.items.length) return { phase: "start", index: 0 };
  if (data.run.lastStep === CONFIRM_STEP) return { phase: "confirm", index: data.items.length - 1 };
  const at = data.items.findIndex((i) => i.key === data.run?.lastStep);
  return { phase: "ask", index: at >= 0 ? at : 0 };
}

/**
 * 출연자 사전 인터뷰(휴대폰 우선) — 시작(동의) → 한 화면에 한 질문 → 확인(원고 받을 이메일) → 완료.
 * 답은 적는 대로 자동 저장되고, 같은 링크로 다시 열면 마지막 자리에서 이어서 한다.
 * `adapter` 가 memory 면 담당자의 미리보기 — 아무것도 저장하지 않는다.
 */
export function PreInterviewFlow({ adapter, embedded = false }: { adapter: PreAdapter; embedded?: boolean }) {
  const [phase, setPhase] = React.useState<Phase>("loading");
  const [data, setData] = React.useState<PrePublicStateDTO | null>(null);
  const [items, setItems] = React.useState<PreItemDTO[]>([]);
  const [drafts, setDrafts] = React.useState<Record<string, string>>({});
  const [index, setIndex] = React.useState(0);
  const [name, setName] = React.useState("");
  const [consentUse, setConsentUse] = React.useState(false);
  const [consentSpeech, setConsentSpeech] = React.useState(false);
  const [joining, setJoining] = React.useState(false);
  const [advancing, setAdvancing] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [email, setEmail] = React.useState("");
  const [emailError, setEmailError] = React.useState<string | null>(null);
  const [listOpen, setListOpen] = React.useState(false);
  const [resumed, setResumed] = React.useState(false);
  const [speechOn, setSpeechOn] = React.useState(false);
  const [saveStatus, setSaveStatus] = React.useState<SaveStatus>("idle");
  const [saveFatal, setSaveFatal] = React.useState<string | null>(null);
  const [copied, setCopied] = React.useState<"idle" | "done" | "failed">("idle");
  const headingRef = React.useRef<HTMLHeadingElement>(null);
  const focusNext = React.useRef(false);

  // ── 자동 저장 ──
  const pending = React.useRef(new Map<string, { text?: string; skipped?: boolean }>());
  const pendingStep = React.useRef<string | null>(null);
  const failures = React.useRef(0);
  const saveTimer = React.useRef<number | null>(null);
  const inflight = React.useRef<Promise<boolean> | null>(null);
  const fatalRef = React.useRef(false);
  /** 다시 저장 예약이 부를 최신 flush */
  const flushRef = React.useRef<() => Promise<boolean>>(async () => true);

  const flush = React.useCallback(async (): Promise<boolean> => {
    if (saveTimer.current) {
      window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    while (inflight.current) await inflight.current;
    if (fatalRef.current) return false;
    if (!pending.current.size && pendingStep.current === null) return true;
    const run = (async () => {
      setSaveStatus("saving");
      try {
        for (const [key, value] of [...pending.current]) {
          await adapter.save({ key, ...value });
          if (pending.current.get(key) === value) pending.current.delete(key);
        }
        const step = pendingStep.current;
        if (step !== null) {
          await adapter.save({ step });
          if (pendingStep.current === step) pendingStep.current = null;
        }
        failures.current = 0;
        setSaveStatus("saved");
        return true;
      } catch (err) {
        if (isFinalSaveError(err)) {
          fatalRef.current = true;
          setSaveFatal(readableError(err, "이 링크로는 더 저장할 수 없어요. 담당자에게 알려 주세요."));
          setSaveStatus("failing");
          return false;
        }
        failures.current += 1;
        setSaveStatus(failures.current >= SAVE_ALERT_AFTER ? "failing" : "retrying");
        const delay = Math.min(2000 * 2 ** (failures.current - 1), 15_000);
        saveTimer.current = window.setTimeout(() => void flushRef.current(), delay);
        return false;
      }
    })();
    inflight.current = run;
    try {
      return await run;
    } finally {
      inflight.current = null;
    }
  }, [adapter]);
  React.useEffect(() => {
    flushRef.current = flush;
  }, [flush]);

  const scheduleSave = React.useCallback(
    (delay = SAVE_DEBOUNCE_MS) => {
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(() => void flush(), delay);
    },
    [flush],
  );

  // 화면을 닫거나 다른 앱으로 넘어가면 남은 답을 바로 보낸다(창이 닫혀도 요청이 끝나게 keepalive)
  React.useEffect(() => {
    const onHide = () => {
      if (document.visibilityState !== "hidden" || fatalRef.current) return;
      for (const [key, value] of pending.current) void adapter.save({ key, ...value }, { keepalive: true }).catch(() => undefined);
      if (pendingStep.current !== null) void adapter.save({ step: pendingStep.current }, { keepalive: true }).catch(() => undefined);
    };
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  }, [adapter]);

  React.useEffect(
    () => () => {
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
    },
    [],
  );

  // ── 불러오기 ──
  const apply = React.useCallback((next: PrePublicStateDTO) => {
    setData(next);
    setItems(next.items);
    setDrafts(Object.fromEntries(next.items.map((i) => [i.key, i.answer])));
    if (next.run?.email) setEmail((prev) => prev || next.run!.email);
  }, []);

  React.useEffect(() => {
    let alive = true;
    adapter
      .load()
      .then((res) => {
        if (!alive) return;
        apply(res);
        setSpeechOn(res.speechReady && canRecordAudio());
        const point = resumePoint(res);
        setIndex(point.index);
        setPhase(point.phase);
        setResumed(point.phase === "ask" && res.items.some(hasAnswer));
      })
      .catch(() => alive && setPhase("unavailable"));
    return () => {
      alive = false;
    };
  }, [adapter, apply]);

  React.useEffect(() => {
    if (!focusNext.current) return;
    focusNext.current = false;
    headingRef.current?.focus();
  }, [index, phase]);

  const current = items[index];
  const draftOf = (item: PreItemDTO) => drafts[item.key] ?? item.answer;
  const answeredCount = items.filter((i) => draftOf(i).trim()).length;

  const setAnswer = (key: string, text: string) => {
    setDrafts((d) => ({ ...d, [key]: text }));
    setItems((list) => list.map((i) => (i.key === key && i.skipped && text.trim() ? { ...i, skipped: false } : i)));
    pending.current.set(key, { text, skipped: false });
    scheduleSave();
  };

  const speechKey = React.useRef<string | null>(null);
  const speech = useSpeechAnswer({
    upload: (audio, signal) => adapter.speech(speechKey.current ?? "", audio, signal),
    onText: (text) => {
      const key = speechKey.current;
      if (!key) return;
      const before = (drafts[key] ?? "").trim();
      setAnswer(key, before ? `${before}\n${text}` : text);
    },
  });
  const speechBusy = speech.phase !== "idle";

  const moveTo = (nextIndex: number, nextPhase: Phase = "ask") => {
    speech.clearError();
    setError(null);
    setResumed(false);
    focusNext.current = true;
    setIndex(nextIndex);
    setPhase(nextPhase);
    pendingStep.current = nextPhase === "confirm" ? CONFIRM_STEP : (items[nextIndex]?.key ?? null);
    void flush();
  };

  const join = async () => {
    setError(null);
    setJoining(true);
    try {
      const res = await adapter.join({ consent: true, ...(data?.needsName ? { name: name.trim() } : {}) });
      apply(res);
      const point = resumePoint(res);
      focusNext.current = true;
      setIndex(point.index);
      setPhase(point.phase === "start" ? "ask" : point.phase);
      setResumed(point.phase === "ask" && res.items.some(hasAnswer));
    } catch (err) {
      setError(readableError(err, "시작하지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요."));
    } finally {
      setJoining(false);
    }
  };

  const usedFollowups = items.filter((i) => i.kind === "followup").length;
  const followupPossible = (item: PreItemDTO | undefined) =>
    Boolean(
      item &&
        data &&
        canInsertFollowup({
          enabled: data.followup.enabled,
          aiReady: data.followup.enabled,
          kind: item.kind,
          answer: draftOf(item),
          hasFollowup: items.some((i) => i.kind === "followup" && i.questionId === item.questionId),
          used: usedFollowups,
          max: data.followup.max,
        }),
    );

  const next = async () => {
    if (!current || advancing) return;
    const text = draftOf(current).trim();
    if (!text) {
      pending.current.set(current.key, { text: "", skipped: true });
      setItems((list) => list.map((i) => (i.key === current.key ? { ...i, skipped: true } : i)));
    }
    if (text && followupPossible(current)) {
      setAdvancing(true);
      try {
        // 서버가 저장된 답으로 꼬리 질문을 만든다 — 먼저 저장을 끝낸다
        const saved = await flush();
        if (saved) {
          const ctrl = new AbortController();
          const timer = window.setTimeout(() => ctrl.abort(), FOLLOWUP_WAIT_MS);
          const item = await adapter.followup(current.questionId, ctrl.signal).catch(() => null);
          window.clearTimeout(timer);
          if (item && !items.some((i) => i.key === item.key)) {
            const at = index + 1;
            const list = [...items.slice(0, at), item, ...items.slice(at)];
            setItems(list);
            setDrafts((d) => ({ ...d, [item.key]: item.answer }));
            speech.clearError();
            setError(null);
            setResumed(false);
            focusNext.current = true;
            setIndex(at);
            pendingStep.current = item.key;
            void flush();
            return;
          }
        }
      } finally {
        setAdvancing(false);
      }
    }
    if (index >= items.length - 1) moveTo(items.length - 1, "confirm");
    else moveTo(index + 1);
  };

  const submit = async () => {
    const value = email.trim();
    if (!isEmail(value)) {
      setEmailError("이메일 주소를 확인해 주세요.");
      return;
    }
    setEmailError(null);
    setError(null);
    setSubmitting(true);
    try {
      if (!(await flush())) throw new Error("답변을 아직 저장하지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요.");
      const res = await adapter.submit(value);
      apply(res);
      setPhase("done");
      focusNext.current = true;
    } catch (err) {
      setError(readableError(err, "보내지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요."));
    } finally {
      setSubmitting(false);
    }
  };

  const copyAnswers = async () => {
    const text = answersCopyText(
      items.map((i) => ({ ...i, answer: draftOf(i) })),
      data?.channel ?? null,
    );
    try {
      await navigator.clipboard.writeText(text);
      setCopied("done");
    } catch {
      setCopied("failed");
    }
  };

  const channel = data?.channel ?? null;
  const preview = adapter.kind === "memory";

  if (phase === "loading") return <PreShellSkeleton embedded={embedded} />;

  if (phase === "unavailable") {
    return (
      <Shell channel={null} embedded={embedded}>
        <div className="grid gap-3">
          <h1 className="text-xl font-semibold">사전 인터뷰 링크를 열 수 없어요</h1>
          <p className="text-md text-muted-foreground">주소가 잘못됐거나 연결이 잠시 끊겼을 수 있어요. 주소를 다시 확인하거나 조금 뒤에 새로고침해 주세요.</p>
        </div>
      </Shell>
    );
  }

  if (phase === "closed") {
    const revoked = data?.state === "revoked";
    return (
      <Shell channel={channel} embedded={embedded}>
        <div className="grid gap-3" data-testid="pre-closed">
          <h1 className="text-xl font-semibold">{revoked ? "새 링크로 바뀐 주소예요" : "이 링크는 쓸 수 없어요"}</h1>
          <p className="text-md text-muted-foreground">
            {revoked
              ? "담당자가 링크를 새로 만들었어요. 새로 받은 링크로 열면 적어 두신 답에서 이어서 할 수 있어요."
              : "기간이 지난 링크예요. 새 링크가 필요하면 담당자에게 알려 주세요."}
          </p>
        </div>
      </Shell>
    );
  }

  if (phase === "start" && data) {
    const displayName = data.needsName ? "출연자" : data.respondentName;
    return (
      <Shell
        channel={channel}
        embedded={embedded}
        right={
          <Button variant="ghost" className="h-11 px-3 text-sm text-muted-foreground" onClick={() => setListOpen(true)} data-testid="pre-summary" aria-haspopup="dialog">
            <span className="tabular">
              질문 {data.questionCount}개 · 약 {data.minutes}분
            </span>
          </Button>
        }
      >
        {preview ? <PreviewNote /> : null}
        <div className="grid gap-3">
          <h1 ref={headingRef} tabIndex={-1} className="text-xl font-semibold focus:outline-none" data-testid="pre-welcome">
            {displayName}님, 사전 인터뷰에 오신 걸 환영해요
          </h1>
          <p className="text-md text-muted-foreground">
            촬영 전에 {displayName}님의 이야기를 먼저 듣고 싶어요. 질문이 하나씩 나오면 말하듯 편하게 답해 주세요. 정답은 없고, 떠오르는 장면 그대로면 충분해요.
          </p>
        </div>
        <ul className="grid grid-cols-3 gap-2" aria-label="사전 인터뷰 요약">
          <SummaryCell value={`${data.questionCount}개`} label="질문" />
          <SummaryCell value={`${data.minutes}분`} label="예상 시간" />
          <SummaryCell value="자동 저장" label="멈췄다 이어서" />
        </ul>
        <form
          className="grid gap-5 border-t pt-6"
          onSubmit={(e) => {
            e.preventDefault();
            void join();
          }}
        >
          {data.needsName ? (
            <Field label="이름" htmlFor="pre-name">
              <Input id="pre-name" autoComplete="name" className="h-11 text-md" value={name} onChange={(e) => setName(e.target.value)} placeholder="홍길동" data-testid="pre-name" />
            </Field>
          ) : null}
          <ConsentRow id="pre-consent-use" checked={consentUse} onChange={setConsentUse} label="답변을 인터뷰 준비와 원고 작성에 쓰는 데 동의해요." />
          <ConsentRow id="pre-consent-speech" checked={consentSpeech} onChange={setConsentSpeech} label="말로 답하면 글자로 바뀌어 저장돼요. 녹음 파일은 남지 않아요." />
          <p className="text-sm text-muted-foreground">
            답변은 {channel ? `${channel.name} ` : ""}담당자만 봐요.{" "}
            <Link href={LEGAL_PATHS.privacy} className="font-medium text-primary underline-offset-4 hover:underline">
              개인정보 처리 안내
            </Link>
          </p>
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <Button type="submit" size="lg" className="w-full" loading={joining} disabled={!consentUse || !consentSpeech || (data.needsName && !name.trim()) || !data.items.length} data-testid="pre-start">
            인터뷰 시작하기
          </Button>
        </form>
        <QuestionListDialog open={listOpen} onOpenChange={setListOpen} items={items.filter((i) => i.kind === "script")} />
      </Shell>
    );
  }

  if (phase === "ask" && current) {
    const text = draftOf(current);
    const lastLabel = followupPossible(current) ? "다음" : "마치기";
    const forward = !text.trim() ? "건너뛰기" : index >= items.length - 1 ? lastLabel : "다음";
    return (
      <Shell
        channel={channel}
        embedded={embedded}
        right={
          <Button
            variant="ghost"
            className="h-11 gap-1 px-3 text-sm text-muted-foreground"
            onClick={() => setListOpen(true)}
            disabled={speechBusy}
            aria-haspopup="dialog"
            aria-label={`질문 목록 열기, ${items.length}개 중 ${index + 1}번째`}
            data-testid="pre-progress"
          >
            <span className="tabular">
              {index + 1} / {items.length}
            </span>
            <ChevronDown aria-hidden />
          </Button>
        }
        progress={{ value: index + 1, max: items.length }}
        footer={
          <>
            <Button variant="outline" size="lg" className="flex-1" disabled={index === 0 || speechBusy || advancing} onClick={() => moveTo(index - 1)} data-testid="pre-prev">
              이전
            </Button>
            <Button
              variant={text.trim() ? "default" : "outline"}
              size="lg"
              className="flex-1"
              loading={advancing}
              disabled={speechBusy}
              onClick={() => void next()}
              data-testid="pre-next"
            >
              {advancing ? "다음 질문 준비 중" : forward}
            </Button>
          </>
        }
      >
        {preview ? <PreviewNote /> : null}
        {resumed ? (
          <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground" data-testid="pre-resumed">
            <Info className="size-4 shrink-0" aria-hidden />
            지난번에 적은 답을 불러왔어요. 이어서 답하면 돼요.
          </p>
        ) : null}
        <div className="grid gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={current.kind === "followup" ? "info" : "neutral"} data-testid="pre-tag">
              {itemTag(current)}
            </Badge>
            {current.kind === "followup" ? <span className="text-xs text-muted-foreground">앞 답변을 읽고 AI가 하나 더 여쭤봐요</span> : null}
          </div>
          <h1 ref={headingRef} tabIndex={-1} className="text-xl font-semibold leading-snug focus:outline-none" data-testid="pre-question">
            {current.prompt}
          </h1>
        </div>
        <div className="grid gap-3">
          <Field label="내 답변" htmlFor="pre-answer" hint="짧아도 괜찮아요. 떠오르는 장면 하나면 충분해요. 답변은 자동으로 저장돼요.">
            <Textarea
              id="pre-answer"
              key={current.key}
              className="min-h-40 text-md"
              value={text}
              onChange={(e) => setAnswer(current.key, e.target.value)}
              onBlur={() => void flush()}
              placeholder="여기에 적어 주세요. 키보드의 마이크 버튼으로 말해도 돼요."
              readOnly={speech.phase === "transcribing"}
              data-testid="pre-answer"
            />
          </Field>
          <SaveLine status={saveStatus} fatal={saveFatal} />
          {speechOn ? (
            speech.phase === "recording" ? (
              <div className="flex items-center gap-3 rounded-lg border bg-card px-3 py-2" data-testid="pre-speech-recording">
                <CapsuleBars size="sm" live className="text-primary" />
                <span className="tabular text-sm font-medium" role="timer" aria-live="off" data-testid="pre-speech-timer">
                  녹음 중 {clock(speech.elapsed)}
                </span>
                <Button variant="outline" size="lg" className="ml-auto" onClick={speech.stop} data-testid="pre-speech-stop">
                  <Square aria-hidden />
                  멈추기
                </Button>
              </div>
            ) : speech.phase === "transcribing" ? (
              <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground" data-testid="pre-speech-busy">
                <CapsuleBars size="sm" live className="text-primary" />
                글자로 바꾸는 중이에요
              </p>
            ) : (
              <Button
                variant="outline"
                size="lg"
                className="w-full"
                onClick={() => {
                  speechKey.current = current.key;
                  void speech.start();
                }}
                data-testid="pre-speech"
              >
                <Mic aria-hidden />
                말로 답하기
              </Button>
            )
          ) : (
            <p className="text-sm text-muted-foreground" data-testid="pre-speech-off">
              {preview ? "미리보기에서는 말로 답하기를 쓰지 않아요." : "키보드의 마이크 버튼을 누르면 말한 내용이 글자로 적혀요."}
            </p>
          )}
          {speech.error ? (
            <p role="alert" className="text-sm text-destructive">
              {speech.error}
            </p>
          ) : null}
        </div>
        <QuestionListDialog
          open={listOpen}
          onOpenChange={setListOpen}
          items={items}
          draftOf={draftOf}
          currentKey={current.key}
          onPick={(i) => {
            setListOpen(false);
            moveTo(i);
          }}
        />
      </Shell>
    );
  }

  if (phase === "confirm") {
    return (
      <Shell
        channel={channel}
        embedded={embedded}
        progress={{ value: items.length, max: items.length }}
        footer={
          <>
            <Button variant="outline" size="lg" className="flex-1" disabled={submitting} onClick={() => moveTo(0)} data-testid="pre-edit">
              답변 고치기
            </Button>
            <Button size="lg" className="flex-1" loading={submitting} onClick={() => void submit()} data-testid="pre-submit">
              답변 보내기
            </Button>
          </>
        }
      >
        {preview ? <PreviewNote /> : null}
        <div className="grid gap-3">
          <Badge variant="neutral" className="w-fit">
            마지막 단계
          </Badge>
          <h1 ref={headingRef} tabIndex={-1} className="text-xl font-semibold focus:outline-none" data-testid="pre-confirm">
            답변을 확인하고 보내 주세요
          </h1>
          <p className="text-md text-muted-foreground">남겨 주신 답변 {answeredCount}개예요. 고칠 곳이 있으면 &lsquo;답변 고치기&rsquo;로 돌아갈 수 있어요.</p>
        </div>
        <AnswerList items={items} draftOf={draftOf} />
        <Field
          label="원고 받을 이메일"
          htmlFor="pre-email"
          error={emailError}
          hint={data?.run?.email ? "신청할 때 적은 주소예요. 바뀌었다면 고쳐 주세요." : "원고가 준비되면 이 주소로 보내 드려요."}
        >
          <Input
            id="pre-email"
            type="email"
            inputMode="email"
            autoComplete="email"
            className="h-11 text-md"
            value={email}
            aria-invalid={emailError ? true : undefined}
            onChange={(e) => {
              setEmail(e.target.value);
              if (emailError) setEmailError(null);
            }}
            placeholder="name@example.com"
            data-testid="pre-email"
          />
        </Field>
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
      </Shell>
    );
  }

  if (phase === "done") {
    const mail = buildResultMailPreview({ channel, email: data?.run?.email || email });
    return (
      <Shell channel={channel} embedded={embedded}>
        {preview ? <PreviewNote /> : null}
        <div className="grid gap-3">
          <h1 ref={headingRef} tabIndex={-1} className="text-xl font-semibold focus:outline-none" data-testid="pre-done">
            답변을 보냈어요. 고맙습니다.
          </h1>
          <p className="text-md text-muted-foreground">이야기를 나눠 주셔서 고마워요. 이제 스튜디오에서 준비할게요. 이 창은 닫아도 괜찮아요.</p>
        </div>
        <ol className="grid gap-3" aria-label="다음 단계">
          <DoneStep n={1} done title="답변 보내기" detail="방금 끝났어요" />
          <DoneStep n={2} title="스튜디오가 답변 읽기" detail="이야기를 읽고 촬영 대본과 원고를 준비해요" />
          <DoneStep n={3} title="원고 받기" detail="원고가 준비되면 적어 주신 메일로 보내 드려요" />
        </ol>
        <section className="grid gap-2 rounded-lg border bg-card p-4" aria-labelledby="pre-mail-preview" data-testid="pre-mail-preview">
          <h2 id="pre-mail-preview" className="text-xs font-medium text-muted-foreground">
            받는 메일 미리보기
          </h2>
          <p className="font-medium">{mail.subject}</p>
          <dl className="grid gap-0.5 text-sm text-muted-foreground">
            {mail.from ? (
              <div className="flex flex-wrap gap-x-1.5">
                <dt>보낸 사람</dt>
                <dd className="[overflow-wrap:anywhere]">{mail.from}</dd>
              </div>
            ) : null}
            <div className="flex flex-wrap gap-x-1.5">
              <dt>받는 사람</dt>
              <dd className="[overflow-wrap:anywhere]">{mail.to}</dd>
            </div>
          </dl>
          {mail.contact ? <p className="text-sm [overflow-wrap:anywhere]">{mail.contact}</p> : null}
        </section>
        <div className="grid gap-2">
          <Button variant="outline" size="lg" className="w-full" onClick={() => void copyAnswers()} data-testid="pre-copy">
            {copied === "done" ? <Check aria-hidden /> : null}
            {copied === "done" ? "복사했어요" : "내 답변 복사해 두기"}
          </Button>
          <p role="status" className="text-sm text-muted-foreground">
            {copied === "failed" ? "이 브라우저에서는 복사하지 못했어요. 아래 답변을 길게 눌러 직접 복사해 주세요." : null}
          </p>
          {copied === "failed" ? <AnswerList items={items} draftOf={draftOf} /> : null}
        </div>
      </Shell>
    );
  }

  return <PreShellSkeleton embedded={embedded} />;
}

function PreviewNote() {
  return (
    <div role="note" className="flex items-start gap-2.5 rounded-lg border bg-muted/50 px-3 py-2.5 text-sm" data-testid="pre-preview-note">
      <Info className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
      <p>출연자 화면 미리보기예요. 여기서 적은 답은 저장되지 않고, 꼬리 질문·말로 답하기도 부르지 않아요.</p>
    </div>
  );
}

function SummaryCell({ value, label }: { value: string; label: string }) {
  return (
    <li className="grid gap-0.5 rounded-lg border bg-card px-2 py-3 text-center">
      <span className="tabular text-base font-semibold">{value}</span>
      <span className="text-xs text-muted-foreground">{label}</span>
    </li>
  );
}

function ConsentRow({ id, checked, onChange, label }: { id: string; checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <div className="flex items-start gap-3">
      <Checkbox id={id} className="mt-1 size-5" checked={checked} onCheckedChange={(v) => onChange(v === true)} data-testid={id} />
      <label htmlFor={id} className="cursor-pointer text-base leading-relaxed">
        {label}
      </label>
    </div>
  );
}

function SaveLine({ status, fatal }: { status: SaveStatus; fatal: string | null }) {
  if (fatal) {
    return (
      <div role="alert" className="flex items-start gap-2.5 rounded-lg border border-destructive/25 bg-destructive-soft px-3.5 py-3 text-sm">
        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
        <p>{fatal}</p>
      </div>
    );
  }
  if (status === "failing") {
    return (
      <div role="alert" className="flex items-start gap-2.5 rounded-lg border border-warning/30 bg-warning-soft px-3.5 py-3 text-sm" data-testid="pre-save-failing">
        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
        <p>답변을 저장하지 못하고 있어요. 인터넷 연결을 확인해 주세요. 적은 글은 이 화면에 그대로 있고, 연결되면 다시 저장해요.</p>
      </div>
    );
  }
  return (
    <p aria-live="polite" className="min-h-4 text-xs text-muted-foreground" data-testid="pre-save-status">
      {status === "saving" || status === "retrying" ? "저장하는 중" : status === "saved" ? "저장됐어요" : ""}
    </p>
  );
}

function AnswerList({ items, draftOf }: { items: PreItemDTO[]; draftOf: (i: PreItemDTO) => string }) {
  return (
    <ol className="grid gap-3" data-testid="pre-answer-list">
      {items.map((item) => {
        const text = draftOf(item).trim();
        return (
          <li key={item.key} className="grid gap-1 rounded-lg border bg-card px-3.5 py-3">
            <p className="text-xs font-medium text-muted-foreground">{itemTag(item)}</p>
            <p className="text-sm font-medium">{item.prompt}</p>
            <p className={cn("whitespace-pre-line break-words text-sm", text ? "text-foreground" : "text-muted-foreground")}>{text || "(건너뜀)"}</p>
          </li>
        );
      })}
    </ol>
  );
}

function DoneStep({ n, title, detail, done = false }: { n: number; title: string; detail: string; done?: boolean }) {
  return (
    <li className="flex items-start gap-3">
      <span
        className={cn(
          "grid size-7 shrink-0 place-items-center rounded-full border text-sm font-semibold tabular",
          done ? "border-transparent bg-success-soft text-success" : "bg-card text-muted-foreground",
        )}
        aria-hidden
      >
        {done ? <Check className="size-4" strokeWidth={2.5} /> : n}
      </span>
      <div className="grid gap-0.5">
        <p className="font-medium">
          {title}
          {done ? <span className="sr-only"> (완료)</span> : null}
        </p>
        <p className="text-sm text-muted-foreground">{detail}</p>
      </div>
    </li>
  );
}

function QuestionListDialog({
  open,
  onOpenChange,
  items,
  draftOf,
  currentKey,
  onPick,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  items: PreItemDTO[];
  draftOf?: (i: PreItemDTO) => string;
  currentKey?: string;
  onPick?: (index: number) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-3 p-5">
        <DialogTitle className="text-lg font-semibold">질문 목록</DialogTitle>
        <DialogDescription className="text-sm text-muted-foreground">{onPick ? "누르면 그 질문으로 가요. 적은 답은 그대로 있어요." : `질문 ${items.length}개가 하나씩 나와요.`}</DialogDescription>
        <ol className="grid gap-1.5" data-testid="pre-question-list">
          {items.map((item, i) => {
            const answered = draftOf ? Boolean(draftOf(item).trim()) : false;
            const body = (
              <>
                <span className="flex items-center gap-2 text-xs text-muted-foreground">
                  {itemTag(item)}
                  {item.key === currentKey ? <Badge variant="info">지금</Badge> : answered ? <Badge variant="success">답함</Badge> : draftOf && item.skipped ? <Badge variant="neutral">건너뜀</Badge> : null}
                </span>
                <span className="text-sm">{item.prompt}</span>
              </>
            );
            return (
              <li key={item.key}>
                {onPick ? (
                  <button
                    type="button"
                    className="press grid min-h-11 w-full gap-1 rounded-lg border bg-card px-3 py-2.5 text-left hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                    aria-current={item.key === currentKey ? "step" : undefined}
                    onClick={() => onPick(i)}
                  >
                    {body}
                  </button>
                ) : (
                  <div className="grid gap-1 rounded-lg border bg-card px-3 py-2.5">{body}</div>
                )}
              </li>
            );
          })}
        </ol>
      </DialogContent>
    </Dialog>
  );
}

/** 휴대폰 화면 틀 — 화상 답변(respondent.tsx)의 Shell 과 같은 폭·여백. 머리에는 채널 이름(글자), 아래 고정 버튼 막대 */
function Shell({
  channel,
  right,
  progress,
  footer,
  embedded,
  children,
}: {
  channel: PreChannel | null;
  right?: React.ReactNode;
  progress?: { value: number; max: number };
  footer?: React.ReactNode;
  embedded?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className={cn("flex flex-col bg-background", embedded ? "min-h-full" : "min-h-dvh")}>
      <header className={cn("bg-background", embedded ? "sticky top-0 z-10" : "sticky top-0 z-20")}>
        <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-3 px-4 py-3 sm:px-8">
          {channel ? (
            <p className="min-w-0 truncate text-base font-semibold" data-testid="pre-channel">
              {channel.name}
            </p>
          ) : (
            <Logo height={20} />
          )}
          {right}
        </div>
        {progress ? (
          <ProgressPrimitive.Root
            value={progress.value}
            max={progress.max}
            aria-label="사전 인터뷰 진행"
            aria-valuetext={`${progress.max}개 중 ${progress.value}번째`}
            className="relative h-1 w-full overflow-hidden bg-muted"
            data-testid="pre-progress-bar"
          >
            <ProgressPrimitive.Indicator className="h-full w-full origin-left bg-primary transition-transform duration-500" style={{ transform: `scaleX(${progress.value / Math.max(1, progress.max)})` }} />
          </ProgressPrimitive.Root>
        ) : null}
      </header>
      <main className={cn("mx-auto grid w-full max-w-xl flex-1 content-start gap-6 px-4 pt-4 sm:pt-8", footer ? "pb-6" : "pb-12")}>{children}</main>
      {footer ? (
        <div className={cn("border-t bg-background", embedded ? "sticky bottom-0" : "sticky bottom-0 z-20")}>
          <div className="mx-auto flex w-full max-w-xl gap-2 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3">{footer}</div>
        </div>
      ) : null}
    </div>
  );
}

export function PreShellSkeleton({ embedded = false }: { embedded?: boolean }) {
  return (
    <Shell channel={null} embedded={embedded}>
      <div className="grid gap-3" aria-busy="true" aria-label="사전 인터뷰를 불러오는 중">
        <Skeleton className="h-8 w-2/3" />
        <Skeleton className="h-5 w-1/3" />
        <Skeleton className="mt-4 h-11 w-full" />
        <Skeleton className="h-11 w-full" />
      </div>
    </Shell>
  );
}
