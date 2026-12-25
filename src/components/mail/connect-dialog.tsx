"use client";

import * as React from "react";
import { ArrowLeft, CheckCircle2, ExternalLink, Eye, EyeOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/input";
import { Select } from "@/components/ui/controls";
import { ErrorNotice } from "@/components/common/status";
import { ApiError, errorMessage } from "@/lib/client/api";
import { cn } from "@/lib/utils";
import {
  MAIL_DEFAULT_FROM_NAME,
  MAIL_GUIDE_CAVEAT,
  MAIL_PROVIDERS,
  MAIL_PROVIDER_ORDER,
  type MailConnectBody,
  type MailProviderId,
  type MailStatusDTO,
} from "@/lib/mail/catalog";
import { useConnectMail } from "./use-mail";

/**
 * 메일 연결 대화상자 (결정 A6) — 1 서비스 고르기 → 2 그 서비스의 준비 단계 → 3 주소·앱 비밀번호 → 연결하고 시험 메일 보내기.
 * 연결 확인과 시험 메일이 모두 성공해야 서버가 저장한다. 비밀번호는 저장 뒤 다시 보여 주지 않는다.
 */

const PROVIDER_SUB: Record<MailProviderId, string> = {
  gmail: "Google 계정 · 앱 비밀번호",
  naver: "네이버 계정 · 애플리케이션 비밀번호",
  daum: "카카오 계정 · 다음 메일",
  custom: "회사 메일 등 SMTP 서버 주소를 알 때",
};

const STEP_LABELS = ["서비스 고르기", "준비하기", "연결하기"] as const;

type Step = 1 | 2 | 3 | "done";

export function MailConnectDialog({ open, onOpenChange, status }: { open: boolean; onOpenChange: (open: boolean) => void; status: MailStatusDTO | undefined }) {
  const [step, setStep] = React.useState<Step>(1);
  const [provider, setProvider] = React.useState<MailProviderId>("gmail");
  const [username, setUsername] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [showPassword, setShowPassword] = React.useState(false);
  const [fromName, setFromName] = React.useState(MAIL_DEFAULT_FROM_NAME);
  const [host, setHost] = React.useState("");
  const [port, setPort] = React.useState("587");
  const [secure, setSecure] = React.useState<"ssl" | "starttls">("starttls");
  const [error, setError] = React.useState<ApiError | Error | null>(null);
  const [connected, setConnected] = React.useState<MailStatusDTO | null>(null);
  const connect = useConnectMail();
  const formId = React.useId();

  // 열 때마다 처음 단계부터 — 다시 연결이면 지금 값을 채워 둔다(비밀번호는 빼고)
  const [lastOpen, setLastOpen] = React.useState(false);
  if (open !== lastOpen) {
    setLastOpen(open);
    if (open) {
      setStep(1);
      setError(null);
      setConnected(null);
      setPassword("");
      setShowPassword(false);
      if (status?.source === "app" && status.provider) {
        setProvider(status.provider);
        setUsername(status.address ?? "");
        setFromName(status.fromName ?? MAIL_DEFAULT_FROM_NAME);
        if (status.provider === "custom") {
          setHost(status.host ?? "");
          setPort(String(status.port ?? 587));
          setSecure(status.secure ? "ssl" : "starttls");
        }
      }
    }
  }

  const info = MAIL_PROVIDERS[provider];
  const blocked = status && !status.canSave ? status.saveBlockedReason : null;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const body: MailConnectBody = { provider, username: username.trim(), password, fromName: fromName.trim() || MAIL_DEFAULT_FROM_NAME };
    if (provider === "custom") {
      body.host = host.trim();
      body.port = Number(port);
      body.secure = secure === "ssl";
    }
    connect.mutate(body, {
      onSuccess: (mail) => {
        setPassword("");
        setConnected(mail);
        setStep("done");
      },
      onError: (err) => setError(err),
    });
  };

  const stepIndex = step === "done" ? 3 : step;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl" data-testid="mail-connect-dialog">
        <DialogHeader>
          <DialogTitle>메일 연결하기</DialogTitle>
          <DialogDescription>대표님 메일 계정으로 내보낸 파일을 보낼 수 있게 연결해요.</DialogDescription>
        </DialogHeader>

        {blocked ? (
          <>
            <p className="text-sm" data-testid="mail-connect-blocked">
              {blocked}
            </p>
            <DialogFooter>
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                닫기
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <ol className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm" aria-label="연결 단계">
              {STEP_LABELS.map((label, i) => {
                const n = i + 1;
                const current = stepIndex === n && step !== "done";
                return (
                  <li key={label} className={cn("flex items-center gap-1.5", current ? "font-medium text-foreground" : "text-muted-foreground")} aria-current={current ? "step" : undefined}>
                    <span className={cn("tabular font-semibold", current ? "text-primary" : "text-subtle-foreground")} aria-hidden>
                      {n}
                    </span>
                    {label}
                  </li>
                );
              })}
            </ol>

            {step === 1 ? (
              <div className="grid gap-3" data-testid="mail-step-provider">
                <p className="text-base">어떤 메일로 보낼까요?</p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {MAIL_PROVIDER_ORDER.map((id) => (
                    <button
                      key={id}
                      type="button"
                      data-provider={id}
                      data-selected={provider === id || undefined}
                      onClick={() => {
                        setProvider(id);
                        setStep(2);
                      }}
                      className="press flex min-h-14 flex-col items-start justify-center gap-0.5 rounded-lg border bg-card px-4 py-3 text-left transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring data-[selected]:border-primary"
                    >
                      <span className="text-base font-medium">{MAIL_PROVIDERS[id].label}</span>
                      <span className="text-xs text-muted-foreground">{PROVIDER_SUB[id]}</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            {step === 2 ? (
              <div className="grid gap-4" data-testid="mail-step-guide">
                <h3 className="text-base font-semibold">{info.label} 준비하기</h3>
                <ol className="grid gap-3">
                  {info.steps.map((s, i) => (
                    <li key={s.text} className="grid grid-cols-[1.5rem_minmax(0,1fr)] gap-2 text-sm">
                      <span className="tabular font-semibold text-subtle-foreground" aria-hidden>
                        {i + 1}
                      </span>
                      <div className="grid gap-1">
                        <p>{s.text}</p>
                        {s.link ? (
                          <a href={s.link.href} target="_blank" rel="noreferrer noopener" className="inline-flex min-h-9 items-center gap-1 justify-self-start text-primary underline-offset-4 hover:underline">
                            {s.link.label}
                            <ExternalLink className="size-3.5" aria-hidden />
                            <span className="sr-only">(새 창)</span>
                          </a>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ol>
                {info.note ? <p className="text-sm text-muted-foreground">{info.note}</p> : null}
                {provider === "gmail" ? (
                  <a
                    href="https://support.google.com/accounts/answer/185833"
                    target="_blank"
                    rel="noreferrer noopener"
                    className="inline-flex min-h-9 items-center gap-1 justify-self-start text-sm text-primary underline-offset-4 hover:underline"
                  >
                    Google 도움말: 앱 비밀번호로 로그인
                    <ExternalLink className="size-3.5" aria-hidden />
                    <span className="sr-only">(새 창)</span>
                  </a>
                ) : null}
                <p className="text-xs text-muted-foreground">{MAIL_GUIDE_CAVEAT}</p>
                <DialogFooter>
                  <Button variant="ghost" onClick={() => setStep(1)}>
                    <ArrowLeft aria-hidden /> 이전
                  </Button>
                  <Button onClick={() => setStep(3)}>준비했어요</Button>
                </DialogFooter>
              </div>
            ) : null}

            {step === 3 ? (
              <form className="grid gap-4" onSubmit={submit} data-testid="mail-step-form" noValidate>
                {provider === "custom" ? (
                  <div className="grid items-start gap-4 sm:grid-cols-[minmax(0,1fr)_6rem]">
                    <Field label="보내는 메일 서버" htmlFor={`${formId}-host`} hint="예: smtp.example.com">
                      <Input id={`${formId}-host`} value={host} onChange={(e) => setHost(e.target.value)} autoComplete="off" spellCheck={false} inputMode="url" required />
                    </Field>
                    <Field label="포트" htmlFor={`${formId}-port`}>
                      <Input
                        id={`${formId}-port`}
                        value={port}
                        onChange={(e) => {
                          const v = e.target.value.replace(/\D/g, "").slice(0, 5);
                          setPort(v);
                          if (v === "465") setSecure("ssl");
                          if (v === "587") setSecure("starttls");
                        }}
                        inputMode="numeric"
                        autoComplete="off"
                        required
                      />
                    </Field>
                    <Field label="보안 방식" htmlFor={`${formId}-secure`} className="sm:col-span-2">
                      <Select
                        id={`${formId}-secure`}
                        value={secure}
                        onValueChange={(v) => setSecure(v as "ssl" | "starttls")}
                        options={[
                          { value: "ssl", label: "SSL/TLS", description: "보통 465 포트" },
                          { value: "starttls", label: "STARTTLS", description: "보통 587 포트" },
                        ]}
                      />
                    </Field>
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    {info.label} · 보내는 서버 {info.host} ({info.port}, SSL)
                  </p>
                )}
                <Field label="메일 주소" htmlFor={`${formId}-user`} hint={info.usernameHint}>
                  <Input id={`${formId}-user`} type="email" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="email" spellCheck={false} required />
                </Field>
                <Field label={info.passwordLabel} htmlFor={`${formId}-pass`} hint={info.passwordHint}>
                  <div className="flex items-center gap-2">
                    <Input
                      id={`${formId}-pass`}
                      type={showPassword ? "text" : "password"}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      autoComplete="new-password"
                      spellCheck={false}
                      autoCapitalize="off"
                      required
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      className="shrink-0"
                      aria-label={showPassword ? "비밀번호 가리기" : "비밀번호 보기"}
                      aria-pressed={showPassword}
                      onClick={() => setShowPassword((v) => !v)}
                    >
                      {showPassword ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
                    </Button>
                  </div>
                </Field>
                <Field label="보내는 이름" htmlFor={`${formId}-name`} hint="받는 사람에게 보이는 이름이에요.">
                  <Input id={`${formId}-name`} value={fromName} onChange={(e) => setFromName(e.target.value)} maxLength={60} autoComplete="off" />
                </Field>
                {error ? (
                  <ErrorNotice
                    title="연결하지 못했어요"
                    error={error instanceof ApiError ? { code: error.code, message: error.message, detail: error.detail } : { code: "MAIL_FAILED", message: errorMessage(error) }}
                  />
                ) : null}
                <p className="text-xs text-muted-foreground">연결을 확인하고 이 주소로 시험 메일을 보내요. 길게는 20초쯤 걸려요.</p>
                <DialogFooter>
                  <Button type="button" variant="ghost" onClick={() => setStep(2)} disabled={connect.isPending}>
                    <ArrowLeft aria-hidden /> 이전
                  </Button>
                  <Button type="submit" loading={connect.isPending} disabled={!username.trim() || !password || (provider === "custom" && (!host.trim() || !port))}>
                    연결하고 시험 메일 보내기
                  </Button>
                </DialogFooter>
              </form>
            ) : null}

            {step === "done" ? (
              <div className="grid gap-4" data-testid="mail-connect-done" role="status">
                <div className="flex items-start gap-2.5">
                  <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-success" aria-hidden />
                  <div className="grid gap-1">
                    <p className="text-base font-semibold">연결됐어요</p>
                    <p className="text-sm text-muted-foreground">
                      {connected?.address ?? username}로 시험 메일 &lsquo;스튜디오1216 메일 연결이 끝났어요&rsquo;를 보냈어요. 받은편지함에 없으면 스팸함도 확인해 주세요.
                    </p>
                  </div>
                </div>
                <DialogFooter>
                  <Button onClick={() => onOpenChange(false)}>닫기</Button>
                </DialogFooter>
              </div>
            ) : null}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
