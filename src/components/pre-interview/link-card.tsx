"use client";

import * as React from "react";
import Link from "next/link";
import { Check, Copy, Link2, Mail, MessageSquareText, RefreshCw } from "lucide-react";
import { useMailStatus } from "@/components/mail/use-mail";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/controls";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/input";
import { formatDateTime } from "@/lib/format";
import { MAIL_CONNECT_PATH } from "@/lib/mail/catalog";
import { buildInviteMail, buildKakaoText, inviteUrl, isEmail } from "@/lib/pre-interview/shared";
import type { PreSheetDTO } from "@/lib/types";
import { cn } from "@/lib/utils";
import { InviteMailDialog } from "./invite-mail-dialog";
import { copyText, useSheetAction } from "./use-pre-sheet";

const REVIEW_LABEL = "질문 순서와 문구를 검수했고 출연자에게 보내도 됩니다";

/** '답변 현황: 3/7 완료 · 2026.12.12 17:34 도착 (꼬리 질문 2개 포함)' */
export function progressLine(sheet: PreSheetDTO): string {
  const { answered, total, followups } = sheet.progress;
  if (!total) return "답변 현황: 아직 질문이 없어요";
  const head = `답변 현황: ${answered}/${total} 완료`;
  const tail = followups ? ` (꼬리 질문 ${followups}개 포함)` : "";
  if (sheet.run?.completedAt) return `${head} · ${formatDateTime(sheet.run.completedAt)} 도착${tail}`;
  if (sheet.run?.consented && sheet.run.lastSavedAt) return `${head} · 출연자 진행 중, ${formatDateTime(sheet.run.lastSavedAt)} 마지막 저장${tail}`;
  return `${head}${tail}`;
}

function Stages({ sheet }: { sheet: PreSheetDTO }) {
  const currentIndex = sheet.stages.findIndex((s) => !s.done);
  return (
    <ol className="grid gap-2 sm:grid-cols-5 sm:gap-3" aria-label="사전 인터뷰 진행 단계" data-testid="pre-stages">
      {sheet.stages.map((stage, i) => {
        const current = i === currentIndex;
        return (
          <li key={stage.key} className="flex items-center gap-2 sm:grid sm:justify-items-start sm:gap-1.5" aria-current={current ? "step" : undefined} data-done={stage.done ? "true" : "false"}>
            <span
              className={cn(
                "grid size-6 shrink-0 place-items-center rounded-full border text-xs font-semibold tabular",
                stage.done ? "border-transparent bg-success-soft text-success" : current ? "border-primary text-primary" : "bg-card text-muted-foreground",
              )}
              aria-hidden
            >
              {stage.done ? <Check className="size-3.5" strokeWidth={2.5} /> : i + 1}
            </span>
            <span className={cn("text-sm", stage.done || current ? "font-medium text-foreground" : "text-muted-foreground")}>
              {i + 1}. {stage.label}
              <span className="sr-only">{stage.done ? " (완료)" : current ? " (지금 단계)" : ""}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** ③ 사전 인터뷰 — 출연자에게 링크 보내기(검수 → 채널 → 링크 → 보내기 → 현황) */
export function LinkCard({ projectId, sheet, primary }: { projectId: string; sheet: PreSheetDTO; primary: boolean }) {
  const act = useSheetAction(projectId);
  const locked = sheet.session?.channel ?? null;
  const [channelSlug, setChannelSlug] = React.useState<string>(locked?.slug ?? sheet.channels[0]?.slug ?? "");
  const [nameDraft, setNameDraft] = React.useState<string | null>(null);
  const [emailDraft, setEmailDraft] = React.useState<string | null>(null);
  const [emailError, setEmailError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<"review" | "link" | "relink" | null>(null);
  const [confirmRelink, setConfirmRelink] = React.useState(false);
  const [mailOpen, setMailOpen] = React.useState(false);
  const [sendOpen, setSendOpen] = React.useState(0);
  const mailStatus = useMailStatus();
  const mailReady = mailStatus.data?.configured === true;
  const [origin, setOrigin] = React.useState("");
  React.useEffect(() => {
    // 주소는 브라우저에서만 안다(서버 렌더와 어긋나지 않게 마운트 뒤에 채운다)
    const id = window.requestAnimationFrame(() => setOrigin(window.location.origin));
    return () => window.cancelAnimationFrame(id);
  }, []);

  // 링크 전에는 출연자 정보(이름·이메일)로 미리 채운다 — 링크를 만들 때 그 값이 들어간다
  const name = nameDraft ?? (sheet.invite ? sheet.invite.respondentName : (sheet.guest?.name ?? ""));
  const email = emailDraft ?? (sheet.invite ? sheet.invite.respondentEmail : (sheet.guest?.email ?? ""));
  const channel = locked ?? sheet.channels.find((c) => c.slug === channelSlug) ?? sheet.channels[0] ?? null;
  const scriptCount = sheet.items.filter((i) => i.kind === "script").length;
  const reviewed = Boolean(sheet.session?.reviewedAt);
  const url = sheet.invite && origin ? inviteUrl(origin, sheet.invite.token, channel?.slug) : "";
  const mail = channel ? buildInviteMail({ channel, respondentName: name, url: url || "(링크를 만들면 여기에 들어가요)", questionCount: scriptCount }) : null;

  const emailValid = () => {
    if (email.trim() && !isEmail(email)) {
      setEmailError("이메일 주소를 확인해 주세요.");
      return false;
    }
    setEmailError(null);
    return true;
  };

  const saveContact = async () => {
    if (!sheet.invite || !emailValid()) return;
    if (nameDraft === null && emailDraft === null) return;
    const res = await act("/link", { method: "PATCH", json: { respondentName: name.trim() || null, respondentEmail: email.trim() || null } });
    if (res) {
      setNameDraft(null);
      setEmailDraft(null);
    }
  };

  const makeLink = async (kind: "link" | "relink") => {
    if (!channel || !emailValid()) return;
    setBusy(kind);
    const res = await act("/link", { method: "POST", json: { channelSlug: channel.slug, respondentName: name.trim() || null, respondentEmail: email.trim() || null } });
    setBusy(null);
    if (res) {
      setNameDraft(null);
      setEmailDraft(null);
    }
  };

  const markShared = async () => {
    if (sheet.invite && !sheet.invite.sharedAt) await act("/link", { method: "PATCH", json: { shared: true } });
  };

  return (
    <section className="grid content-start gap-5 rounded-xl border bg-card p-4 sm:p-5" aria-labelledby="pre-link-title" data-testid="pre-link-card">
      <div className="grid gap-1.5">
        <h3 id="pre-link-title" className="text-base font-semibold">
          출연자에게 사전 인터뷰 링크 보내기
        </h3>
        <p className="text-sm text-muted-foreground">
          출연자는 링크를 열어 자기 휴대폰에서 질문 {scriptCount}개에 혼자 답해요. 진행 바와 질문별 말로 답하기{sheet.ai.ready ? ", AI 꼬리 질문" : ""}이 나오고, 답변은 이 화면으로 자동으로 들어와요.
        </p>
      </div>
      <Stages sheet={sheet} />
      <p className="text-sm font-medium tabular" data-testid="pre-progress-line">
        {progressLine(sheet)}
      </p>

      <div className="grid gap-1.5 border-t pt-4">
        <div className="flex items-start gap-3">
          <Checkbox
            id="pre-reviewed"
            className="mt-0.5 size-5"
            checked={reviewed}
            disabled={!scriptCount || busy === "review"}
            onCheckedChange={async (v) => {
              setBusy("review");
              await act("/review", { method: "POST", json: { checked: v === true } });
              setBusy(null);
            }}
            data-testid="pre-review"
          />
          <label htmlFor="pre-reviewed" className="cursor-pointer text-base leading-relaxed">
            {REVIEW_LABEL}
          </label>
        </div>
        <p className="pl-8 text-xs text-muted-foreground">
          {reviewed && sheet.session?.reviewedAt ? `검수 ${formatDateTime(sheet.session.reviewedAt)} · 질문을 고치면 다시 검수해야 해요` : scriptCount ? "검수해야 링크를 만들 수 있어요" : "질문을 먼저 넣어 주세요"}
        </p>
      </div>

      <fieldset className="grid gap-2">
        <legend className="mb-1.5 text-sm font-medium">어느 채널 인터뷰인가요?</legend>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="채널">
          {sheet.channels.map((c) => {
            const checked = (locked?.slug ?? channelSlug) === c.slug;
            const disabled = Boolean(locked) && !checked;
            return (
              <label
                key={c.slug}
                className={cn(
                  "press inline-flex h-9 cursor-pointer items-center rounded-lg border px-3 text-sm font-medium has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring",
                  checked ? "border-primary bg-secondary text-secondary-foreground" : "bg-card text-foreground hover:bg-muted",
                  disabled && "cursor-not-allowed opacity-50",
                )}
              >
                <input type="radio" name="pre-channel" value={c.slug} className="sr-only" checked={checked} disabled={disabled} onChange={() => setChannelSlug(c.slug)} data-testid={`pre-channel-${c.slug}`} />
                {c.name}
              </label>
            );
          })}
        </div>
        <p className="text-xs text-muted-foreground" data-testid="pre-channel-hint">
          {locked ? "링크를 만든 뒤라 채널을 바꿀 수 없어요. 채널 이름은 출연자 화면 머리와 안내 메일에 들어가요." : "링크를 만들면 채널이 고정되고, 이후에는 바꿀 수 없어요."}
        </p>
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="출연자 이름 (AI에 보내지 않음)" htmlFor="pre-respondent-name" hint="비워 두면 출연자가 시작할 때 이름을 적어요">
          <Input id="pre-respondent-name" value={name} maxLength={40} onChange={(e) => setNameDraft(e.target.value)} onBlur={() => void saveContact()} placeholder="홍길동" data-testid="pre-respondent-name" />
        </Field>
        <Field label="원고 받을 이메일 (AI에 보내지 않음)" htmlFor="pre-respondent-email" error={emailError} hint="출연자 확인 화면에 미리 채워져요">
          <Input
            id="pre-respondent-email"
            type="email"
            value={email}
            maxLength={254}
            aria-invalid={emailError ? true : undefined}
            onChange={(e) => {
              setEmailDraft(e.target.value);
              if (emailError) setEmailError(null);
            }}
            onBlur={() => void saveContact()}
            placeholder="name@example.com"
            data-testid="pre-respondent-email"
          />
        </Field>
      </div>

      {sheet.invite ? (
        <div className="grid gap-3">
          <Field label="출연자 전용 링크" htmlFor="pre-link-url" hint={`${formatDateTime(sheet.invite.expiresAt)}까지 열려요${sheet.invite.sharedAt ? " · 보낸 것으로 표시했어요" : " · 복사하거나 메일로 보내면 보낸 것으로 표시해요"}`}>
            <div className="flex gap-2">
              <Input id="pre-link-url" readOnly value={url} className="min-w-0 flex-1 font-medium" onFocus={(e) => e.currentTarget.select()} data-testid="pre-link" />
              <Button
                type="button"
                variant="outline"
                onClick={async () => {
                  if (await copyText(url, "링크를 복사했어요")) await markShared();
                }}
                data-testid="pre-link-copy"
              >
                <Copy /> 복사
              </Button>
            </div>
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!channel}
              onClick={async () => {
                if (!channel) return;
                const text = buildKakaoText({ channel, respondentName: name, url, questionCount: scriptCount });
                if (await copyText(text, "카카오톡용 문구를 복사했어요")) await markShared();
              }}
              data-testid="pre-kakao"
            >
              <MessageSquareText /> 카카오톡용 문구 복사
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!mailReady || !channel}
              aria-describedby={mailReady ? undefined : "pre-mail-off"}
              onClick={() => setSendOpen((n) => n + 1)}
              data-testid="pre-mail-send"
            >
              <Mail /> 메일로 보내기
            </Button>
            <Button type="button" variant="ghost" size="sm" loading={busy === "relink"} disabled={!reviewed} onClick={() => setConfirmRelink(true)} data-testid="pre-relink">
              <RefreshCw /> 링크 다시 만들기
            </Button>
            <Button type="button" variant="link" size="sm" onClick={() => document.getElementById("pre-answers")?.focus()}>
              답변 현황 보기
            </Button>
          </div>
          {mailStatus.data && !mailReady ? (
            <p id="pre-mail-off" className="text-xs text-muted-foreground" data-testid="pre-mail-off">
              <span className="font-medium text-foreground">먼저 메일을 연결해 주세요.</span> {mailStatus.data.problem?.message ?? "연결 전에는 링크나 카카오톡용 문구를 복사해 직접 보내 주세요."}{" "}
              <Link href={MAIL_CONNECT_PATH} className="font-medium text-primary underline-offset-4 hover:underline" data-testid="pre-mail-connect">
                설정에서 연결하기
              </Link>
            </p>
          ) : null}
        </div>
      ) : (
        <div className="grid gap-2">
          <Button
            type="button"
            variant={primary ? "secondary" : "outline"}
            className="justify-self-start"
            disabled={!reviewed || !channel || !scriptCount}
            loading={busy === "link"}
            onClick={() => void makeLink("link")}
            data-testid="pre-make-link"
          >
            <Link2 /> 링크 만들기
          </Button>
        </div>
      )}

      <div className="grid gap-2 border-t pt-4">
        <Button type="button" variant="ghost" size="sm" className="-ml-2 justify-self-start" aria-expanded={mailOpen} aria-controls="pre-mail-draft" onClick={() => setMailOpen((v) => !v)} data-testid="pre-mail-toggle">
          안내 메일 초안 미리보기
        </Button>
        {mailOpen && mail ? (
          <div id="pre-mail-draft" className="grid gap-2 rounded-lg border bg-background px-3.5 py-3 text-sm" data-testid="pre-mail-draft">
            <p className="font-medium">제목: {mail.subject}</p>
            <p className="whitespace-pre-line break-words text-muted-foreground">{mail.body}</p>
          </div>
        ) : null}
      </div>

      {sendOpen && mailStatus.data && sheet.invite && channel ? (
        <InviteMailDialog
          key={sendOpen}
          open
          onOpenChange={(v) => (v ? null : setSendOpen(0))}
          projectId={projectId}
          mail={buildInviteMail({ channel, respondentName: name, url, questionCount: scriptCount })}
          sender={mailStatus.data}
          defaultTo={email.trim() || sheet.guest?.email || ""}
          onSent={() => setEmailDraft(null)}
        />
      ) : null}

      <ConfirmDialog
        open={confirmRelink}
        onOpenChange={setConfirmRelink}
        title="링크를 다시 만들까요?"
        description="지금 링크는 바로 쓸 수 없게 돼요. 출연자가 적어 둔 답은 새 링크에서 그대로 이어져요. 새 링크를 출연자에게 다시 보내 주세요."
        confirmLabel="다시 만들기"
        loading={busy === "relink"}
        onConfirm={() => {
          setConfirmRelink(false);
          void makeLink("relink");
        }}
      />
    </section>
  );
}
