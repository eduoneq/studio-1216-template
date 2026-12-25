"use client";

import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link2, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/input";
import { Skeleton, Switch, Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/controls";
import { Badge } from "@/components/ui/badge";
import { ErrorNotice } from "@/components/common/status";
import { EmptyState } from "@/components/common/empty-state";
import { SectionTitle } from "@/components/common/page-header";
import { api } from "@/lib/client/api";
import { formatDate, formatTimestamp } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useAnswerTranscription } from "@/components/interview/use-answer-transcription";
import { ANSWER_LIMIT_MAX_SEC, ANSWER_LIMIT_MIN_SEC, formatAnswerLimit, totalAnswerLimit } from "@/lib/interview/answer-time";
import { PreInterviewPanel } from "@/components/pre-interview/manager-panel";
import { usePreSheet } from "@/components/pre-interview/use-pre-sheet";

interface QuestionDraft {
  prompt: string;
  limitSec: number;
}

interface AnswerView {
  id: string;
  prompt: string;
  kind: "script" | "followup";
  mediaId: string | null;
  transcript: { isDemo: boolean; segmentCount: number } | null;
}

interface RunView {
  id: string;
  name: string;
  status: "in_progress" | "completed";
  answers: AnswerView[];
}

interface InviteView {
  id: string;
  token: string;
  expiresAt: number;
  maxUses: number | null;
  useCount: number;
}

interface SessionView {
  id: string;
  title: string;
  intro: string;
  followupEnabled: boolean;
  followupMax: number;
  questions: Array<{ id: string; prompt: string; limitSec: number }>;
  invites: InviteView[];
  runs: RunView[];
}

interface Payload {
  followupReady: boolean;
  ttsReady: boolean;
  sessions: SessionView[];
}

interface Segment {
  id: string;
  startMs: number | null;
  endMs: number | null;
  speaker: string | null;
  text: string;
}

const TITLE = "화상 답변";
const DESCRIPTION = "인터뷰이가 초대 링크로 들어와 질문을 듣고 혼자 녹화해 답해요";

/** 연결이 빠진 것만 한 줄로 — 키 이름은 설정 화면에서만 보인다 */
function connectionLine(payload: Payload) {
  if (!payload.ttsReady && !payload.followupReady) return "질문은 지금 브라우저 기본 음성으로 읽고, AI 꼬리질문은 연결 후 쓸 수 있어요";
  if (!payload.ttsReady) return "질문은 지금 브라우저 기본 음성으로 읽어요. 서버 음성은 연결 후 쓸 수 있어요";
  if (!payload.followupReady) return "AI 꼬리질문은 연결 후 쓸 수 있어요";
  return null;
}

type InterviewModeChoice = "pre" | "video";
const modeKey = (projectId: string) => `studio1216.interview-mode.${projectId}`;
const subscribeStorage = (cb: () => void) => {
  window.addEventListener("storage", cb);
  return () => window.removeEventListener("storage", cb);
};

/**
 * 녹음 목록 아래 '인터뷰' 영역 — 방식 고르기(사전 인터뷰 | 화상 답변).
 * 고른 방식은 이 브라우저에 기억하고, 기억이 없으면 사전 인터뷰를 시작한 인터뷰만 사전 인터뷰로 연다(기본은 화상 답변).
 */
export function InterviewTab({ projectId }: { projectId: string }) {
  const pre = usePreSheet(projectId);
  const stored = React.useSyncExternalStore(
    subscribeStorage,
    () => window.localStorage.getItem(modeKey(projectId)),
    () => null,
  );
  const [chosen, setChosen] = React.useState<InterviewModeChoice | null>(null);
  const mode: InterviewModeChoice = chosen ?? (stored === "pre" || stored === "video" ? stored : pre.data?.session ? "pre" : "video");
  return (
    <Tabs
      value={mode}
      onValueChange={(v) => {
        const next = v === "pre" ? "pre" : "video";
        setChosen(next);
        try {
          window.localStorage.setItem(modeKey(projectId), next);
        } catch {
          /* 저장소를 못 쓰면 이번 화면에서만 기억한다 */
        }
      }}
      className="grid gap-4"
    >
      <TabsList aria-label="인터뷰 방식" className="justify-self-start" data-testid="interview-mode">
        <TabsTrigger value="pre" data-testid="interview-mode-pre">
          사전 인터뷰
        </TabsTrigger>
        <TabsTrigger value="video" data-testid="interview-mode-video">
          화상 답변
        </TabsTrigger>
      </TabsList>
      <TabsContent value="pre">
        <PreInterviewPanel projectId={projectId} />
      </TabsContent>
      <TabsContent value="video">
        <VideoAnswerTab projectId={projectId} />
      </TabsContent>
    </Tabs>
  );
}

/** '화상 답변' — 질문 편집, 초대 링크, 들어온 응답 */
function VideoAnswerTab({ projectId }: { projectId: string }) {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ["interviews", projectId],
    queryFn: () => api<Payload>(`/api/projects/${projectId}/interviews`),
  });
  const refresh = React.useCallback(() => void qc.invalidateQueries({ queryKey: ["interviews", projectId] }), [qc, projectId]);
  // 서버 받아쓰기가 없으면 받아쓰기 전 답변을 이 브라우저가 차례로 받아쓴다 (데모 전사를 쓰지 않는다)
  const answerMediaIds = React.useMemo(
    () => (query.data?.sessions ?? []).flatMap((s) => s.runs.flatMap((r) => r.answers.flatMap((a) => (a.mediaId ? [a.mediaId] : [])))),
    [query.data],
  );
  const answerStatus = useAnswerTranscription(projectId, answerMediaIds, refresh);
  if (query.error) {
    return (
      <div className="grid gap-4">
        <SectionTitle title={TITLE} />
        <ErrorNotice
          title="화상 답변을 불러오지 못했어요"
          error={{ code: "INTERVIEW_LOAD_FAILED", message: (query.error as Error).message }}
          action={
            <Button size="xs" variant="outline" onClick={() => void query.refetch()}>
              다시 시도
            </Button>
          }
        />
      </div>
    );
  }
  if (query.isLoading || !query.data) {
    return (
      <div className="grid gap-4" aria-busy="true" aria-label="화상 답변을 불러오는 중">
        <SectionTitle title={TITLE} description={DESCRIPTION} />
        <div className="grid gap-6 lg:grid-cols-2 lg:gap-8">
          <Skeleton className="h-72 rounded-xl" />
          <Skeleton className="h-40 rounded-xl" />
        </div>
      </div>
    );
  }
  const session = query.data.sessions[0] ?? null;
  return (
    <InterviewEditor
      key={session?.id ?? "new"}
      projectId={projectId}
      payload={query.data}
      session={session}
      answerStatus={answerStatus}
      onChange={refresh}
    />
  );
}

function InterviewEditor({
  projectId,
  payload,
  session,
  answerStatus,
  onChange,
}: {
  projectId: string;
  payload: Payload;
  session: SessionView | null;
  /** 답변 녹화(mediaId)별 받아쓰기 진행 한 줄 — use-answer-transcription.ts */
  answerStatus: Record<string, string>;
  onChange: () => void;
}) {
  const [title, setTitle] = React.useState(session?.title ?? TITLE);
  const [intro, setIntro] = React.useState(session?.intro ?? "");
  const [followup, setFollowup] = React.useState(session?.followupEnabled ?? false);
  const [followupMax, setFollowupMax] = React.useState(session?.followupMax ?? 1);
  const [questions, setQuestions] = React.useState<QuestionDraft[]>(
    session?.questions.map((q) => ({ prompt: q.prompt, limitSec: q.limitSec })) ?? [{ prompt: "", limitSec: 90 }],
  );
  const [once, setOnce] = React.useState(true);
  const [days, setDays] = React.useState(7);
  const [saving, setSaving] = React.useState(false);
  const [inviting, setInviting] = React.useState(false);
  const [openRun, setOpenRun] = React.useState<string | null>(null);
  const [segments, setSegments] = React.useState<Segment[]>([]);
  const [mediaId, setMediaId] = React.useState<string | null>(null);
  const videoRef = React.useRef<HTMLVideoElement>(null);
  const connection = connectionLine(payload);

  const save = async () => {
    setSaving(true);
    try {
      await api(`/api/projects/${projectId}/interviews`, {
        method: "POST",
        json: { id: session?.id, title, intro, followupEnabled: followup, followupMax, questions },
      });
      toast.success("질문을 저장했어요");
      onChange();
    } finally {
      setSaving(false);
    }
  };

  const invite = async () => {
    if (!session) return;
    setInviting(true);
    try {
      const res = await api<{ token: string }>(`/api/projects/${projectId}/interviews/${session.id}/invites`, {
        method: "POST",
        json: { days, once },
      });
      const copied = await navigator.clipboard
        .writeText(`${location.origin}/i/${res.token}`)
        .then(() => true)
        .catch(() => false);
      if (copied) toast.success("초대 링크를 만들고 복사했어요");
      else toast.success("초대 링크를 만들었어요. 아래 목록에서 주소를 복사해 주세요");
      onChange();
    } finally {
      setInviting(false);
    }
  };

  const run = session?.runs.find((item) => item.id === openRun) ?? null;
  const openAnswer = async (id: string) => {
    setMediaId(id);
    const transcript = await api<{ transcript: { segments: Segment[] } | null }>(`/api/media/${id}/transcript`);
    setSegments(transcript.transcript?.segments ?? []);
  };
  const onTime = () => {
    const t = (videoRef.current?.currentTime ?? 0) * 1000;
    const hit = segments.find((s) => (s.startMs ?? 0) <= t && t < (s.endMs ?? Number.POSITIVE_INFINITY));
    document.querySelectorAll<HTMLElement>("[data-iv-seg]").forEach((el) => {
      el.dataset.active = el.dataset.ivSeg === hit?.id ? "true" : "false";
    });
  };

  return (
    <div className="grid gap-4" data-testid="interview-admin">
      <SectionTitle title={TITLE} description={DESCRIPTION} />
      {connection ? (
        <p className="text-sm leading-6 text-muted-foreground" data-testid="interview-connection">
          <Badge variant="warning" dot className="mr-2 align-[1px]">
            연결 필요
          </Badge>
          {connection}
          <Link href="/settings" className="ml-2 whitespace-nowrap font-medium text-primary underline-offset-4 hover:underline">
            설정 보기
          </Link>
        </p>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:gap-8">
        {/* 질문 편집 */}
        <form
          className="grid content-start gap-5 rounded-xl border bg-card p-4 sm:p-5"
          aria-label="화상 답변 질문"
          onSubmit={(e) => {
            e.preventDefault();
            void save().catch((err: Error) => toast.error(err.message));
          }}
        >
          <Field label="이름" htmlFor="iv-title">
            <Input id="iv-title" value={title} onChange={(e) => setTitle(e.target.value)} data-testid="interview-session-title" />
          </Field>
          <Field label="안내문" htmlFor="iv-intro" hint="인터뷰이가 참여 전에 읽어요">
            <Textarea id="iv-intro" value={intro} onChange={(e) => setIntro(e.target.value)} rows={2} placeholder="예: 편한 곳에서 답해 주세요. 한 질문에 1분 정도면 충분해요." />
          </Field>

          <fieldset className="grid gap-2">
            <legend className="mb-1.5 flex w-full items-center justify-between text-sm font-medium">
              <span>질문</span>
              <span className="text-xs font-normal text-muted-foreground">답변 시간(초)</span>
            </legend>
            <ol className="grid gap-2">
              {questions.map((q, i) => (
                <li key={i} className="grid grid-cols-[minmax(0,1fr)_5rem_2.25rem] items-center gap-2">
                  <Input
                    aria-label={`질문 ${i + 1}`}
                    value={q.prompt}
                    placeholder={`질문 ${i + 1}`}
                    onChange={(e) => setQuestions(questions.map((item, n) => (n === i ? { ...item, prompt: e.target.value } : item)))}
                    data-testid="interview-question-input"
                  />
                  <Input
                    aria-label={`질문 ${i + 1} 답변 시간(초)`}
                    title={Number.isFinite(q.limitSec) && q.limitSec > 0 ? formatAnswerLimit(q.limitSec) : undefined}
                    type="number"
                    min={ANSWER_LIMIT_MIN_SEC}
                    max={ANSWER_LIMIT_MAX_SEC}
                    className="tabular"
                    value={q.limitSec}
                    onChange={(e) => setQuestions(questions.map((item, n) => (n === i ? { ...item, limitSec: Number(e.target.value) } : item)))}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="text-muted-foreground"
                    aria-label={`질문 ${i + 1} 지우기`}
                    disabled={questions.length === 1}
                    onClick={() => setQuestions(questions.filter((_, n) => n !== i))}
                  >
                    <Trash2 />
                  </Button>
                </li>
              ))}
            </ol>
            <Button type="button" variant="ghost" size="sm" className="-ml-2 justify-self-start" onClick={() => setQuestions([...questions, { prompt: "", limitSec: 90 }])}>
              <Plus /> 질문 추가
            </Button>
            <p className="text-sm text-muted-foreground [word-break:keep-all]" data-testid="interview-limit-note">
              답변 시간 합계 <span className="tabular font-medium text-foreground">{formatAnswerLimit(totalAnswerLimit(questions))}</span>
              {" · "}질문마다 답변 시간이 끝나면 녹화가 저절로 끝나고 다음 질문으로 넘어가요. 길게 들을 질문은 {ANSWER_LIMIT_MAX_SEC}초({formatAnswerLimit(ANSWER_LIMIT_MAX_SEC)})까지 늘릴 수 있어요.
            </p>
          </fieldset>

          <div className="grid gap-2 border-t pt-4">
            <div className="flex items-center justify-between gap-3">
              <label htmlFor="iv-followup" className="text-base font-medium">
                AI 꼬리질문
              </label>
              <Switch id="iv-followup" checked={followup} onCheckedChange={setFollowup} />
            </div>
            {followup ? (
              <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                <span>답변을 듣고 짧은 질문을 이어서 해요 · 최대</span>
                <Input className="tabular h-8 w-16" type="number" min={1} max={3} value={followupMax} aria-label="AI 꼬리질문 최대 개수" onChange={(e) => setFollowupMax(Number(e.target.value))} />
                <span>개</span>
                {payload.followupReady ? null : <Badge variant="warning">연결 필요</Badge>}
              </div>
            ) : null}
          </div>

          <Button type="submit" variant="outline" className="justify-self-start" loading={saving} data-testid="interview-save">
            질문 저장
          </Button>
        </form>

        <div className="grid content-start gap-8">
          {/* 초대 링크 */}
          <section className="grid gap-3" aria-labelledby="iv-invite-title">
            <h3 id="iv-invite-title" className="text-base font-semibold">
              초대 링크
            </h3>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
              <div className="flex h-9 items-center gap-2">
                <Switch id="iv-multi" checked={!once} onCheckedChange={(v) => setOnce(!v)} />
                <label htmlFor="iv-multi" className="cursor-pointer text-sm">
                  여러 명이 쓰기
                </label>
              </div>
              <div className="flex h-9 items-center gap-2 text-sm">
                <label htmlFor="iv-days">유효 기간</label>
                <Input id="iv-days" type="number" min={1} max={30} className="tabular w-16" value={days} onChange={(e) => setDays(Number(e.target.value))} />
                <span className="text-muted-foreground">일</span>
              </div>
              <Button type="button" variant="secondary" disabled={!session} loading={inviting} onClick={() => void invite().catch((err: Error) => toast.error(err.message))} data-testid="interview-invite">
                <Link2 /> 초대 링크 만들기
              </Button>
            </div>
            {!session ? <p className="text-sm text-muted-foreground">질문을 저장하면 링크를 만들 수 있어요</p> : null}
            {session?.invites.length ? (
              <ul className="grid divide-y rounded-lg border bg-card">
                {session.invites.map((item) => (
                  <li key={item.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm" data-testid="interview-link">
                    <span className="min-w-0 flex-1 basis-48 truncate font-medium select-all">/i/{item.token}</span>
                    <span className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
                      <span>{item.maxUses === 1 ? "한 명용" : "여러 명용"}</span>
                      <span aria-hidden>·</span>
                      <span className="tabular">참여 {item.useCount}명</span>
                      <span aria-hidden>·</span>
                      <span className="tabular">{formatDate(item.expiresAt)}까지</span>
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
          </section>

          {/* 들어온 응답 */}
          <section className="grid gap-3" aria-labelledby="iv-runs-title">
            <h3 id="iv-runs-title" className="text-base font-semibold">
              응답 {session?.runs.length ? <span className="tabular font-normal text-muted-foreground">{session.runs.length}</span> : null}
            </h3>
            {session?.runs.length ? (
              <ul className="grid divide-y rounded-lg border bg-card">
                {session.runs.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      className={cn("flex min-h-11 w-full items-center gap-3 px-3 py-2 text-left hover:bg-muted", openRun === item.id && "bg-muted")}
                      aria-pressed={openRun === item.id}
                      onClick={() => setOpenRun(item.id)}
                      data-testid="interview-run"
                      data-status={item.status}
                    >
                      <span className="min-w-0 flex-1 truncate font-medium">{item.name}</span>
                      <span className="tabular shrink-0 text-xs text-muted-foreground">답변 {item.answers.length}개</span>
                      <Badge variant={item.status === "completed" ? "success" : "info"} dot>
                        {item.status === "completed" ? "완료" : "진행 중"}
                      </Badge>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState compact title="아직 응답이 없어요" description="초대 링크를 보내면 인터뷰이가 녹화한 답변이 여기에 쌓여요" />
            )}

            {run ? (
              <div className="enter grid gap-3 rounded-xl border bg-card p-3" data-testid="interview-run-detail">
                {mediaId ? <video ref={videoRef} className="max-h-64 w-full rounded-lg bg-navy-950" controls src={`/api/media/${mediaId}/file`} onTimeUpdate={onTime} data-testid="interview-playback" /> : null}
                <ul className="grid divide-y">
                  {run.answers.map((answer) => (
                    <li key={answer.id}>
                      <button
                        type="button"
                        className={cn("grid w-full gap-1 rounded-md px-2 py-2 text-left hover:bg-muted disabled:cursor-default disabled:hover:bg-transparent", mediaId && answer.mediaId === mediaId && "bg-muted")}
                        onClick={() => answer.mediaId && void openAnswer(answer.mediaId).catch((err: Error) => toast.error(err.message))}
                        disabled={!answer.mediaId}
                      >
                        <span className="flex items-start gap-2">
                          <span className="min-w-0 flex-1">{answer.prompt}</span>
                          {answer.kind === "followup" ? <Badge variant="neutral">꼬리질문</Badge> : null}
                        </span>
                        <span className="flex items-center gap-2 text-xs text-muted-foreground">
                          {answer.transcript ? (
                            answer.transcript.isDemo ? (
                              <Badge variant="demo">데모</Badge>
                            ) : (
                              <span className="tabular">문장 {answer.transcript.segmentCount}개</span>
                            )
                          ) : (
                            <span data-testid="interview-answer-status">{(answer.mediaId && answerStatus[answer.mediaId]) || "받아쓰기 전"}</span>
                          )}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
                {segments.length ? (
                  <ol className="grid gap-0.5 border-t pt-2">
                    {segments.map((seg) => (
                      <li key={seg.id}>
                        <button
                          type="button"
                          data-iv-seg={seg.id}
                          className="flex w-full gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted data-[active=true]:bg-accent"
                          onClick={() => {
                            if (videoRef.current && seg.startMs != null) videoRef.current.currentTime = seg.startMs / 1000;
                          }}
                        >
                          <span className="tabular shrink-0 text-xs leading-5 text-muted-foreground">{formatTimestamp(seg.startMs ?? 0)}</span>
                          <span className="min-w-0">
                            {seg.speaker ? <span className="mr-1.5 font-medium text-muted-foreground">{seg.speaker}</span> : null}
                            {seg.text}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ol>
                ) : null}
              </div>
            ) : null}
          </section>
        </div>
      </div>
    </div>
  );
}
