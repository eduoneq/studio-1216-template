"use client";

import * as React from "react";
import Link from "next/link";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, Mail } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/controls";
import { ErrorNotice } from "@/components/common/status";
import { useMailStatus } from "@/components/mail/use-mail";
import { api, errorMessage, ApiError } from "@/lib/client/api";
import { invalidateProject } from "@/lib/client/queries";
import { formatDateTime } from "@/lib/format";
import { buildConfirmationMail, mailToClipboardText } from "@/lib/guests/mail";
import { MAIL_CONNECT_PATH } from "@/lib/mail/catalog";
import type { ChannelDTO, GuestDTO } from "@/lib/types";
import { guestKeys, useConfirmMailRecord, type ConfirmMailRecord } from "./queries";

/**
 * 출연 확정 안내 메일 — 초안 · 문구 복사 · 연결한 메일로 보내기(설정 › 메일 보내기).
 * 메일 연결 전이면 보내기 대신 메일 보내기 화면과 같은 안내와 설정으로 가는 링크를 보인다. 문구 복사는 언제나 된다.
 * primary: 이 화면의 주요 행동이 이 메일일 때만 채운 버튼으로 그린다(화면당 하나 — 보내기, 연결 전이면 설정에서 연결하기).
 */
export function ConfirmationMail({
  projectId,
  guest,
  channel,
  primary = false,
}: {
  projectId: string;
  guest: Pick<GuestDTO, "name" | "topic" | "email">;
  channel: Pick<ChannelDTO, "name" | "email"> | null;
  primary?: boolean;
}) {
  const qc = useQueryClient();
  const draft = buildConfirmationMail(guest, channel);
  const [copied, setCopied] = React.useState(false);
  const mail = useMailStatus();
  const record = useConfirmMailRecord(projectId);
  const send = useMutation({
    mutationFn: () => api<{ sent: ConfirmMailRecord }>(`/api/projects/${projectId}/guest/confirm-mail`, { method: "POST" }).then((r) => r.sent),
    onSuccess: (sent) => {
      qc.setQueryData(guestKeys.confirmMail(projectId), sent);
      invalidateProject(qc, projectId);
      toast.success("확정 안내 메일을 보냈어요");
    },
    onError: (err) => {
      // 그사이 연결이 끊기거나 키가 바뀌었으면 연결 상태부터 다시 읽는다
      if (err instanceof ApiError && err.status === 409) void mail.refetch();
    },
  });
  const copy = async () => {
    const ok = await navigator.clipboard
      .writeText(mailToClipboardText(draft))
      .then(() => true)
      .catch(() => false);
    if (ok) {
      setCopied(true);
      toast.success("안내 메일 문구를 복사했어요");
    } else toast.error("복사하지 못했어요. 아래 글을 직접 골라 복사해 주세요");
  };
  const last = send.data ?? record.data ?? null;
  const connected = Boolean(mail.data?.configured);
  const noEmail = !draft.to;

  return (
    <section className="grid gap-3" aria-labelledby="confirm-mail-title" data-testid="confirmation-mail">
      <div className="grid gap-0.5">
        <h3 id="confirm-mail-title" className="text-base font-semibold">
          출연 확정 안내 메일
        </h3>
        <p className="text-sm text-muted-foreground">고쳐 쓰려면 복사해서 메일에 붙여 넣어요.</p>
      </div>
      <dl className="grid gap-1 rounded-lg border bg-card px-3 py-2.5 text-sm">
        <div className="flex gap-2">
          <dt className="w-16 shrink-0 text-muted-foreground">받는 사람</dt>
          <dd className="min-w-0 break-all" data-testid="mail-to">
            {draft.to || "이메일 없음 — 출연자 정보에서 적을 수 있어요"}
          </dd>
        </div>
        <div className="flex gap-2">
          <dt className="w-16 shrink-0 text-muted-foreground">제목</dt>
          <dd className="min-w-0 font-medium" data-testid="mail-subject">
            {draft.subject}
          </dd>
        </div>
        {connected && mail.data?.address ? (
          <div className="flex gap-2">
            <dt className="w-16 shrink-0 text-muted-foreground">보내는 주소</dt>
            <dd className="min-w-0 break-all" data-testid="mail-from">
              {mail.data.fromName ? `${mail.data.fromName} <${mail.data.address}>` : mail.data.address}
            </dd>
          </div>
        ) : null}
      </dl>
      <pre className="max-h-64 overflow-y-auto whitespace-pre-wrap break-keep rounded-lg border bg-muted/40 px-3 py-2.5 font-sans text-sm leading-relaxed" data-testid="mail-body">
        {draft.body}
      </pre>

      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => void copy()} data-testid="copy-mail">
          {copied ? <Check /> : <Copy />} 문구 복사
        </Button>
        {mail.isLoading ? (
          <Skeleton className="h-9 w-32" />
        ) : connected ? (
          <Button
            type="button"
            size="sm"
            variant={primary && !last ? "default" : "outline"}
            loading={send.isPending}
            disabled={noEmail}
            aria-describedby={noEmail ? "confirm-mail-no-email" : undefined}
            onClick={() => send.mutate()}
            data-testid="send-mail"
          >
            <Mail /> {last ? "다시 보내기" : "메일로 보내기"}
          </Button>
        ) : null}
      </div>
      {connected && noEmail ? (
        <p id="confirm-mail-no-email" className="text-xs text-muted-foreground">
          출연자 이메일이 없어요. 출연자 정보에 이메일을 적으면 보낼 수 있어요.
        </p>
      ) : null}
      {mail.error ? (
        <ErrorNotice title="메일 연결 상태를 불러오지 못했어요" error={{ code: "MAIL_STATUS_FAILED", message: errorMessage(mail.error) }} />
      ) : mail.data && !connected ? (
        <div className="grid gap-1.5 rounded-lg border bg-card px-3 py-2.5" data-testid="confirm-mail-not-connected">
          <p className="text-sm font-medium">먼저 메일을 연결해 주세요</p>
          <p className="text-sm text-muted-foreground">
            {mail.data.problem?.message ?? "설정에서 보내는 메일 계정을 한 번 연결하면 여기서 바로 보낼 수 있어요. 연결 전에는 메일을 보내지 않아요."}
          </p>
          {/* 다른 주요 버튼이 없는 곳(정보 시트의 안내 메일)에서만 채운 버튼 — 메일 보내기 화면과 같다 */}
          <Button asChild variant={primary ? "default" : "outline"} size="sm" className="justify-self-start">
            <Link href={MAIL_CONNECT_PATH} data-testid="confirm-mail-connect">
              설정에서 연결하기
            </Link>
          </Button>
        </div>
      ) : null}

      {send.error ? (
        <p role="alert" className="text-sm text-destructive" data-testid="confirm-mail-error">
          {errorMessage(send.error)}
        </p>
      ) : null}
      {last ? (
        <p className="tabular text-sm text-muted-foreground" data-testid="confirm-mail-sent">
          <Check className="mr-1 inline size-4 text-success" aria-hidden />
          보냈어요 · {formatDateTime(last.sentAt)} · {last.to}
        </p>
      ) : null}
    </section>
  );
}
