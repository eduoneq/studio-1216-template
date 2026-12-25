"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, CircleAlert, ClipboardCopy, LogIn, RotateCcw, Unplug, Wrench } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/controls";
import { ErrorNotice } from "@/components/common/status";
import { api, errorMessage } from "@/lib/client/api";
import { useIsClient } from "@/lib/client/hooks";
import { formatDateTime } from "@/lib/format";
import {
  GOOGLE_CONNECT_PATH,
  GOOGLE_START_PATH,
  GOOGLE_STATUS_PATH,
  googleCallbackMessage,
  googleConnectGuideText,
  type GoogleStatusDTO,
} from "@/lib/google/catalog";

/**
 * 설정 > 연결 상태 > '구글 계정' 묶음.
 *  - 상태 칩: 연결됨 · 연결 필요 · 다시 연결 필요 · 개발자 설정 필요(GOOGLE_CLIENT_ID · GOOGLE_CLIENT_SECRET 없음)
 *  - `구글 계정 연결`(주요 행동) → 구글 동의 화면 → 돌아오면 연결한 계정 주소
 *  - `연결 끊기`(구글에 연결 키 폐기 요청 + 저장한 연결 삭제) · `연결 안내 복사`(대표님께 보낼 3단계 안내)
 *  - /settings?connect=google 로 열면 이 묶음으로 내려와 연결 버튼에 초점을 둔다
 */

const googleKey = ["settings", "google"] as const;

function useGoogleStatus() {
  return useQuery({
    queryKey: googleKey,
    queryFn: () => api<{ google: GoogleStatusDTO }>(GOOGLE_STATUS_PATH).then((r) => r.google),
    staleTime: 15_000,
  });
}

function useDisconnectGoogle() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api<{ ok: true; revoked: boolean; google: GoogleStatusDTO }>(GOOGLE_STATUS_PATH, { method: "DELETE" }),
    onSuccess: (r) => qc.setQueryData(googleKey, r.google),
  });
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    ta.remove();
    return ok;
  }
}

type CallbackNotice = { kind: "connected"; partial: boolean } | { kind: "error"; reason: string } | null;

/** 콜백이 붙인 주소 값(google=connected|error, reason)을 한 번 읽고 지운다 */
function useCallbackNotice(): CallbackNotice {
  const mounted = useIsClient();
  const [notice, setNotice] = React.useState<CallbackNotice>(null);
  const [checked, setChecked] = React.useState(false);
  if (mounted && !checked) {
    setChecked(true);
    const q = new URLSearchParams(window.location.search);
    const g = q.get("google");
    if (g === "connected") setNotice({ kind: "connected", partial: q.get("partial") === "1" });
    else if (g === "error") setNotice({ kind: "error", reason: q.get("reason") ?? "unknown" });
  }
  React.useEffect(() => {
    if (!notice) return;
    const url = new URL(window.location.href);
    for (const k of ["google", "reason", "partial"]) url.searchParams.delete(k);
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
    if (notice.kind === "connected") {
      if (notice.partial) toast.warning("구글 계정을 연결했지만 허용하지 않은 항목이 있어요.", { description: "아래 안내를 보고 '다시 연결'에서 모두 허용해 주세요." });
      else toast.success("구글 계정을 연결했어요.");
    }
  }, [notice]);
  return notice;
}

export function GoogleAccountGroup() {
  const { data: google, error, isLoading, refetch, isRefetching } = useGoogleStatus();
  const disconnect = useDisconnectGoogle();
  const [confirmDisconnect, setConfirmDisconnect] = React.useState(false);
  const notice = useCallbackNotice();
  const groupRef = React.useRef<HTMLDivElement>(null);
  const connectRef = React.useRef<HTMLAnchorElement>(null);

  // 딥링크: /settings?connect=google 또는 콜백에서 돌아오면 이 묶음으로 내려온다(붙은 뒤 한 번)
  const mounted = useIsClient();
  const scrolled = React.useRef(false);
  React.useEffect(() => {
    if (!mounted || scrolled.current || isLoading) return;
    const q = new URLSearchParams(window.location.search);
    const wanted = q.get("connect") === "google" || window.location.hash === "#google" || notice !== null;
    scrolled.current = true;
    if (!wanted) return;
    groupRef.current?.scrollIntoView({ block: "center" });
    connectRef.current?.focus({ preventScroll: true });
    if (q.get("connect") === "google") {
      const url = new URL(window.location.href);
      url.searchParams.delete("connect");
      window.history.replaceState(window.history.state, "", url.pathname + url.search + "#google");
    }
  }, [mounted, isLoading, notice]);

  const copyGuide = async () => {
    const ok = await copyText(googleConnectGuideText(window.location.origin));
    if (ok) toast.success("연결 안내를 복사했어요.", { description: "카카오톡이나 메일에 붙여 넣어 대표님께 보낼 수 있어요." });
    else toast.error("복사하지 못했어요.", { description: `이 주소를 직접 보내 주세요: ${window.location.origin}${GOOGLE_CONNECT_PATH}` });
  };

  const copyRedirect = async (uri: string) => {
    const ok = await copyText(uri);
    if (ok) toast.success("리디렉션 URI 를 복사했어요.");
    else toast.error("복사하지 못했어요.", { description: uri });
  };

  return (
    <div
      ref={groupRef}
      id="google"
      className="grid scroll-mt-20 gap-3 px-4 py-4 md:grid-cols-[200px_minmax(0,1fr)] md:gap-6 md:px-5"
      data-testid="google-settings"
    >
      <div>
        <h3 className="text-base font-semibold">구글 계정</h3>
        <p className="mt-0.5 text-sm text-muted-foreground">원고를 구글 문서로 만들고 Gmail 로 보내요</p>
      </div>
      <div className="grid min-w-0 content-start gap-2">
        {notice?.kind === "error" ? (
          <ErrorNotice
            title="구글 계정을 연결하지 못했어요"
            error={{ code: `GOOGLE_${notice.reason.toUpperCase().replace(/[^A-Z_]/g, "")}`, message: googleCallbackMessage(notice.reason) }}
            className="mb-1"
          />
        ) : null}
        {isLoading ? (
          <>
            <Skeleton className="h-5 w-48" />
            <Skeleton className="h-9 w-64" />
          </>
        ) : error || !google ? (
          <ErrorNotice
            title="구글 연결 상태를 불러오지 못했어요"
            error={{ code: "GOOGLE_STATUS_FAILED", message: errorMessage(error) }}
            action={
              <Button size="xs" variant="outline" loading={isRefetching} onClick={() => void refetch()}>
                <RotateCcw /> 다시 시도
              </Button>
            }
          />
        ) : (
          <GoogleState
            google={google}
            connectRef={connectRef}
            onDisconnect={() => setConfirmDisconnect(true)}
            onCopyGuide={() => void copyGuide()}
            onCopyRedirect={(uri) => void copyRedirect(uri)}
          />
        )}
      </div>

      <ConfirmDialog
        open={confirmDisconnect}
        onOpenChange={setConfirmDisconnect}
        title="구글 계정 연결을 끊을까요?"
        description="구글에 연결 키 폐기를 요청하고 저장한 연결을 지워요. 이미 만든 구글 문서와 보낸 메일은 그대로 남아요. 다시 쓰려면 다시 연결해야 해요."
        confirmLabel="연결 끊기"
        destructive
        loading={disconnect.isPending}
        onConfirm={() =>
          disconnect.mutate(undefined, {
            onSuccess: (r) => {
              if (r.revoked) toast.success("구글 계정 연결을 끊었어요.");
              else toast.warning("저장한 연결은 지웠지만 구글의 폐기 확인을 받지 못했어요.", { description: "구글 계정 > 보안 > 타사 앱 연결에서 직접 지울 수 있어요." });
              setConfirmDisconnect(false);
            },
            onError: (e) => toast.error(errorMessage(e)),
          })
        }
      />
    </div>
  );
}

function EnvNames({ names }: { names: string[] }) {
  return (
    <span className="flex flex-wrap gap-1.5">
      {names.map((n) => (
        <code key={n} className="rounded-sm border bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground">
          {n}
        </code>
      ))}
    </span>
  );
}

function StateChip({ state }: { state: GoogleStatusDTO["state"] }) {
  if (state === "connected")
    return (
      <Badge variant="success" data-testid="google-state">
        <CheckCircle2 /> 연결됨
      </Badge>
    );
  if (state === "unconfigured")
    return (
      <Badge variant="warning" data-testid="google-state">
        <Wrench /> 개발자 설정 필요
      </Badge>
    );
  return (
    <Badge variant="warning" data-testid="google-state">
      <CircleAlert /> {state === "reconnect" ? "다시 연결 필요" : "연결 필요"}
    </Badge>
  );
}

function capabilityLine(g: GoogleStatusDTO): string {
  const parts: string[] = [];
  if (g.capabilities.googleDocs) parts.push("구글 문서 만들기·공유");
  if (g.capabilities.gmailDraft) parts.push("Gmail 임시보관함·보내기");
  else if (g.capabilities.gmailSend) parts.push("Gmail 보내기");
  return parts.join(" · ");
}

function GoogleState({
  google: g,
  connectRef,
  onDisconnect,
  onCopyGuide,
  onCopyRedirect,
}: {
  google: GoogleStatusDTO;
  connectRef: React.RefObject<HTMLAnchorElement | null>;
  onDisconnect: () => void;
  onCopyGuide: () => void;
  onCopyRedirect: (uri: string) => void;
}) {
  const guideButton = (
    <Button variant="outline" size="sm" className="h-9 sm:h-8" onClick={onCopyGuide} data-testid="google-copy-guide">
      <ClipboardCopy aria-hidden /> 연결 안내 복사
    </Button>
  );

  if (g.state === "unconfigured") {
    return (
      <>
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">원고 보낼 구글 계정</span>
          <StateChip state={g.state} />
        </div>
        <p className="max-w-[72ch] text-sm text-muted-foreground" data-testid="google-status-detail">
          개발자 설정이 필요해요. 구글 클라우드에서 OAuth 클라이언트(웹 애플리케이션)를 만들고 아래 환경 변수를 서버에 넣은 뒤 다시 배포하면 이 자리에 연결 버튼이 생겨요.
        </p>
        <EnvNames names={g.missingEnv.length ? g.missingEnv : ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"]} />
        <div className="grid gap-1 pt-1 text-sm">
          <span className="text-muted-foreground">구글 클라우드에 넣을 승인된 리디렉션 URI</span>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <code className="min-w-0 break-all rounded-sm border bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground" data-testid="google-redirect-uri">
              {g.redirectUri}
            </code>
            <Button variant="ghost" size="xs" onClick={() => onCopyRedirect(g.redirectUri)}>
              <ClipboardCopy aria-hidden /> 복사
            </Button>
          </div>
        </div>
      </>
    );
  }

  const blocked = !g.canSave ? (
    <p className="max-w-[72ch] text-sm text-warning" data-testid="google-save-blocked">
      {g.saveBlockedReason}
    </p>
  ) : null;

  if (g.state === "needs_connect") {
    return (
      <>
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">원고 보낼 구글 계정</span>
          <StateChip state={g.state} />
        </div>
        <p className="max-w-[72ch] text-sm text-muted-foreground" data-testid="google-status-detail">
          대표님 구글 계정을 연결하면 원고를 구글 문서로 만들어 편집 권한을 나누고, PDF 를 붙여 Gmail 로 보낼 수 있어요. 연결 전에는 구글로 아무것도 보내지 않아요.
        </p>
        {blocked}
        {/* 설정 화면의 채운 보라 버튼은 '메일 연결하기' 하나로 둔다(뷰당 1개) — 구글 묶음 버튼은 모두 outline */}
        <div className="flex flex-wrap gap-2 pt-1">
          {g.canSave ? (
            <Button asChild variant="outline" size="sm" className="h-9 sm:h-8">
              <a href={GOOGLE_START_PATH} ref={connectRef} data-testid="google-connect">
                <LogIn aria-hidden /> 구글 계정 연결
              </a>
            </Button>
          ) : (
            <Button variant="outline" size="sm" className="h-9 sm:h-8" disabled data-testid="google-connect">
              <LogIn aria-hidden /> 구글 계정 연결
            </Button>
          )}
          {guideButton}
        </div>
      </>
    );
  }

  const reconnect = g.state === "reconnect";
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 break-all font-medium" data-testid="google-status-email">
          {g.email}
        </span>
        <StateChip state={g.state} />
      </div>
      <p className="max-w-[72ch] text-sm text-muted-foreground" data-testid="google-status-detail">
        {reconnect
          ? (g.problem?.message ?? "구글 연결이 만료되었거나 취소되었어요. '다시 연결'을 눌러 주세요.")
          : [capabilityLine(g), g.connectedAt ? `연결 ${formatDateTime(g.connectedAt)}` : null, g.lastUsedAt ? `마지막 사용 ${formatDateTime(g.lastUsedAt)}` : null]
              .filter(Boolean)
              .join(" · ")}
      </p>
      {!reconnect && g.missingPermissions.length ? (
        <p className="max-w-[72ch] text-sm text-warning" data-testid="google-missing">
          허용하지 않은 항목: {g.missingPermissions.join(", ")}. 쓰려면 &lsquo;다시 연결&rsquo;을 누르고 모두 허용해 주세요.
        </p>
      ) : null}
      {blocked}
      <div className="flex flex-wrap gap-2 pt-1">
        {g.canSave ? (
          <Button asChild variant="outline" size="sm" className="h-9 sm:h-8">
            <a href={GOOGLE_START_PATH} ref={connectRef} data-testid="google-connect">
              <RotateCcw aria-hidden /> 다시 연결
            </a>
          </Button>
        ) : null}
        <Button variant="destructive-outline" size="sm" className="h-9 sm:h-8" onClick={onDisconnect} data-testid="google-disconnect">
          <Unplug aria-hidden /> 연결 끊기
        </Button>
        {guideButton}
      </div>
    </>
  );
}
