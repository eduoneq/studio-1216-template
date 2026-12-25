"use client";

import * as React from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, ChevronRight, Mail, UserPlus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox, Select, Skeleton } from "@/components/ui/controls";
import { Field, Input, Textarea } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { api, errorMessage } from "@/lib/client/api";
import { linksToText } from "@/lib/guests/links";
import { GUEST_STAGES, METRIC_KINDS, guestStageLabel } from "@/lib/guests/stages";
import { cn } from "@/lib/utils";
import type { GuestDTO, GuestStage, MetricKind } from "@/lib/types";
import { errorFieldOf, guestKeys, invalidateGuestLists, useChannels, useGuest } from "./queries";
import { useAutosave } from "./use-autosave";
import { SaveStatus } from "./save-status";
import { WorkMinutesField } from "./work-minutes-field";
import { ConfirmationMail } from "./confirmation-mail";

/** '2026. 12. 9. 오후 5:34:30' */
export function formatConsentTime(ms: number): string {
  return new Date(ms).toLocaleString("ko-KR");
}

type TextKey = "name" | "contact" | "email" | "topic" | "story" | "links";
type GuestPatch = Partial<Record<TextKey, string>> & { channelId?: string | null; consentPersonal?: boolean; consentRecording?: boolean; stage?: GuestStage };

function toDraft(g: GuestDTO): Record<TextKey, string> {
  return { name: g.name, contact: g.contact, email: g.email, topic: g.topic, story: g.story, links: linksToText(g.links) };
}

const FIELDS: Array<{ key: TextKey; label: string; hint?: string; multiline?: number; type?: string; placeholder?: string; inputMode?: React.HTMLAttributes<HTMLInputElement>["inputMode"] }> = [
  { key: "name", label: "이름" },
  { key: "contact", label: "연락처 (AI에 보내지 않음)", type: "tel", inputMode: "tel", placeholder: "010-1234-5678" },
  { key: "email", label: "이메일 (원고 받을 주소, AI에 보내지 않음)", type: "email", placeholder: "name@example.com" },
  { key: "topic", label: "인터뷰 주제", placeholder: "예: 퇴사 후 동네 빵집을 연 3년" },
  { key: "story", label: "하고 싶은 이야기 (10자 이상)", multiline: 4 },
  { key: "links", label: "공개 링크 (웹사이트·유튜브·인스타그램, 한 줄에 하나)", multiline: 3, placeholder: "https://instagram.com/아이디" },
];

/**
 * ① 출연자 정보 — 출연 신청 때 받은 내용. 고치면 자동으로 저장된다.
 * 연락처·이메일은 AI 에 보내지 않는다(guestForAi). 동의 기록 시각을 보이고, 동의가 없으면 '동의 전'.
 */
export function GuestSection({ guest, embedded = false }: { guest: GuestDTO; embedded?: boolean }) {
  const qc = useQueryClient();
  const channels = useChannels();
  const [draft, setDraft] = React.useState(() => toDraft(guest));
  const [fieldError, setFieldError] = React.useState<{ field: string; message: string } | null>(null);
  const [mailOpen, setMailOpen] = React.useState(false);
  const projectId = guest.projectId;

  const send = React.useCallback(
    async (patch: GuestPatch) => {
      try {
        const r = await api<{ guest: GuestDTO }>(`/api/projects/${projectId}/guest`, { method: "PATCH", json: patch });
        qc.setQueryData(guestKeys.guest(projectId), r.guest);
        setFieldError(null);
        // 서버가 맞춘 링크(https 붙임·중복 제거)를 칸에 반영
        if (patch.links !== undefined) setDraft((d) => (d.links === patch.links ? { ...d, links: linksToText(r.guest.links) } : d));
        if (patch.stage !== undefined || patch.name !== undefined || patch.channelId !== undefined) invalidateGuestLists(qc);
        if (patch.name !== undefined) void qc.invalidateQueries({ queryKey: ["project", projectId], exact: true });
      } catch (err) {
        const field = errorFieldOf(err);
        setFieldError(field ? { field, message: errorMessage(err) } : null);
        throw err;
      }
    },
    [projectId, qc],
  );
  const autosave = useAutosave<GuestPatch>(send);

  const consentOk = guest.consentPersonalAt !== null && guest.consentRecordingAt !== null;
  const consentTimes = [guest.consentPersonalAt, guest.consentRecordingAt].filter((v): v is number => v !== null);
  const latestConsent = consentTimes.length ? Math.max(...consentTimes) : null;

  return (
    <section className="grid gap-5" aria-labelledby={embedded ? undefined : "guest-title"} aria-label={embedded ? "출연자 정보" : undefined} data-testid="guest-section">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="grid gap-0.5">
          {embedded ? null : (
            <h3 id="guest-title" className="text-base font-semibold">
              출연자 정보
            </h3>
          )}
          <p className="text-sm text-muted-foreground">출연 신청 때 받은 내용이에요. 고칠 수 있어요.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <SaveStatus state={autosave.state} onRetry={() => void autosave.flush()} testId="guest-save-state" />
          <Button
            type="button"
            variant="outline"
            size="sm"
            // 고치던 이메일이 있으면 먼저 저장하고 연다(받는 사람이 최신 값이 되게)
            onClick={() => void autosave.flush().finally(() => setMailOpen(true))}
            data-testid="guest-open-mail"
          >
            <Mail /> 안내 메일
          </Button>
        </div>
      </div>
      <Dialog open={mailOpen} onOpenChange={setMailOpen}>
        <DialogContent className="max-w-xl" data-testid="guest-mail-dialog">
          <DialogHeader>
            <DialogTitle>안내 메일 보내기</DialogTitle>
            <DialogDescription>
              {guest.name}님께 출연 확정 안내 메일을 보내요. 받는 사람은 출연자 정보의 이메일이에요.
            </DialogDescription>
          </DialogHeader>
          {mailOpen ? <ConfirmationMail projectId={projectId} guest={guest} channel={channels.data?.find((c) => c.id === guest.channelId) ?? null} primary /> : null}
        </DialogContent>
      </Dialog>

      {/* 준비 탭(embedded)에서는 짧은 칸을 두 열로 — 여러 줄 칸은 한 줄 전체 */}
      <div className={cn("grid gap-4", embedded && "sm:grid-cols-2")}>
        {FIELDS.map((f) => {
          const id = `guest-${f.key}`;
          const error = fieldError?.field === f.key ? fieldError.message : null;
          const common = {
            id,
            value: draft[f.key],
            "aria-invalid": error ? true : undefined,
            "data-testid": id,
            onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
              const value = e.target.value;
              setDraft((d) => ({ ...d, [f.key]: value }));
              autosave.queue({ [f.key]: value });
            },
            onBlur: () => void autosave.flush(),
          };
          return (
            <Field key={f.key} label={f.label} htmlFor={id} error={error} hint={f.hint} className={cn("content-start", embedded && f.multiline && "sm:col-span-2")}>
              {f.multiline ? <Textarea rows={f.multiline} placeholder={f.placeholder} {...common} /> : <Input type={f.type} inputMode={f.inputMode} placeholder={f.placeholder} {...common} />}
            </Field>
          );
        })}

        <Field label="채널" htmlFor="guest-channel" hint="사전 인터뷰 링크를 보낸 뒤에는 채널을 바꾸지 않아요" className="content-start">
          <Select
            id="guest-channel"
            value={guest.channelId ?? undefined}
            placeholder="채널을 골라요"
            onValueChange={(v) => autosave.queue({ channelId: v }, { now: true })}
            options={(channels.data ?? []).map((c) => ({ value: c.id, label: c.name }))}
          />
        </Field>
      </div>

      <fieldset className={cn("grid gap-2.5 rounded-xl border px-4 py-3", consentOk ? "bg-card" : "border-warning/40 bg-warning-soft")} data-testid="guest-consent">
        <legend className="sr-only">동의</legend>
        <div className="flex items-start gap-3">
          <Checkbox
            id="guest-consent-personal"
            className="mt-0.5 size-5"
            checked={guest.consentPersonalAt !== null}
            onCheckedChange={(v) => autosave.queue({ consentPersonal: v === true }, { now: true })}
            data-testid="guest-consent-personal"
          />
          <label htmlFor="guest-consent-personal" className="flex-1 cursor-pointer text-sm leading-relaxed">
            개인정보 수집·이용 동의 (이름·연락처·이메일·신청 내용, 인터뷰 제작 안내 목적)
          </label>
        </div>
        <div className="flex items-start gap-3">
          <Checkbox
            id="guest-consent-recording"
            className="mt-0.5 size-5"
            checked={guest.consentRecordingAt !== null}
            onCheckedChange={(v) => autosave.queue({ consentRecording: v === true }, { now: true })}
            data-testid="guest-consent-recording"
          />
          <label htmlFor="guest-consent-recording" className="flex-1 cursor-pointer text-sm leading-relaxed">
            음성·영상 녹화와 콘텐츠 공개 동의 (촬영 당일 다시 확인)
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-current/10 pt-2.5">
          {consentOk ? (
            <Badge variant="success" data-testid="guest-consent-state">
              <CheckCircle2 /> 동의 완료
            </Badge>
          ) : (
            <Badge variant="warning" data-testid="guest-consent-state">
              <AlertTriangle /> 동의 전
            </Badge>
          )}
          {latestConsent !== null ? (
            <span className="tabular text-xs text-muted-foreground" data-testid="guest-consent-time">
              동의 기록: {formatConsentTime(latestConsent)}
              {guest.consentBy === "applicant" ? " · 출연 신청서" : guest.consentBy === "staff" ? " · 담당자 기록" : ""}
            </span>
          ) : null}
        </div>
        {!consentOk ? <p className="text-xs text-warning">녹화와 공개 전에 출연자의 두 동의가 모두 있어야 해요. 받은 동의만 체크해요.</p> : null}
      </fieldset>

      <StagePicker value={guest.stage} onChange={(stage) => autosave.queue({ stage }, { now: true })} />
    </section>
  );
}

/** 진행 단계 — 작은 세그먼트(라디오). 자동 전환은 다른 단계 기능과 합칠 때 잇는다 */
function StagePicker({ value, onChange }: { value: GuestStage; onChange: (s: GuestStage) => void }) {
  const refs = React.useRef<Array<HTMLButtonElement | null>>([]);
  const idx = GUEST_STAGES.findIndex((s) => s.id === value);
  const move = (to: number) => {
    const next = GUEST_STAGES[(to + GUEST_STAGES.length) % GUEST_STAGES.length]!;
    onChange(next.id);
    refs.current[GUEST_STAGES.indexOf(next)]?.focus();
  };
  return (
    <div className="grid gap-1.5">
      <span id="guest-stage-label" className="text-sm font-medium">
        진행 단계
      </span>
      <div role="radiogroup" aria-labelledby="guest-stage-label" className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-1" data-testid="guest-stage">
        {GUEST_STAGES.map((s, i) => {
          const checked = s.id === value;
          return (
            <button
              key={s.id}
              ref={(el) => {
                refs.current[i] = el;
              }}
              type="button"
              role="radio"
              aria-checked={checked}
              tabIndex={checked ? 0 : -1}
              onClick={() => onChange(s.id)}
              onKeyDown={(e) => {
                if (e.key === "ArrowRight" || e.key === "ArrowDown") {
                  e.preventDefault();
                  move(idx + 1);
                } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
                  e.preventDefault();
                  move(idx - 1);
                }
              }}
              className={cn(
                "min-h-9 rounded-md px-2 text-sm font-medium text-muted-foreground transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                checked ? "bg-card text-foreground shadow-[var(--shadow-card)]" : "hover:text-foreground",
              )}
              data-testid={`guest-stage-${s.id}`}
            >
              {s.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/**
 * 성과 기록 묶음 — 고른 종류만 (기본: 전부). 자료조사(research)는 준비 탭 질문지 승인 아래로 옮겼다.
 * 남은 칸도 조율 때 각 단계 아래로 옮긴다.
 */
export function WorkRecordGroup({ projectId, kinds = METRIC_KINDS.map((k) => k.id), note }: { projectId: string; kinds?: readonly MetricKind[]; note?: string }) {
  const shown = METRIC_KINDS.filter((k) => kinds.includes(k.id));
  if (!shown.length) return null;
  return (
    <section className="grid gap-3" aria-labelledby="work-record-title" data-testid="work-record">
      <div className="grid gap-0.5">
        <h3 id="work-record-title" className="text-base font-semibold">
          성과 기록
        </h3>
        <p className="text-sm text-muted-foreground">이번 인터뷰에 걸린 시간을 분으로 적어요. 홈의 성과 기록에 평균으로 모여요.{note ? ` ${note}` : ""}</p>
      </div>
      <div className="grid gap-3">
        {shown.map((k) => (
          <WorkMinutesField key={k.id} projectId={projectId} kind={k.id} />
        ))}
      </div>
    </section>
  );
}

/** 출연자 정보 붙이기 — 출연 신청 없이 만든 인터뷰 */
export function useAddGuest(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api<{ guest: GuestDTO }>(`/api/projects/${projectId}/guest`, { method: "POST", json: {} }),
    onSuccess: (r) => {
      qc.setQueryData(guestKeys.guest(projectId), r.guest);
      invalidateGuestLists(qc);
    },
  });
}

/** 출연자 정보가 없을 때 — 설명과 '출연자 정보 추가' */
export function GuestEmpty({ projectId, className }: { projectId: string; className?: string }) {
  const add = useAddGuest(projectId);
  return (
    <section className={cn("grid gap-3 rounded-xl border bg-card px-4 py-4", className)} aria-labelledby="guest-empty-title" data-testid="guest-empty">
      <div className="grid gap-0.5">
        <h3 id="guest-empty-title" className="text-base font-semibold">
          출연자 정보
        </h3>
        <p className="text-sm text-muted-foreground [word-break:keep-all]">이 인터뷰는 출연 신청 없이 만들었어요. 출연자 정보를 붙이면 연락처·동의·진행 단계를 함께 기록해요.</p>
      </div>
      {add.error ? (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(add.error)}
        </p>
      ) : null}
      <Button variant="outline" size="sm" className="justify-self-start" loading={add.isPending} onClick={() => add.mutate()} data-testid="guest-add">
        <UserPlus /> 출연자 정보 추가
      </Button>
    </section>
  );
}

/** 요약 한 줄에 쓰는 말 — '김하늘 · 하고잡 · 사전 인터뷰' */
export function guestSummaryText(guest: GuestDTO, channelName: string | null): string {
  return [guest.name.trim() || "이름 없음", channelName, guestStageLabel(guest.stage)].filter(Boolean).join(" · ");
}

export function guestConsentOk(guest: GuestDTO): boolean {
  return guest.consentPersonalAt !== null && guest.consentRecordingAt !== null;
}

/**
 * 인터뷰 정보 시트의 출연자 정보 — 요약 한 줄과 '준비 탭에서 보기'만 둔다(고치는 칸은 준비 탭 한 곳).
 * 아래 성과 기록에는 자료조사를 뺀 칸만 남는다.
 */
export function GuestSheetSummary({ projectId, onOpenPrep }: { projectId: string; onOpenPrep: () => void }) {
  const query = useGuest(projectId);
  const channels = useChannels();
  const guest = query.data ?? null;
  const channelName = guest?.channelId ? (channels.data?.find((c) => c.id === guest.channelId)?.name ?? null) : null;
  return (
    <div className="grid gap-8 border-b pb-8" data-testid="guest-panel">
      <section className="grid gap-1.5" aria-labelledby="guest-summary-title" data-testid="guest-summary">
        <h3 id="guest-summary-title" className="text-base font-semibold">
          출연자 정보
        </h3>
        {query.isLoading ? (
          <Skeleton className="h-5 w-48" />
        ) : query.error ? (
          <p className="text-sm text-destructive">출연자 정보를 불러오지 못했어요. {errorMessage(query.error)}</p>
        ) : (
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm">
            {guest ? (
              <>
                <span className="min-w-0 truncate" data-testid="guest-summary-text">
                  {guestSummaryText(guest, channelName)}
                </span>
                {guestConsentOk(guest) ? (
                  <Badge variant="success">
                    <CheckCircle2 /> 동의 완료
                  </Badge>
                ) : (
                  <Badge variant="warning">
                    <AlertTriangle /> 동의 전
                  </Badge>
                )}
              </>
            ) : (
              <span className="text-muted-foreground" data-testid="guest-summary-text">
                아직 출연자 정보가 없어요
              </span>
            )}
            <Button variant="link" size="sm" className="min-h-11 text-sm sm:min-h-9" onClick={onOpenPrep} data-testid="guest-open-prep">
              준비 탭에서 보기 <ChevronRight />
            </Button>
          </div>
        )}
      </section>
      <WorkRecordGroup projectId={projectId} kinds={METRIC_KINDS.filter((k) => k.id !== "research" && k.id !== "pre_interview").map((k) => k.id)} note="자료조사 시간은 준비 탭의 질문지 아래, 사전 인터뷰 정리 시간은 녹음 탭 사전 인터뷰 노트 아래에 적어요." />
    </div>
  );
}
