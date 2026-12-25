"use client";

import * as React from "react";
import { CheckCircle2, CircleAlert, ClipboardCopy, Mail, RotateCcw, Unplug } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/controls";
import { ErrorNotice } from "@/components/common/status";
import { errorMessage } from "@/lib/client/api";
import { useIsClient } from "@/lib/client/hooks";
import { formatDateTime } from "@/lib/format";
import { MAIL_CONNECT_PATH, mailConnectGuideText, type MailStatusDTO } from "@/lib/mail/catalog";
import { copyText } from "@/components/share/use-share";
import { MailConnectDialog } from "./connect-dialog";
import { useDisconnectMail, useMailStatus, useTestMail } from "./use-mail";

/**
 * 설정 > 연결 상태 > '메일 보내기' 묶음 (결정 A6·A9).
 *  - 상태 칩(연결됨: 주소·서비스 / 연결 필요), 주요 버튼 `메일 연결하기`(연결 후 `시험 메일 보내기`·`다시 연결`·`연결 끊기`)
 *  - `연결 안내 복사`: 대표님께 보낼 안내문 + 이 화면 주소(/settings?connect=mail)
 *  - /settings?connect=mail 로 열면 연결 대화상자가 바로 열린다(로그인이 필요하면 로그인 뒤 같은 주소로 돌아온다)
 */
export function MailSettingsGroup() {
  const { data: mail, error, isLoading, refetch, isRefetching } = useMailStatus();
  const [open, setOpen] = React.useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = React.useState(false);
  const test = useTestMail();
  const disconnect = useDisconnectMail();

  // 딥링크: 주소에 connect=mail 이 있으면 대화상자를 연다(붙은 뒤 한 번)
  const mounted = useIsClient();
  const [deepLinkChecked, setDeepLinkChecked] = React.useState(false);
  if (mounted && !deepLinkChecked) {
    setDeepLinkChecked(true);
    if (new URLSearchParams(window.location.search).get("connect") === "mail") setOpen(true);
  }

  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next) {
      const url = new URL(window.location.href);
      if (url.searchParams.get("connect") === "mail") {
        url.searchParams.delete("connect");
        window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
      }
    }
  };

  const copyGuide = async () => {
    const ok = await copyText(mailConnectGuideText(window.location.origin));
    if (ok) toast.success("연결 안내를 복사했어요.", { description: "카카오톡이나 메일에 붙여 넣어 대표님께 보낼 수 있어요." });
    else toast.error("복사하지 못했어요.", { description: `이 주소를 직접 보내 주세요: ${window.location.origin}${MAIL_CONNECT_PATH}` });
  };

  const sendTest = () =>
    test.mutate(undefined, {
      onSuccess: (m) => toast.success("시험 메일을 보냈어요.", { description: `${m.address ?? "보내는 주소"} 받은편지함을 확인해 주세요.` }),
      onError: (e) => toast.error(errorMessage(e)),
    });

  return (
    <div className="grid gap-3 px-4 py-4 md:grid-cols-[200px_minmax(0,1fr)] md:gap-6 md:px-5" data-testid="mail-settings">
      <div>
        <h3 className="text-base font-semibold">메일 보내기</h3>
        <p className="mt-0.5 text-sm text-muted-foreground">내보낸 파일을 메일로 보내요</p>
      </div>
      <div className="grid min-w-0 content-start gap-2">
        {isLoading ? (
          <>
            <Skeleton className="h-5 w-48" />
            <Skeleton className="h-9 w-64" />
          </>
        ) : error || !mail ? (
          <ErrorNotice
            title="메일 연결 상태를 불러오지 못했어요"
            error={{ code: "MAIL_STATUS_FAILED", message: errorMessage(error) }}
            action={
              <Button size="xs" variant="outline" loading={isRefetching} onClick={() => void refetch()}>
                <RotateCcw /> 다시 시도
              </Button>
            }
          />
        ) : (
          <MailState
            mail={mail}
            onConnect={() => onOpenChange(true)}
            onTest={sendTest}
            testing={test.isPending}
            onDisconnect={() => setConfirmDisconnect(true)}
            onCopyGuide={() => void copyGuide()}
          />
        )}
      </div>

      <MailConnectDialog open={open} onOpenChange={onOpenChange} status={mail} />
      <ConfirmDialog
        open={confirmDisconnect}
        onOpenChange={setConfirmDisconnect}
        title="메일 연결을 끊을까요?"
        description="저장한 앱 비밀번호도 함께 지워져요. 다시 보내려면 메일을 다시 연결해야 해요."
        confirmLabel="연결 끊기"
        destructive
        loading={disconnect.isPending}
        onConfirm={() =>
          disconnect.mutate(undefined, {
            onSuccess: () => {
              toast.success("메일 연결을 끊었어요.");
              setConfirmDisconnect(false);
            },
            onError: (e) => toast.error(errorMessage(e)),
          })
        }
      />
    </div>
  );
}

function MailState({
  mail,
  onConnect,
  onTest,
  testing,
  onDisconnect,
  onCopyGuide,
}: {
  mail: MailStatusDTO;
  onConnect: () => void;
  onTest: () => void;
  testing: boolean;
  onDisconnect: () => void;
  onCopyGuide: () => void;
}) {
  const guideButton = (
    <Button variant="outline" size="sm" className="h-9 sm:h-8" onClick={onCopyGuide}>
      <ClipboardCopy aria-hidden /> 연결 안내 복사
    </Button>
  );

  if (mail.source === "env") {
    return (
      <>
        <div className="flex flex-wrap items-center gap-2">
          <span className="min-w-0 break-all font-medium">{mail.address ?? "보내는 주소 없음"}</span>
          <StateChip ok={mail.configured} />
        </div>
        <p className="max-w-[72ch] text-sm text-muted-foreground" data-testid="mail-status-detail">
          서버 설정으로 연결됨 · {mail.host}:{mail.port}. 이 화면에서는 바꿀 수 없어요.
          {mail.problem ? ` ${mail.problem.message}` : ""}
        </p>
        <div className="flex flex-wrap gap-2 pt-1">
          <Button variant="outline" size="sm" className="h-9 sm:h-8" onClick={onTest} loading={testing} disabled={!mail.configured}>
            <Mail aria-hidden /> 시험 메일 보내기
          </Button>
        </div>
      </>
    );
  }

  if (mail.source === "none") {
    return (
      <>
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">보내는 메일 계정</span>
          <StateChip ok={false} />
        </div>
        <p className="max-w-[72ch] text-sm text-muted-foreground" data-testid="mail-status-detail">
          {mail.canSave
            ? "대표님 메일(Gmail·네이버·다음 또는 직접 입력)을 연결하면 내보낸 파일을 메일로 보낼 수 있어요. 연결 전에는 메일을 보내지 않아요."
            : mail.saveBlockedReason}
        </p>
        <div className="flex flex-wrap gap-2 pt-1">
          <Button size="sm" className="h-9 sm:h-8" onClick={onConnect} data-testid="mail-connect-open">
            <Mail aria-hidden /> 메일 연결하기
          </Button>
          {guideButton}
        </div>
      </>
    );
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 break-all font-medium" data-testid="mail-status-address">
          {mail.address}
        </span>
        <StateChip ok={mail.configured} reconnect={Boolean(mail.problem)} />
      </div>
      <p className="max-w-[72ch] text-sm text-muted-foreground" data-testid="mail-status-detail">
        {mail.problem
          ? mail.problem.message
          : `${mail.providerLabel} · 보내는 이름 ${mail.fromName}${mail.verifiedAt ? ` · 마지막 확인 ${formatDateTime(mail.verifiedAt)}` : ""}`}
      </p>
      <div className="flex flex-wrap gap-2 pt-1">
        {mail.problem ? (
          <Button size="sm" className="h-9 sm:h-8" onClick={onConnect} data-testid="mail-connect-open">
            <RotateCcw aria-hidden /> 다시 연결
          </Button>
        ) : (
          <>
            <Button variant="outline" size="sm" className="h-9 sm:h-8" onClick={onTest} loading={testing}>
              <Mail aria-hidden /> 시험 메일 보내기
            </Button>
            <Button variant="outline" size="sm" className="h-9 sm:h-8" onClick={onConnect} data-testid="mail-connect-open">
              <RotateCcw aria-hidden /> 다시 연결
            </Button>
          </>
        )}
        <Button variant="destructive-outline" size="sm" className="h-9 sm:h-8" onClick={onDisconnect}>
          <Unplug aria-hidden /> 연결 끊기
        </Button>
        {guideButton}
      </div>
    </>
  );
}

function StateChip({ ok, reconnect }: { ok: boolean; reconnect?: boolean }) {
  return ok ? (
    <Badge variant="success" data-testid="mail-state">
      <CheckCircle2 /> 연결됨
    </Badge>
  ) : (
    <Badge variant="warning" data-testid="mail-state">
      <CircleAlert /> {reconnect ? "다시 연결 필요" : "연결 필요"}
    </Badge>
  );
}
