"use client";

import * as React from "react";
import Link from "next/link";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, CheckCircle2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/controls";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, Input, Textarea } from "@/components/ui/input";
import { ChannelPicker } from "@/components/guest/channel-picker";
import { ConfirmationMail } from "@/components/guest/confirmation-mail";
import { errorFieldOf, invalidateGuestLists, useChannels, useConfirmMailRecord } from "@/components/guest/queries";
import { useMailStatus } from "@/components/mail/use-mail";
import { api, errorMessage } from "@/lib/client/api";
import type { ChannelDTO, GuestDTO, PreRequestDTO } from "@/lib/types";

interface ConfirmResult {
  projectId: string;
  guest: GuestDTO;
  channel: ChannelDTO;
}

/**
 * 확정·추가가 끝난 뒤 — 안내 메일과 인터뷰로 가는 길.
 * 메일을 보낼 수 있고 아직 안 보냈으면 '메일로 보내기'가, 아니면 '인터뷰 열기'가 이 화면의 주요 버튼이다.
 */
function ConfirmedView({ result, title }: { result: ConfirmResult; title: string }) {
  const mail = useMailStatus();
  const record = useConfirmMailRecord(result.projectId);
  const sendFirst = Boolean(mail.data?.configured && result.guest.email && !record.data);
  return (
    <div className="grid gap-5" data-testid="confirmed-view">
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <CheckCircle2 className="size-5 shrink-0 text-success" aria-hidden />
          {title}
        </DialogTitle>
        <DialogDescription>
          {result.channel.name} · {result.guest.name}님 인터뷰를 만들고 신청 내용을 출연자 정보로 옮겼어요.
        </DialogDescription>
      </DialogHeader>
      <ConfirmationMail projectId={result.projectId} guest={result.guest} channel={result.channel} primary={sendFirst} />
      <DialogFooter>
        <Button asChild variant={sendFirst ? "outline" : "default"}>
          <Link href={`/projects/${result.projectId}?tab=prep`} data-testid="open-confirmed-project">
            인터뷰 열기 <ArrowRight />
          </Link>
        </Button>
      </DialogFooter>
    </div>
  );
}

function useDefaultChannel(channels: ChannelDTO[] | undefined, preferred: string | null): [string | null, (id: string) => void] {
  const [picked, setPicked] = React.useState<string | null>(null);
  const fallback = channels?.find((c) => c.id === preferred)?.id ?? channels?.find((c) => c.isDefault)?.id ?? channels?.[0]?.id ?? null;
  return [picked ?? fallback, setPicked];
}

/** 출연 확정 — 채널을 고르면 새 인터뷰를 만들고 신청 내용을 출연자 정보로 옮긴다 */
export function ConfirmRequestDialog({ request, open, onOpenChange }: { request: PreRequestDTO | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl" data-testid="confirm-dialog">
        {request ? <ConfirmRequestBody key={request.id} request={request} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function ConfirmRequestBody({ request }: { request: PreRequestDTO }) {
  const qc = useQueryClient();
  const channels = useChannels();
  const [channelId, setChannelId] = useDefaultChannel(channels.data, request.channelId);
  const [title, setTitle] = React.useState(`${request.name} 인터뷰`);
  const confirm = useMutation({
    mutationFn: () => api<ConfirmResult>(`/api/pre/${request.id}/confirm`, { method: "POST", json: { channelId, title } }),
    onSuccess: () => invalidateGuestLists(qc),
  });

  if (confirm.data) return <ConfirmedView result={confirm.data} title="출연을 확정했어요" />;
  return (
    <form
      className="grid gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (channelId) confirm.mutate();
      }}
    >
      <DialogHeader>
        <DialogTitle>출연 확정</DialogTitle>
        <DialogDescription>채널을 고르면 {request.name}님 인터뷰를 새로 만들고, 신청 내용을 그 인터뷰의 출연자 정보로 옮겨요.</DialogDescription>
      </DialogHeader>
      {channels.data ? (
        <ChannelPicker channels={channels.data} value={channelId} onChange={setChannelId} name="confirm-channel" label="어느 채널 인터뷰인가요?" />
      ) : channels.error ? (
        <p role="alert" className="text-sm text-destructive">
          채널을 불러오지 못했어요. {errorMessage(channels.error)}
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">채널을 불러오는 중이에요.</p>
      )}
      <Field label="인터뷰 이름" htmlFor="confirm-title" hint="나중에 인터뷰 정보에서 바꿀 수 있어요">
        <Input id="confirm-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} required />
      </Field>
      {confirm.error ? (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(confirm.error)}
        </p>
      ) : null}
      <DialogFooter>
        <Button type="submit" loading={confirm.isPending} disabled={!channelId || !title.trim()} data-testid="confirm-submit">
          출연 확정
        </Button>
      </DialogFooter>
    </form>
  );
}

interface PersonFields {
  name: string;
  contact: string;
  email: string;
  topic: string;
  story: string;
  links: string;
}

const EMPTY_PERSON: PersonFields = { name: "", contact: "", email: "", topic: "", story: "", links: "" };

function PersonForm({ prefix, values, onChange, errorField, storyRequired }: { prefix: string; values: PersonFields; onChange: (v: PersonFields) => void; errorField: string | null; storyRequired: boolean }) {
  const set = (k: keyof PersonFields) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => onChange({ ...values, [k]: e.target.value });
  const inv = (k: string) => (errorField === k ? true : undefined);
  return (
    <div className="grid gap-4">
      <Field label="이름" htmlFor={`${prefix}-name`}>
        <Input id={`${prefix}-name`} value={values.name} onChange={set("name")} required maxLength={40} aria-invalid={inv("name")} data-testid={`${prefix}-name`} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="연락처 (AI에 보내지 않음)" htmlFor={`${prefix}-contact`}>
          <Input id={`${prefix}-contact`} type="tel" inputMode="tel" value={values.contact} onChange={set("contact")} placeholder="010-1234-5678" aria-invalid={inv("contact")} />
        </Field>
        <Field label="이메일 (AI에 보내지 않음)" htmlFor={`${prefix}-email`}>
          <Input id={`${prefix}-email`} type="email" value={values.email} onChange={set("email")} placeholder="name@example.com" aria-invalid={inv("email")} data-testid={`${prefix}-email`} />
        </Field>
      </div>
      <Field label="인터뷰 주제" htmlFor={`${prefix}-topic`}>
        <Input id={`${prefix}-topic`} value={values.topic} onChange={set("topic")} required={storyRequired} maxLength={200} placeholder="예: 퇴사 후 동네 빵집을 연 3년" aria-invalid={inv("topic")} data-testid={`${prefix}-topic`} />
      </Field>
      <Field label={storyRequired ? "하고 싶은 이야기 (10자 이상)" : "하고 싶은 이야기"} htmlFor={`${prefix}-story`}>
        <Textarea id={`${prefix}-story`} rows={3} value={values.story} onChange={set("story")} required={storyRequired} minLength={storyRequired ? 10 : undefined} aria-invalid={inv("story")} data-testid={`${prefix}-story`} />
      </Field>
      <Field label="공개 링크 (웹사이트·유튜브·인스타그램, 한 줄에 하나)" htmlFor={`${prefix}-links`}>
        <Textarea id={`${prefix}-links`} rows={2} value={values.links} onChange={set("links")} placeholder="https://instagram.com/아이디" aria-invalid={inv("links")} />
      </Field>
    </div>
  );
}

function ConsentChecks({ prefix, personal, recording, onPersonal, onRecording, staff }: { prefix: string; personal: boolean; recording: boolean; onPersonal: (v: boolean) => void; onRecording: (v: boolean) => void; staff: string }) {
  return (
    <fieldset className="grid gap-2 rounded-xl bg-muted px-4 py-3">
      <legend className="sr-only">동의</legend>
      <p className="text-xs text-muted-foreground">{staff}</p>
      <div className="flex items-start gap-3">
        <Checkbox id={`${prefix}-consent-personal`} className="mt-0.5 size-5" checked={personal} onCheckedChange={(v) => onPersonal(v === true)} data-testid={`${prefix}-consent-personal`} />
        <label htmlFor={`${prefix}-consent-personal`} className="flex-1 cursor-pointer text-sm leading-relaxed">
          개인정보 수집·이용 동의 (이름·연락처·이메일·신청 내용, 인터뷰 제작 안내 목적)
        </label>
      </div>
      <div className="flex items-start gap-3">
        <Checkbox id={`${prefix}-consent-recording`} className="mt-0.5 size-5" checked={recording} onCheckedChange={(v) => onRecording(v === true)} data-testid={`${prefix}-consent-recording`} />
        <label htmlFor={`${prefix}-consent-recording`} className="flex-1 cursor-pointer text-sm leading-relaxed">
          음성·영상 녹화와 콘텐츠 공개 동의 (촬영 당일 다시 확인)
        </label>
      </div>
    </fieldset>
  );
}

/** 출연 신청 등록 — 전화·메일로 받은 신청을 담당자가 대신 적는다. 동의 2개를 받은 경우에만 등록된다 */
export function ManualRequestDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl" data-testid="manual-dialog">
        {open ? <ManualRequestBody onDone={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function ManualRequestBody({ onDone }: { onDone: () => void }) {
  const qc = useQueryClient();
  const [v, setV] = React.useState<PersonFields>(EMPTY_PERSON);
  const [personal, setPersonal] = React.useState(false);
  const [recording, setRecording] = React.useState(false);
  const save = useMutation({
    mutationFn: () => api<{ request: PreRequestDTO }>("/api/pre/manual", { method: "POST", json: { ...v, consentPersonal: personal, consentVoice: recording } }),
    onSuccess: () => {
      toast.success("출연 신청을 등록했어요");
      invalidateGuestLists(qc);
      onDone();
    },
  });
  return (
    <form
      className="grid gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <DialogHeader>
        <DialogTitle>출연 신청 등록</DialogTitle>
        <DialogDescription>전화나 메일로 받은 신청을 대신 적어요. 등록하면 출연 신청 목록에 들어가요.</DialogDescription>
      </DialogHeader>
      <PersonForm prefix="manual" values={v} onChange={setV} errorField={errorFieldOf(save.error)} storyRequired />
      <ConsentChecks prefix="manual" personal={personal} recording={recording} onPersonal={setPersonal} onRecording={setRecording} staff="출연자에게 받은 동의를 체크해요. 두 동의가 있어야 등록할 수 있어요." />
      {save.error ? (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(save.error)}
        </p>
      ) : null}
      <DialogFooter>
        <Button type="submit" loading={save.isPending} disabled={!personal || !recording} data-testid="manual-submit">
          등록
        </Button>
      </DialogFooter>
    </form>
  );
}

/** 확정 출연자 바로 추가 — 신청 없이 인터뷰와 출연자 정보를 한 번에 만든다 */
export function DirectGuestDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl" data-testid="direct-dialog">
        {open ? <DirectGuestBody /> : null}
      </DialogContent>
    </Dialog>
  );
}

function DirectGuestBody() {
  const qc = useQueryClient();
  const channels = useChannels();
  const [channelId, setChannelId] = useDefaultChannel(channels.data, null);
  const [v, setV] = React.useState<PersonFields>(EMPTY_PERSON);
  const [personal, setPersonal] = React.useState(false);
  const [recording, setRecording] = React.useState(false);
  const save = useMutation({
    mutationFn: () => api<ConfirmResult>("/api/pre/direct", { method: "POST", json: { ...v, channelId, consentPersonal: personal, consentRecording: recording } }),
    onSuccess: () => invalidateGuestLists(qc),
  });
  if (save.data) return <ConfirmedView result={save.data} title="확정 출연자를 추가했어요" />;
  return (
    <form
      className="grid gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (channelId) save.mutate();
      }}
    >
      <DialogHeader>
        <DialogTitle>확정 출연자 바로 추가</DialogTitle>
        <DialogDescription>신청 없이 출연이 정해진 분을 바로 추가해요. 인터뷰와 출연자 정보가 함께 만들어져요.</DialogDescription>
      </DialogHeader>
      {channels.data ? <ChannelPicker channels={channels.data} value={channelId} onChange={setChannelId} name="direct-channel" label="어느 채널 인터뷰인가요?" /> : null}
      <PersonForm prefix="direct" values={v} onChange={setV} errorField={errorFieldOf(save.error)} storyRequired={false} />
      <ConsentChecks prefix="direct" personal={personal} recording={recording} onPersonal={setPersonal} onRecording={setRecording} staff="이미 받은 동의만 체크해요. 받지 않았으면 비워 두고, 나중에 출연자 정보에서 기록할 수 있어요." />
      {save.error ? (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(save.error)}
        </p>
      ) : null}
      <DialogFooter>
        <Button type="submit" loading={save.isPending} disabled={!channelId || !v.name.trim()} data-testid="direct-submit">
          추가
        </Button>
      </DialogFooter>
    </form>
  );
}
