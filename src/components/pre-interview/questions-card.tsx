"use client";

import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Eye, Import, MessageSquarePlus, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { EmptyState } from "@/components/common/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox, Select } from "@/components/ui/controls";
import { ConfirmDialog, Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Field, Input, Textarea } from "@/components/ui/input";
import { api, errorMessage } from "@/lib/client/api";
import { EMPTY_ART } from "@/lib/brand";
import { useMediaList } from "@/lib/client/queries";
import { useWorkspaceNav } from "@/lib/client/workspace-nav";
import type { PreItemDTO, PreSheetDTO, TranscriptDTO } from "@/lib/types";
import { memoryAdapter } from "./adapter";
import { PreInterviewFlow } from "./respondent-flow";
import { preSheetKey, usePreRequest, useSheetAction } from "./use-pre-sheet";

const AUTO_FOLLOWUP_LABEL = "진행 모드에서 답변이 충분하면 AI 꼬리 질문을 1개씩 자동으로 넣기";

function tagOf(item: PreItemDTO) {
  return item.kind === "followup" ? "꼬리 질문" : `질문 ${item.number}`;
}

function answerState(item: PreItemDTO): { label: string; variant: "success" | "neutral" | "outline" } {
  if (item.answer.trim()) return { label: item.speech === "done" ? "답함 · 말로" : "답함", variant: "success" };
  if (item.skipped) return { label: "건너뜀", variant: "neutral" };
  return { label: "아직", variant: "outline" };
}

function ItemRow({ projectId, sheet, item }: { projectId: string; sheet: PreSheetDTO; item: PreItemDTO }) {
  const act = useSheetAction(projectId);
  const qc = useQueryClient();
  /** 고치는 중인 글 — null 이면 서버 값을 보인다(출연자 답이 들어와도 고치는 칸을 덮지 않는다) */
  const [prompt, setPrompt] = React.useState<string | null>(null);
  const [answer, setAnswer] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<"followup" | "delete" | null>(null);
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const state = answerState(item);
  const hasFollowup = sheet.items.some((i) => i.kind === "followup" && i.questionId === item.questionId);
  const canFollow = sheet.ai.ready && item.kind === "script" && Boolean(item.answer.trim()) && !hasFollowup;
  const path = `/questions/${encodeURIComponent(item.key)}`;

  const savePrompt = async () => {
    if (prompt === null) return;
    const next = prompt.trim();
    if (!next || next === item.prompt) {
      setPrompt(null);
      return;
    }
    const wasReviewed = Boolean(sheet.session?.reviewedAt);
    const res = await act(path, { method: "PATCH", json: { prompt: next } });
    if (res) {
      setPrompt(null);
      if (wasReviewed && item.kind === "script") toast.info("질문을 고쳐서 검수 체크가 풀렸어요");
    }
  };
  const saveAnswer = async () => {
    if (answer === null) return;
    if (answer === item.answer) {
      setAnswer(null);
      return;
    }
    const res = await act(path, { method: "PATCH", json: { answer } });
    if (res) setAnswer(null);
  };
  const followup = async () => {
    setBusy("followup");
    try {
      const res = await api<{ item: PreItemDTO; sheet: PreSheetDTO }>(`/api/projects/${projectId}/pre-interview${path}/followup`, { method: "POST" });
      qc.setQueryData(preSheetKey(projectId), res.sheet);
      toast.success("꼬리 질문을 바로 아래에 넣었어요");
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };
  const remove = async () => {
    setConfirmDelete(false);
    setBusy("delete");
    await act(path, { method: "DELETE" });
    setBusy(null);
  };

  return (
    <li className={item.kind === "followup" ? "ml-4 border-l-2 border-border pl-3 sm:ml-6" : undefined} data-testid="pre-item" data-kind={item.kind}>
      <div className="grid gap-2 rounded-lg border bg-card p-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={item.kind === "followup" ? "info" : "neutral"}>{tagOf(item)}</Badge>
          <Badge variant={state.variant} dot data-testid="pre-item-state">
            {state.label}
          </Badge>
          <span className="ml-auto flex items-center gap-1">
            {item.kind === "script" ? (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                disabled={!canFollow}
                loading={busy === "followup"}
                onClick={() => void followup()}
                title={!sheet.ai.ready ? "AI 연결 후 쓸 수 있어요" : hasFollowup ? "이 질문에는 꼬리 질문이 이미 있어요" : !item.answer.trim() ? "답이 있어야 만들 수 있어요" : undefined}
                data-testid="pre-item-followup"
              >
                <MessageSquarePlus /> 꼬리 질문
              </Button>
            ) : null}
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              className="text-muted-foreground"
              aria-label={`${tagOf(item)} 지우기`}
              loading={busy === "delete"}
              onClick={() => (item.answer.trim() || item.kind === "script" ? setConfirmDelete(true) : void remove())}
              data-testid="pre-item-delete"
            >
              <Trash2 />
            </Button>
          </span>
        </div>
        <Input
          aria-label={`${tagOf(item)} 문구`}
          value={prompt ?? item.prompt}
          maxLength={300}
          onChange={(e) => setPrompt(e.target.value)}
          onBlur={() => void savePrompt()}
          className="font-medium"
          data-testid="pre-item-prompt"
        />
        <Textarea
          aria-label={`${tagOf(item)} 답변`}
          value={answer ?? item.answer}
          rows={item.answer ? 3 : 2}
          onChange={(e) => setAnswer(e.target.value)}
          onBlur={() => void saveAnswer()}
          placeholder="출연자 답이 여기에 들어와요. 직접 받아 적어도 돼요."
          data-testid="pre-item-answer"
        />
      </div>
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`${tagOf(item)}을 지울까요?`}
        description={item.kind === "script" ? "이 질문의 답과 꼬리 질문도 함께 지워져요." : "꼬리 질문과 그 답이 지워져요."}
        confirmLabel="지우기"
        destructive
        onConfirm={() => void remove()}
      />
    </li>
  );
}

function AddQuestions({ projectId, empty }: { projectId: string; empty: boolean }) {
  const act = useSheetAction(projectId);
  const [one, setOne] = React.useState("");
  const [lines, setLines] = React.useState("");
  const [busy, setBusy] = React.useState<"one" | "lines" | null>(null);
  const [bulk, setBulk] = React.useState(empty);
  const addOne = async () => {
    if (!one.trim()) return;
    setBusy("one");
    const res = await act("/questions", { method: "POST", json: { prompt: one.trim() } });
    setBusy(null);
    if (res) setOne("");
  };
  const addLines = async () => {
    if (!lines.trim()) return;
    setBusy("lines");
    const res = await act("/questions", { method: "POST", json: { lines } });
    setBusy(null);
    if (res) {
      setLines("");
      setBulk(false);
    }
  };
  return (
    <div className="grid gap-3">
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void addOne();
        }}
      >
        <Input aria-label="새 질문" value={one} maxLength={300} onChange={(e) => setOne(e.target.value)} placeholder="예: 처음 내 가게를 떠올린 날은 어떤 날이었나요?" className="min-w-0 flex-1" data-testid="pre-question-input" />
        <Button type="submit" variant="outline" loading={busy === "one"} disabled={!one.trim()} data-testid="pre-question-add">
          <Plus /> 질문 추가
        </Button>
      </form>
      {bulk ? (
        <div className="grid gap-2">
          <Field label="여러 질문 한 번에 넣기" htmlFor="pre-lines" hint="한 줄에 질문 하나씩 붙여 넣어 주세요. 번호·글머리는 빼고 넣어요.">
            <Textarea id="pre-lines" rows={4} value={lines} onChange={(e) => setLines(e.target.value)} data-testid="pre-question-lines" />
          </Field>
          <Button type="button" variant="outline" size="sm" className="justify-self-start" loading={busy === "lines"} disabled={!lines.trim()} onClick={() => void addLines()} data-testid="pre-question-lines-add">
            줄마다 질문으로 넣기
          </Button>
        </div>
      ) : (
        <Button type="button" variant="ghost" size="sm" className="-ml-2 justify-self-start" onClick={() => setBulk(true)}>
          여러 질문 붙여넣기
        </Button>
      )}
    </div>
  );
}

function FollowupSettings({ projectId, sheet }: { projectId: string; sheet: PreSheetDTO }) {
  const act = useSheetAction(projectId);
  const session = sheet.session;
  const enabled = session?.followupEnabled ?? true;
  const max = session?.followupMax ?? 2;
  return (
    <div className="grid gap-1.5 border-t pt-4">
      <div className="flex items-start gap-3">
        <Checkbox
          id="pre-auto-followup"
          className="mt-0.5 size-5"
          checked={enabled}
          disabled={!session}
          onCheckedChange={(v) => void act("", { method: "PUT", json: { followupEnabled: v === true } })}
          data-testid="pre-auto-followup"
        />
        <label htmlFor="pre-auto-followup" className="cursor-pointer text-base leading-relaxed">
          {AUTO_FOLLOWUP_LABEL}
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-2 pl-8 text-sm text-muted-foreground">
        <label htmlFor="pre-followup-max">한 번 진행에 최대</label>
        <Input
          id="pre-followup-max"
          type="number"
          min={1}
          max={5}
          className="tabular h-8 w-16"
          defaultValue={max}
          key={max}
          disabled={!session || !enabled}
          onBlur={(e) => {
            const n = Math.round(Number(e.target.value));
            if (Number.isFinite(n) && n >= 1 && n <= 5 && n !== max) void act("", { method: "PUT", json: { followupMax: n } });
          }}
        />
        <span>개</span>
        {sheet.ai.ready ? null : (
          <span className="flex items-center gap-2">
            <Badge variant="warning">연결 필요</Badge>
            AI 연결 전에는 꼬리 질문을 만들지 않아요
          </span>
        )}
      </div>
    </div>
  );
}

function FreeText({ projectId, sheet }: { projectId: string; sheet: PreSheetDTO }) {
  const request = usePreRequest(projectId);
  const media = useMediaList(projectId);
  const [text, setText] = React.useState<string | null>(null);
  const [pick, setPick] = React.useState<string>("");
  const [busy, setBusy] = React.useState<"save" | "import" | null>(null);
  const value = text ?? sheet.note.freeText;
  const withTranscript = (media.data ?? []).filter((m) => m.transcription.transcript);

  const save = async () => {
    if (text === null) return;
    setBusy("save");
    const res = await request("/free-text", { method: "PUT", json: { text } });
    setBusy(null);
    if (res) {
      setText(null);
      toast.success("자유 녹취를 저장했어요");
    }
  };
  const importTranscript = async () => {
    if (!pick) return;
    setBusy("import");
    try {
      const res = await api<{ transcript: TranscriptDTO | null }>(`/api/media/${pick}/transcript`);
      const body = (res.transcript?.segments ?? []).map((s) => s.text.trim()).filter(Boolean).join("\n");
      if (!body) {
        toast.error("이 녹음에는 가져올 받아쓰기 문장이 없어요");
        return;
      }
      setText(value.trim() ? `${value.trim()}\n\n${body}` : body);
      toast.success("받아쓰기를 붙였어요. 저장을 눌러 주세요");
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <details className="group rounded-lg border bg-card" data-testid="pre-free-text">
      <summary className="flex min-h-11 cursor-pointer list-none items-center px-3 py-2 text-sm font-medium [&::-webkit-details-marker]:hidden">
        자유 녹취 (질문 없이 받아쓰기·붙여넣기)
        {sheet.note.freeText ? <span className="ml-2 text-xs font-normal text-muted-foreground tabular">{sheet.note.freeText.length.toLocaleString("ko-KR")}자</span> : null}
      </summary>
      <div className="grid gap-3 border-t px-3 py-3">
        <Textarea aria-label="자유 녹취" rows={6} value={value} onChange={(e) => setText(e.target.value)} placeholder="전화나 만남에서 들은 이야기를 붙여 넣어 주세요. 노트 정리에 함께 들어가요." data-testid="pre-free-text-input" />
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" size="sm" loading={busy === "save"} disabled={text === null} onClick={() => void save()} data-testid="pre-free-text-save">
            자유 녹취 저장
          </Button>
          {withTranscript.length ? (
            <>
              <Select
                value={pick}
                onValueChange={setPick}
                placeholder="받아쓴 녹음 고르기"
                aria-label="가져올 녹음"
                options={withTranscript.map((m) => ({ value: m.id, label: m.originalName }))}
                className="h-8 w-56 max-w-full"
              />
              <Button type="button" variant="ghost" size="sm" disabled={!pick} loading={busy === "import"} onClick={() => void importTranscript()}>
                <Import /> 받아쓰기 가져오기
              </Button>
            </>
          ) : null}
        </div>
        <p className="text-xs text-muted-foreground">녹음은 위 녹음 목록에 올려 받아쓰기를 마치면 여기로 가져올 수 있어요. 연락처·이메일은 AI에 보내지 않아요.</p>
      </div>
    </details>
  );
}

/**
 * 준비 탭 질문지 가져오기 — 채택한 질문만, 이미 있는 질문은 건너뛴다.
 * 질문지 승인 전이어도 가져올 수 있고, 그때는 '아직 승인 전'이라는 안내를 함께 보인다.
 */
function QuestionnaireImport({ projectId, sheet }: { projectId: string; sheet: PreSheetDTO }) {
  const qc = useQueryClient();
  const nav = useWorkspaceNav();
  const [busy, setBusy] = React.useState(false);
  const q = sheet.questionnaire;
  const run = async () => {
    setBusy(true);
    try {
      const res = await api<{ sheet: PreSheetDTO; added: number; skipped: number; approved: boolean }>(`/api/projects/${projectId}/pre-interview/questionnaire`, { method: "PUT" });
      qc.setQueryData(preSheetKey(projectId), res.sheet);
      const skipped = res.skipped ? ` 이미 있는 질문 ${res.skipped}개는 건너뛰었어요.` : "";
      const description = `${res.approved ? "" : "준비 탭 질문지가 아직 승인 전이에요. "}${res.added ? "질문이 바뀌어 검수를 다시 해야 해요." : ""}`.trim() || undefined;
      if (res.added) toast.success(`질문 ${res.added}개를 가져왔어요.${skipped}`, { description });
      else toast.info("가져올 새 질문이 없어요. 채택한 질문이 이미 모두 들어 있어요.");
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm" data-testid="pre-questionnaire">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="-ml-2"
        disabled={!q.linked || !q.adopted}
        loading={busy}
        onClick={() => void run()}
        aria-describedby={q.message ? "pre-questionnaire-note" : undefined}
        data-testid="pre-questionnaire-import"
      >
        <Import /> 준비 탭 질문지 가져오기{q.adopted ? <span className="tabular font-normal text-muted-foreground">{q.adopted}</span> : null}
      </Button>
      {q.message ? (
        <span id="pre-questionnaire-note" className="text-xs text-muted-foreground" data-testid="pre-questionnaire-note" data-approved={q.approved ? "true" : "false"}>
          {q.message}
        </span>
      ) : null}
      {q.linked && (!q.adopted || !q.approved) ? (
        <Button type="button" variant="link" size="xs" className="min-h-9 px-0" onClick={() => nav.goTo({ tab: "prep" })} data-testid="pre-questionnaire-open">
          준비 탭 열기
        </Button>
      ) : null}
    </div>
  );
}

/** 질문별 답변 — 질문·답 고치기, 꼬리 질문, 삭제, 질문 추가, 출연자 화면 미리보기, 자동 꼬리 질문, 자유 녹취 */
export function QuestionsCard({ projectId, sheet }: { projectId: string; sheet: PreSheetDTO }) {
  const [preview, setPreview] = React.useState(0);
  const adapter = React.useMemo(
    () =>
      preview
        ? memoryAdapter({ channel: sheet.session?.channel ?? sheet.channels[0] ?? null, respondentName: sheet.invite?.respondentName ?? "", email: sheet.invite?.respondentEmail ?? "", items: sheet.items })
        : null,
    // 미리보기를 열 때의 질문으로 한 번만 만든다
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [preview],
  );
  const empty = !sheet.items.length;
  return (
    <section id="pre-answers" tabIndex={-1} className="grid content-start gap-4 rounded-xl border bg-card p-4 focus:outline-none sm:p-5" aria-labelledby="pre-answers-title" data-testid="pre-questions-card">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="grid gap-1">
          <h3 id="pre-answers-title" className="text-base font-semibold">
            질문별 답변 {sheet.items.length ? <span className="tabular font-normal text-muted-foreground">{sheet.items.length}</span> : null}
          </h3>
          <p className="text-sm text-muted-foreground">출연자가 답하면 여기에 저절로 들어와요. 질문과 답 모두 고칠 수 있어요.</p>
        </div>
        <Button type="button" variant="outline" size="sm" disabled={empty} onClick={() => setPreview((n) => n + 1)} data-testid="pre-preview">
          <Eye /> 출연자 화면 미리보기
        </Button>
      </div>

      <QuestionnaireImport projectId={projectId} sheet={sheet} />

      {empty ? (
        <EmptyState compact image={EMPTY_ART.interviews} title="아직 질문이 없어요" description="질문을 한 줄에 하나씩 붙여 넣거나 하나씩 추가해 주세요" />
      ) : (
        <ol className="grid gap-2" data-testid="pre-items">
          {sheet.items.map((item) => (
            <ItemRow key={item.key} projectId={projectId} sheet={sheet} item={item} />
          ))}
        </ol>
      )}
      <AddQuestions projectId={projectId} empty={empty} />
      <FollowupSettings projectId={projectId} sheet={sheet} />
      <FreeText projectId={projectId} sheet={sheet} />

      <Dialog open={Boolean(preview && adapter)} onOpenChange={(v) => (v ? null : setPreview(0))}>
        <DialogContent className="h-[min(780px,calc(100dvh-2rem))] max-w-[420px] gap-0 overflow-y-auto p-0" data-testid="pre-preview-dialog">
          <DialogTitle className="sr-only">출연자 화면 미리보기</DialogTitle>
          {adapter ? <PreInterviewFlow key={preview} adapter={adapter} embedded /> : null}
        </DialogContent>
      </Dialog>
    </section>
  );
}
