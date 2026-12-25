"use client";

import * as React from "react";
import Link from "next/link";
import { ChevronDown, Link2, Paperclip, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, Input, Label, Textarea } from "@/components/ui/input";
import { Skeleton, Switch } from "@/components/ui/controls";
import { ErrorNotice } from "@/components/common/status";
import { ApiError, errorMessage } from "@/lib/client/api";
import { formatBytes, formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  MAIL_ATTACH_LIMIT_BYTES,
  MAIL_CONNECT_PATH,
  MAIL_MAX_RECIPIENTS,
  defaultMailMessage,
  defaultMailSubject,
  isEmailAddress,
  splitAddresses,
} from "@/lib/mail/catalog";
import type { ExportDTO, ProjectDTO } from "@/lib/types";
import { readRecentAddresses, rememberAddresses, useMailStatus, useSendExports } from "./use-mail";

/**
 * 메일 보내기 대화상자 — 받는 사람(쉼표·엔터로 칩, 이 브라우저의 최근 주소 제안) · 참조(접힘) · 제목 · 메시지 · 첨부 목록과 합계.
 * 첨부 합계가 20MB 를 넘거나 '링크로 보내기'를 켜면 7일 공유 링크를 본문에 넣는다.
 * 메일 연결 전이면 버튼은 그대로 두고 여기서 '먼저 메일을 연결해 주세요' + 설정으로 가는 길을 보인다.
 */
export function MailSendDialog({ project, files, open, onOpenChange, onSent }: { project: ProjectDTO; files: ExportDTO[]; open: boolean; onOpenChange: (open: boolean) => void; onSent?: () => void }) {
  const { data: mail, isLoading, error: statusError } = useMailStatus(open);
  const send = useSendExports(project.id);
  const formId = React.useId();
  const [to, setTo] = React.useState<string[]>([]);
  const [cc, setCc] = React.useState<string[]>([]);
  const [showCc, setShowCc] = React.useState(false);
  const [subject, setSubject] = React.useState("");
  const [message, setMessage] = React.useState("");
  const [linkMode, setLinkMode] = React.useState(false);
  const [recent, setRecent] = React.useState<string[]>([]);
  const [error, setError] = React.useState<ApiError | Error | null>(null);
  const [pendingTo, setPendingTo] = React.useState("");
  const [pendingCc, setPendingCc] = React.useState("");

  const [lastOpen, setLastOpen] = React.useState(false);
  if (open !== lastOpen) {
    setLastOpen(open);
    if (open) {
      setTo([]);
      setCc([]);
      setShowCc(false);
      setSubject(defaultMailSubject(project.title));
      setMessage(defaultMailMessage(project.title));
      setLinkMode(false);
      setError(null);
      setPendingTo("");
      setPendingCc("");
      setRecent(typeof window === "undefined" ? [] : readRecentAddresses());
    }
  }

  const total = files.reduce((s, f) => s + f.sizeBytes, 0);
  const overLimit = total > MAIL_ATTACH_LIMIT_BYTES;
  const asLink = overLimit || linkMode;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    // 칩으로 바뀌지 않은 입력도 함께 보낸다
    const finalTo = mergeAddresses(to, pendingTo);
    const finalCc = mergeAddresses(cc, pendingCc);
    const invalid = [...finalTo.bad, ...finalCc.bad];
    if (invalid.length) {
      setError(new ApiError(400, "MAIL_BAD_ADDRESS", `주소 '${invalid[0]}'를 확인해 주세요.`));
      return;
    }
    if (!finalTo.ok.length) {
      setError(new ApiError(400, "MAIL_NO_RECIPIENT", "받는 사람 주소를 넣어 주세요."));
      return;
    }
    if (finalTo.ok.length + finalCc.ok.length > MAIL_MAX_RECIPIENTS) {
      setError(new ApiError(400, "MAIL_TOO_MANY", `받는 사람과 참조를 합쳐 ${MAIL_MAX_RECIPIENTS}명까지 보낼 수 있어요.`));
      return;
    }
    setTo(finalTo.ok);
    setCc(finalCc.ok);
    setPendingTo("");
    setPendingCc("");
    send.mutate(
      { exportIds: files.map((f) => f.id), to: finalTo.ok, cc: finalCc.ok, subject, message, mode: asLink ? "link" : "auto" },
      {
        onSuccess: (result) => {
          rememberAddresses([...finalTo.ok, ...finalCc.ok]);
          const who = finalTo.ok.length + finalCc.ok.length > 1 ? `${finalTo.ok[0]} 외 ${finalTo.ok.length + finalCc.ok.length - 1}명` : finalTo.ok[0];
          toast.success("메일을 보냈어요.", {
            description: `${who} · 파일 ${result.files}개${result.mode === "link" && result.linkExpiresAt ? ` · 링크는 ${formatDateTime(result.linkExpiresAt)}까지` : ""}`,
          });
          onOpenChange(false);
          onSent?.();
        },
        onError: (err) => setError(err),
      },
    );
  };

  const suggestions = recent.filter((a) => !to.some((t) => t.toLowerCase() === a.toLowerCase()) && !cc.some((t) => t.toLowerCase() === a.toLowerCase())).slice(0, 5);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl" data-testid="mail-send-dialog">
        <DialogHeader>
          <DialogTitle>메일로 보내기</DialogTitle>
          <DialogDescription>{files.length === 1 ? files[0]!.fileName : `내보낸 파일 ${files.length}개`}</DialogDescription>
        </DialogHeader>

        {isLoading ? (
          <div className="grid gap-3" aria-busy="true">
            <Skeleton className="h-9" />
            <Skeleton className="h-24" />
          </div>
        ) : statusError ? (
          <ErrorNotice title="메일 연결 상태를 불러오지 못했어요" error={{ code: "MAIL_STATUS_FAILED", message: errorMessage(statusError) }} />
        ) : !mail?.configured ? (
          <>
            <div className="grid gap-1.5" data-testid="mail-send-not-connected">
              <p className="text-base font-medium">먼저 메일을 연결해 주세요</p>
              <p className="text-sm text-muted-foreground">
                {mail?.problem?.message ?? "설정에서 보내는 메일 계정을 한 번 연결하면 여기서 바로 보낼 수 있어요. 연결 전에는 메일을 보내지 않아요."}
              </p>
            </div>
            <DialogFooter>
              <Button variant="ghost" onClick={() => onOpenChange(false)}>
                닫기
              </Button>
              <Button asChild>
                <Link href={MAIL_CONNECT_PATH}>설정에서 연결하기</Link>
              </Button>
            </DialogFooter>
          </>
        ) : (
          <form className="grid gap-4" onSubmit={submit} noValidate>
            <p className="text-sm text-muted-foreground">
              보내는 주소 <span className="break-all text-foreground">{mail.fromName ? `${mail.fromName} <${mail.address}>` : mail.address}</span>
            </p>
            <RecipientInput
              id={`${formId}-to`}
              label="받는 사람"
              values={to}
              onChange={setTo}
              draft={pendingTo}
              onDraftChange={setPendingTo}
              hint="쉼표나 엔터로 여러 명을 넣을 수 있어요."
              testId="mail-to"
            />
            {suggestions.length ? (
              <div className="flex flex-wrap items-center gap-1.5 text-sm" data-testid="mail-recent">
                <span className="text-xs text-muted-foreground">최근 보낸 주소</span>
                {suggestions.map((a) => (
                  <button
                    key={a}
                    type="button"
                    className="inline-flex h-9 max-w-full items-center truncate rounded-md border bg-card px-2 text-sm transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:h-7"
                    onClick={() => setTo((prev) => [...prev, a])}
                    aria-label={`받는 사람에 ${a} 넣기`}
                  >
                    {a}
                  </button>
                ))}
              </div>
            ) : null}
            {showCc ? (
              <RecipientInput id={`${formId}-cc`} label="참조" values={cc} onChange={setCc} draft={pendingCc} onDraftChange={setPendingCc} testId="mail-cc" />
            ) : (
              <Button type="button" variant="ghost" size="sm" className="h-9 justify-self-start sm:h-8" onClick={() => setShowCc(true)} aria-expanded={false}>
                <ChevronDown aria-hidden /> 참조 넣기
              </Button>
            )}
            <Field label="제목" htmlFor={`${formId}-subject`}>
              <Input id={`${formId}-subject`} value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={200} />
            </Field>
            <Field label="메시지" htmlFor={`${formId}-message`}>
              <Textarea id={`${formId}-message`} value={message} onChange={(e) => setMessage(e.target.value)} maxLength={5000} rows={4} />
            </Field>

            <div className="grid gap-2 rounded-lg border bg-muted/40 px-3 py-3" data-testid="mail-attachments">
              <p className="flex flex-wrap items-center gap-x-2 text-sm font-medium">
                {asLink ? <Link2 className="size-4 text-muted-foreground" aria-hidden /> : <Paperclip className="size-4 text-muted-foreground" aria-hidden />}
                {asLink ? "링크로 보낼 파일" : "첨부할 파일"} {files.length}개
                <span className="tabular font-normal text-muted-foreground">· 합계 {formatBytes(total)}</span>
              </p>
              <ul className="grid gap-1 text-sm">
                {files.map((f) => (
                  <li key={f.id} className="flex min-w-0 items-baseline gap-2">
                    <span className="min-w-0 flex-1 truncate" title={f.fileName}>
                      {f.fileName}
                    </span>
                    <span className="tabular shrink-0 text-xs text-muted-foreground">{formatBytes(f.sizeBytes)}</span>
                  </li>
                ))}
              </ul>
              {overLimit ? (
                <p className="text-sm text-muted-foreground" data-testid="mail-over-limit">
                  합계가 20MB 를 넘어 링크로 보내요. 받는 사람은 7일 동안 로그인 없이 받을 수 있어요.
                </p>
              ) : (
                // 스위치와 문구 전체를 누르는 영역으로(휴대폰 36px 이상)
                <Label htmlFor={`${formId}-link`} className="flex min-h-9 cursor-pointer items-center gap-2.5 font-normal leading-snug">
                  <Switch id={`${formId}-link`} checked={linkMode} onCheckedChange={setLinkMode} />
                  <span>
                    첨부 대신 링크로 보내기 <span className="text-muted-foreground">(7일 동안 열려요)</span>
                  </span>
                </Label>
              )}
            </div>

            {error ? (
              <ErrorNotice
                title="메일을 보내지 못했어요"
                error={error instanceof ApiError ? { code: error.code, message: error.message, detail: error.detail } : { code: "MAIL_FAILED", message: errorMessage(error) }}
              />
            ) : null}
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => onOpenChange(false)} disabled={send.isPending}>
                취소
              </Button>
              <Button type="submit" loading={send.isPending} data-testid="mail-send-submit">
                보내기
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

function mergeAddresses(values: string[], draft: string): { ok: string[]; bad: string[] } {
  const ok = [...values];
  const bad: string[] = [];
  for (const a of splitAddresses(draft)) {
    if (!isEmailAddress(a)) bad.push(a);
    else if (!ok.some((v) => v.toLowerCase() === a.toLowerCase())) ok.push(a);
  }
  return { ok, bad };
}

/** 주소 칩 입력 — 쉼표·세미콜론·엔터로 칩, 빈 칸에서 지우기 키로 마지막 칩을 뺀다 */
function RecipientInput({
  id,
  label,
  values,
  onChange,
  draft,
  onDraftChange,
  hint,
  testId,
}: {
  id: string;
  label: string;
  values: string[];
  onChange: (v: string[]) => void;
  draft: string;
  onDraftChange: (v: string) => void;
  hint?: string;
  testId?: string;
}) {
  const [bad, setBad] = React.useState<string | null>(null);
  const commit = (text: string) => {
    const { ok, bad: invalid } = mergeAddresses(values, text);
    onChange(ok);
    if (invalid.length) {
      setBad(invalid[0]!);
      onDraftChange(invalid.join(", "));
    } else {
      setBad(null);
      onDraftChange("");
    }
  };
  const errorId = `${id}-error`;
  const hintId = `${id}-hint`;
  return (
    <div className="grid gap-1.5" data-testid={testId}>
      <Label htmlFor={id}>{label}</Label>
      <div
        className={cn(
          "flex min-h-9 w-full flex-wrap items-center gap-1 rounded-lg border border-input bg-card px-1.5 py-1 transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/15",
          bad && "border-destructive",
        )}
      >
        {values.map((v) => (
          <span key={v} className="inline-flex h-9 max-w-full items-center gap-0.5 rounded-md bg-muted pl-2 text-sm sm:h-7" data-testid="mail-chip">
            <span className="min-w-0 truncate">{v}</span>
            <button
              type="button"
              className="grid size-9 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring sm:size-7"
              aria-label={`${v} 빼기`}
              onClick={() => onChange(values.filter((x) => x !== v))}
            >
              <X className="size-3.5" aria-hidden />
            </button>
          </span>
        ))}
        <input
          id={id}
          type="text"
          inputMode="email"
          autoComplete="email"
          spellCheck={false}
          value={draft}
          aria-invalid={bad ? true : undefined}
          aria-describedby={bad ? errorId : hint ? hintId : undefined}
          className="h-7 min-w-32 flex-1 bg-transparent px-1.5 text-base outline-none placeholder:text-subtle-foreground"
          placeholder={values.length ? "" : "name@example.com"}
          onChange={(e) => {
            const v = e.target.value;
            if (/[,;\n]/.test(v)) commit(v);
            else {
              onDraftChange(v);
              if (bad) setBad(null);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === "," || e.key === ";") {
              // 엔터는 칩을 만들 뿐 메일을 보내지 않는다(실수로 보내지 않게)
              e.preventDefault();
              if (draft.trim()) commit(draft);
            } else if (e.key === "Backspace" && !draft && values.length) {
              onChange(values.slice(0, -1));
            }
          }}
          onBlur={() => {
            if (draft.trim()) commit(draft);
          }}
        />
      </div>
      {bad ? (
        <p id={errorId} role="alert" className="text-xs text-destructive">
          &lsquo;{bad}&rsquo; 주소를 확인해 주세요.
        </p>
      ) : hint ? (
        <p id={hintId} className="text-xs text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
