"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { Check, Download, FileText, ImageIcon, ListPlus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { DemoBadge, ErrorNotice } from "@/components/common/status";
import { ProcessingVisual } from "@/components/common/processing-visual";
import { WorkMinutesField } from "@/components/guest/work-minutes-field";
import { researchKey } from "@/components/research/use-research";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/controls";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Input, Textarea } from "@/components/ui/input";
import { api, errorMessage } from "@/lib/client/api";
import { formatDateTime } from "@/lib/format";
import { questionKey } from "@/lib/pre-interview/shared";
import { cn } from "@/lib/utils";
import type { ExportDTO, PreInterviewNoteContent, PreNoteDTO, PreSheetDTO } from "@/lib/types";
import { preSheetKey, usePreRequest } from "./use-pre-sheet";

const APPROVE_LABEL = "전사와 인용을 확인했고 노트를 승인합니다";

function itemLabel(sheet: PreSheetDTO, key: string | null): string | null {
  if (!key) return null;
  if (key === "free") return "자유 녹취";
  const item = sheet.items.find((i) => i.key === key);
  if (!item) return null;
  return item.kind === "followup" ? `질문 ${item.number} 꼬리 질문` : `질문 ${item.number}`;
}

/** 사전 인터뷰 노트 — 요약·핵심 발언(원문 인용 + 쓰임새)·본 촬영 추가 질문(근거 발언). 담당자가 고치고 승인한 것만 내보낸다 */
/** 본 촬영 추가 질문 하나를 준비 탭 질문지 끝에 넣기 — 이미 있는 질문이면 '질문지에 있어요' */
function ToQuestionnaireButton({ projectId, sheet, question, basis }: { projectId: string; sheet: PreSheetDTO; question: string; basis: string }) {
  const qc = useQueryClient();
  const [busy, setBusy] = React.useState(false);
  const inQuestionnaire = Boolean(question.trim()) && sheet.questionnaire.keys.includes(questionKey(question));
  if (inQuestionnaire) {
    return (
      <p className="inline-flex items-center gap-1 justify-self-start text-xs text-muted-foreground" data-testid="pre-note-in-questionnaire">
        <Check className="size-3.5 text-success" aria-hidden /> 준비 탭 질문지에 있어요
      </p>
    );
  }
  const add = async () => {
    setBusy(true);
    try {
      const res = await api<{ result: { added: boolean; approvalReleased: boolean }; sheet: PreSheetDTO }>(`/api/projects/${projectId}/pre-interview/questionnaire`, {
        method: "POST",
        json: { prompt: question, basis },
      });
      qc.setQueryData(preSheetKey(projectId), res.sheet);
      void qc.invalidateQueries({ queryKey: researchKey(projectId) });
      toast.success("준비 탭 질문지에 넣었어요", { description: res.result.approvalReleased ? "질문지가 바뀌어 승인이 풀렸어요. 준비 탭에서 다시 승인해 주세요." : "준비 탭에서 직접 추가한 질문으로 보여요." });
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Button type="button" variant="ghost" size="xs" className="-ml-1 justify-self-start" disabled={!sheet.questionnaire.linked || !question.trim()} loading={busy} onClick={() => void add()} data-testid="pre-note-to-questionnaire">
      <ListPlus /> 질문지에 넣기
    </Button>
  );
}

export function NoteCard({ projectId, sheet, primary }: { projectId: string; sheet: PreSheetDTO; primary: boolean }) {
  const request = usePreRequest(projectId);
  const pathname = usePathname();
  const note = sheet.note;
  /** 고치는 중인 노트 — null 이면 서버 값을 보인다 */
  const [draft, setDraft] = React.useState<PreInterviewNoteContent | null>(null);
  const [busy, setBusy] = React.useState<"generate" | "save" | "approve" | "md" | "docx" | null>(null);
  const [confirmRegen, setConfirmRegen] = React.useState(false);
  const content = draft ?? note.content;
  const dirty = draft !== null;
  const generating = note.status === "generating";
  const hasMaterial = sheet.progress.answered > 0 || Boolean(note.freeText.trim());
  const approved = Boolean(note.approvedAt);

  const generate = async () => {
    setConfirmRegen(false);
    setBusy("generate");
    const res = await request<PreNoteDTO>("/note", { method: "POST" });
    setBusy(null);
    if (res) setDraft(null);
  };
  const save = async () => {
    if (!draft) return;
    setBusy("save");
    const res = await request<PreNoteDTO>("/note", { method: "PUT", json: draft });
    setBusy(null);
    if (res) {
      setDraft(null);
      toast.success(note.approvedAt ? "노트를 저장했어요. 고쳐서 승인이 풀렸어요" : "노트를 저장했어요");
    }
  };
  const approve = async (v: boolean) => {
    setBusy("approve");
    await request<PreNoteDTO>("/note/approve", { method: "POST", json: { approved: v } });
    setBusy(null);
  };
  const exportAs = async (format: "md" | "docx") => {
    setBusy(format);
    const res = await request<ExportDTO>("/note/export", { method: "POST", json: { format } });
    setBusy(null);
    if (res) {
      toast.success("노트 파일을 만들었어요. 내보내기 탭에서도 다시 받을 수 있어요", { description: res.fileName });
      const a = document.createElement("a");
      a.href = res.downloadUrl;
      a.download = res.fileName;
      a.click();
    }
  };
  const edit = (fn: (c: PreInterviewNoteContent) => PreInterviewNoteContent) => {
    if (!content) return;
    setDraft(fn(content));
  };

  return (
    <section className="grid content-start gap-4 rounded-xl border bg-card p-4 sm:p-5" aria-labelledby="pre-note-title" data-testid="pre-note-card">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="grid gap-1">
          <h3 id="pre-note-title" className="flex flex-wrap items-center gap-2 text-base font-semibold">
            사전 인터뷰 노트
            {content ? note.isDemo ? <DemoBadge reason="AI 연결 전이라 규칙으로 만든 노트예요. 인용은 실제 답변 문장 그대로예요." /> : <Badge variant="info">AI 초안</Badge> : null}
            {approved ? (
              <Badge variant="success" dot data-testid="pre-note-approved">
                승인됨
              </Badge>
            ) : null}
          </h3>
          <p className="text-sm text-muted-foreground">답변과 자유 녹취로 요약·핵심 발언·본 촬영 추가 질문을 정리해요. 이름·연락처·이메일은 AI에 보내지 않아요.</p>
        </div>
        <Button
          type="button"
          variant={primary ? "secondary" : "outline"}
          disabled={!hasMaterial || generating || dirty || (!sheet.ai.ready && !sheet.ai.demoFallback)}
          loading={busy === "generate" || generating}
          onClick={() => (content ? setConfirmRegen(true) : void generate())}
          data-testid="pre-note-generate"
        >
          <FileText /> {generating ? "정리하는 중" : "전체 요약·핵심 발언 정리"}
        </Button>
      </div>

      {!sheet.ai.ready ? (
        <p className="text-sm text-muted-foreground">
          <Badge variant="warning" dot className="mr-2 align-[1px]">
            연결 필요
          </Badge>
          {sheet.ai.demoFallback ? "AI 연결 전에는 실제 답변 문장만 골라 담은 데모 노트를 만들어요." : "노트 정리는 AI 연결 후 쓸 수 있어요. 설정에서 AI 연결 상태를 확인해 주세요."}
        </p>
      ) : null}

      {note.status === "failed" && note.error ? <ErrorNotice title="노트를 만들지 못했어요" error={note.error} /> : null}
      {generating && !content ? <ProcessingVisual className="h-28" label="노트를 정리하는 중" /> : null}
      {!content && !generating && note.status !== "failed" ? (
        <p className="rounded-lg border border-dashed px-3 py-6 text-center text-sm text-muted-foreground">{hasMaterial ? "답변이 들어왔어요. 정리를 누르면 노트 초안이 만들어져요." : "출연자 답이나 자유 녹취가 들어오면 정리할 수 있어요."}</p>
      ) : null}

      {content ? (
        <div className="grid gap-5" data-testid="pre-note-content">
          <div className="grid gap-1.5">
            <h4 className="text-sm font-semibold">{note.isDemo ? "데모 노트" : "사전 인터뷰 노트 AI 초안"}</h4>
            <Textarea aria-label="요약" rows={4} value={content.summary} onChange={(e) => edit((c) => ({ ...c, summary: e.target.value }))} data-testid="pre-note-summary" />
          </div>

          <div className="grid gap-2">
            <h4 className="text-sm font-semibold">
              핵심 발언 <span className="tabular font-normal text-muted-foreground">{content.quotes.length}</span>
            </h4>
            {content.quotes.length ? (
              <ol className="grid gap-2" data-testid="pre-note-quotes">
                {content.quotes.map((q) => (
                  <li key={q.id} className="grid gap-2 rounded-lg border bg-background p-3">
                    <div className="flex items-start gap-2">
                      <blockquote className="min-w-0 flex-1 border-l-2 border-primary pl-3 text-base leading-relaxed">{q.text}</blockquote>
                      <Button type="button" variant="ghost" size="icon-xs" className="text-muted-foreground" aria-label="이 핵심 발언 빼기" onClick={() => edit((c) => ({ ...c, quotes: c.quotes.filter((x) => x.id !== q.id) }))}>
                        <Trash2 />
                      </Button>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {itemLabel(sheet, q.itemKey) ? <Badge variant="outline">{itemLabel(sheet, q.itemKey)}</Badge> : null}
                      <Input aria-label="쓰임새" value={q.use} placeholder="쓰임새 한 줄 (예: 오프닝 훅으로 쓰기 좋은 결정적 장면)" className="h-8 min-w-0 flex-1 text-sm" onChange={(e) => edit((c) => ({ ...c, quotes: c.quotes.map((x) => (x.id === q.id ? { ...x, use: e.target.value } : x)) }))} />
                    </div>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="text-sm text-muted-foreground">원문과 그대로 맞는 인용이 없어요. 답이 더 들어오면 다시 정리해 주세요.</p>
            )}
            <p className="text-xs text-muted-foreground">인용은 답변 원문과 한 글자씩 맞춰 본 것만 남겨요. 인용 문장은 고칠 수 없고, 빼거나 쓰임새를 고칠 수 있어요.</p>
          </div>

          <div className="grid gap-2">
            <h4 className="text-sm font-semibold">
              본 촬영 추가 질문 <span className="tabular font-normal text-muted-foreground">{content.questions.length}</span>
            </h4>
            <ol className="grid gap-2" data-testid="pre-note-questions">
              {content.questions.map((q) => (
                <li key={q.id} className="grid gap-2 rounded-lg border bg-background p-3">
                  <div className="flex items-start gap-2">
                    <Textarea aria-label="추가 질문" rows={2} value={q.question} className="min-h-0 min-w-0 flex-1 font-medium" onChange={(e) => edit((c) => ({ ...c, questions: c.questions.map((x) => (x.id === q.id ? { ...x, question: e.target.value } : x)) }))} />
                    <Button type="button" variant="ghost" size="icon-xs" className="mt-1 text-muted-foreground" aria-label="이 추가 질문 빼기" onClick={() => edit((c) => ({ ...c, questions: c.questions.filter((x) => x.id !== q.id) }))}>
                      <Trash2 />
                    </Button>
                  </div>
                  <p className="text-sm text-muted-foreground">
                    <span className="font-medium text-foreground">근거 발언</span> {itemLabel(sheet, q.itemKey) ? `(${itemLabel(sheet, q.itemKey)}) ` : ""}
                    {q.basis}
                  </p>
                  <ToQuestionnaireButton projectId={projectId} sheet={sheet} question={q.question} basis={q.basis} />
                </li>
              ))}
            </ol>
            {content.questions.length ? <p className="text-xs text-muted-foreground">질문지에 넣으면 준비 탭 질문지 끝에 들어가고, 질문지 승인이 풀려요.</p> : null}
          </div>

          {dirty ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" variant="outline" size="sm" loading={busy === "save"} onClick={() => void save()} data-testid="pre-note-save">
                노트 저장
              </Button>
              <Button type="button" variant="ghost" size="sm" onClick={() => setDraft(null)}>
                고친 것 버리기
              </Button>
              <span className="text-xs text-muted-foreground">{approved ? "고쳐서 저장하면 승인이 풀려요" : "저장해야 승인할 수 있어요"}</span>
            </div>
          ) : null}

          <div className="grid gap-3 border-t pt-4">
            <div className="grid gap-1">
              <div className="flex items-start gap-3">
                <Checkbox id="pre-note-approve" className="mt-0.5 size-5" checked={approved} disabled={dirty || generating || busy === "approve" || note.status !== "ready"} onCheckedChange={(v) => void approve(v === true)} data-testid="pre-note-approve" />
                <label htmlFor="pre-note-approve" className="cursor-pointer text-base leading-relaxed">
                  {APPROVE_LABEL}
                </label>
              </div>
              {note.approvedAt ? <p className="pl-8 text-xs text-muted-foreground tabular">승인 {formatDateTime(note.approvedAt)}</p> : null}
            </div>
            <WorkMinutesField projectId={projectId} kind="pre_interview" />
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" variant="outline" size="sm" disabled={!approved || dirty} loading={busy === "md"} onClick={() => void exportAs("md")} data-testid="pre-note-export-md">
                <Download /> .md 내보내기
              </Button>
              <Button type="button" variant="outline" size="sm" disabled={!approved || dirty} loading={busy === "docx"} onClick={() => void exportAs("docx")} data-testid="pre-note-export-docx">
                <Download /> .docx 내보내기
              </Button>
              {approved && content.quotes.length ? (
                <Link href={`${pathname}?tab=archive#visuals`} className={cn(buttonVariants({ variant: "ghost", size: "sm" }))} data-testid="pre-note-visuals">
                  <ImageIcon /> 비주얼 만들기
                </Link>
              ) : null}
            </div>
            {!approved ? <p className="text-xs text-muted-foreground">승인한 노트만 내보낼 수 있어요.</p> : null}
          </div>
        </div>
      ) : null}

      <ConfirmDialog
        open={confirmRegen}
        onOpenChange={setConfirmRegen}
        title="노트를 다시 정리할까요?"
        description="지금 노트를 새 초안으로 바꾸고 승인도 풀려요. 고친 내용은 남지 않아요."
        confirmLabel="다시 정리"
        onConfirm={() => void generate()}
      />
    </section>
  );
}
