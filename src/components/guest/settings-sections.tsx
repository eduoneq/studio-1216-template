"use client";

import * as React from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Plus } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/controls";
import { Field, Input } from "@/components/ui/input";
import { ErrorNotice } from "@/components/common/status";
import { api, errorMessage } from "@/lib/client/api";
import { formatMinutes, MAX_METRIC_MINUTES, type Baselines, type BaselineKind } from "@/lib/guests/metrics";
import type { ChannelDTO } from "@/lib/types";
import { guestKeys, useBaselines, useChannels } from "./queries";

/** 설정 화면의 묶음 한 줄 — 왼쪽 이름·설명, 오른쪽 내용 (settings-page 의 Group 과 같은 모양) */
function Group({ title, description, children }: { title: string; description: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-3 px-4 py-4 md:grid-cols-[200px_minmax(0,1fr)] md:gap-6 md:px-5">
      <div>
        <h3 className="text-base font-semibold">{title}</h3>
        <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

function ChannelRow({ channel, first, last }: { channel: ChannelDTO; first: boolean; last: boolean }) {
  const qc = useQueryClient();
  const [name, setName] = React.useState(channel.name);
  const [email, setEmail] = React.useState(channel.email);
  const patch = useMutation({
    mutationFn: (body: { name?: string; email?: string; makeDefault?: true; move?: "up" | "down" }) => api<{ channels: ChannelDTO[] }>(`/api/channels/${channel.id}`, { method: "PATCH", json: body }),
    onSuccess: (r, body) => {
      qc.setQueryData(guestKeys.channels, r.channels);
      if (body.name !== undefined || body.email !== undefined) toast.success("채널을 저장했어요");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const saveText = () => {
    const body: { name?: string; email?: string } = {};
    if (name.trim() !== channel.name) body.name = name;
    if (email.trim() !== channel.email) body.email = email;
    if (Object.keys(body).length) patch.mutate(body);
  };
  return (
    <li className="grid gap-3 py-4 first:pt-0 last:pb-0" data-testid={`channel-row-${channel.slug}`}>
      <div className="flex flex-wrap items-center gap-2">
        <code className="rounded-sm border bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground" title="주소용 이름(바꾸지 않아요)">
          ?ch={channel.slug}
        </code>
        {channel.isDefault ? (
          <Badge variant="outline">기본</Badge>
        ) : (
          <Button size="xs" variant="ghost" onClick={() => patch.mutate({ makeDefault: true })} data-testid={`channel-default-${channel.slug}`}>
            기본으로
          </Button>
        )}
        <span className="ml-auto flex items-center gap-1">
          <Button size="icon" variant="ghost" aria-label={`${channel.name} 위로`} disabled={first || patch.isPending} onClick={() => patch.mutate({ move: "up" })} data-testid={`channel-up-${channel.slug}`}>
            <ArrowUp />
          </Button>
          <Button size="icon" variant="ghost" aria-label={`${channel.name} 아래로`} disabled={last || patch.isPending} onClick={() => patch.mutate({ move: "down" })}>
            <ArrowDown />
          </Button>
        </span>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 sm:items-start">
        <Field label="이름" htmlFor={`ch-name-${channel.id}`}>
          <Input id={`ch-name-${channel.id}`} value={name} maxLength={40} onChange={(e) => setName(e.target.value)} onBlur={saveText} onKeyDown={(e) => e.key === "Enter" && saveText()} data-testid={`channel-name-${channel.slug}`} />
        </Field>
        <Field label="문의 메일" htmlFor={`ch-mail-${channel.id}`} hint={channel.email ? undefined : "비어 있어요 · 확정되면 적어 주세요"}>
          <Input id={`ch-mail-${channel.id}`} type="email" value={email} maxLength={120} placeholder="channel@example.com" onChange={(e) => setEmail(e.target.value)} onBlur={saveText} onKeyDown={(e) => e.key === "Enter" && saveText()} data-testid={`channel-email-${channel.slug}`} />
        </Field>
      </div>
    </li>
  );
}

function AddChannel() {
  const qc = useQueryClient();
  const [open, setOpen] = React.useState(false);
  const [name, setName] = React.useState("");
  const [slug, setSlug] = React.useState("");
  const [email, setEmail] = React.useState("");
  const add = useMutation({
    mutationFn: () => api<{ channel: ChannelDTO }>("/api/channels", { method: "POST", json: { name, slug, email } }),
    onSuccess: () => {
      toast.success("채널을 추가했어요");
      void qc.invalidateQueries({ queryKey: guestKeys.channels });
      setName("");
      setSlug("");
      setEmail("");
      setOpen(false);
    },
  });
  if (!open)
    return (
      <Button variant="outline" size="sm" className="justify-self-start" onClick={() => setOpen(true)} data-testid="channel-add-open">
        <Plus /> 채널 추가
      </Button>
    );
  return (
    <form
      className="enter grid gap-3 rounded-xl border px-4 py-4"
      onSubmit={(e) => {
        e.preventDefault();
        add.mutate();
      }}
      data-testid="channel-add-form"
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="이름" htmlFor="ch-new-name">
          <Input id="ch-new-name" value={name} maxLength={40} required onChange={(e) => setName(e.target.value)} placeholder="예: 동네책방" />
        </Field>
        <Field label="주소용 이름" htmlFor="ch-new-slug" hint="영문 소문자·숫자·하이픈, 만든 뒤에는 바꾸지 않아요">
          <Input id="ch-new-slug" value={slug} maxLength={32} required onChange={(e) => setSlug(e.target.value.toLowerCase())} placeholder="town-books" autoCapitalize="none" spellCheck={false} />
        </Field>
        <Field label="문의 메일" htmlFor="ch-new-mail">
          <Input id="ch-new-mail" type="email" value={email} maxLength={120} onChange={(e) => setEmail(e.target.value)} />
        </Field>
      </div>
      {add.error ? (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(add.error)}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>
          취소
        </Button>
        <Button type="submit" variant="outline" size="sm" loading={add.isPending} disabled={!name.trim() || !slug.trim()}>
          추가
        </Button>
      </div>
    </form>
  );
}

function BaselineInput({ kind, label, value, fallback }: { kind: BaselineKind; label: string; value: number; fallback: number }) {
  const qc = useQueryClient();
  const [text, setText] = React.useState(String(value));
  const [error, setError] = React.useState<string | null>(null);
  const save = useMutation({
    mutationFn: (minutes: number) => api<{ baselines: Baselines; defaults: Baselines }>("/api/pre/baselines", { method: "PUT", json: { [kind]: minutes } }),
    onSuccess: (r) => {
      qc.setQueryData(guestKeys.baselines, r);
      void qc.invalidateQueries({ queryKey: guestKeys.summary });
      toast.success("기준을 저장했어요");
    },
    onError: (e) => setError(errorMessage(e)),
  });
  const commit = () => {
    const n = Number(text);
    if (!text || !Number.isInteger(n) || n < 1 || n > MAX_METRIC_MINUTES) {
      setError(`1분부터 ${formatMinutes(MAX_METRIC_MINUTES)}분 사이로 적어 주세요.`);
      return;
    }
    setError(null);
    if (n !== value) save.mutate(n);
  };
  const id = `baseline-${kind}`;
  return (
    <Field label={label} htmlFor={id} error={error} hint={`기본 ${formatMinutes(fallback)}분`}>
      <div className="flex items-center gap-2">
        <Input
          id={id}
          inputMode="numeric"
          className="tabular w-32"
          value={text}
          onChange={(e) => setText(e.target.value.replace(/[^\d]/g, "").slice(0, 6))}
          onBlur={commit}
          onKeyDown={(e) => e.key === "Enter" && commit()}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : `${id}-hint`}
          data-testid={id}
        />
        <span className="text-sm text-muted-foreground">분</span>
      </div>
    </Field>
  );
}

/** 설정 — 채널 묶음과 성과 기록 기준 묶음 */
export function GuestSettingsSections() {
  const channels = useChannels();
  const baselines = useBaselines();
  return (
    <section aria-labelledby="guest-settings-title" className="grid gap-3 border-t pt-8" data-testid="guest-settings">
      <h2 id="guest-settings-title" className="text-lg font-semibold">
        채널 · 성과 기록
      </h2>
      <div className="divide-y rounded-xl border bg-card">
        <Group title="채널" description="인터뷰 시리즈 이름이에요. 고른 채널 이름이 출연자 화면 머리, 안내 메일, 원고 제목에 들어가요.">
          {channels.error ? (
            <ErrorNotice title="채널을 불러오지 못했어요" error={{ code: "CHANNELS_LOAD_FAILED", message: errorMessage(channels.error) }} />
          ) : !channels.data ? (
            <Skeleton className="h-40 rounded-xl" />
          ) : (
            <div className="grid gap-4">
              <ul className="grid divide-y" data-testid="channel-list">
                {channels.data.map((c, i) => (
                  <ChannelRow key={c.id} channel={c} first={i === 0} last={i === channels.data.length - 1} />
                ))}
              </ul>
              <AddChannel />
            </div>
          )}
        </Group>
        <Group title="성과 기록 기준" description="도입 전 인터뷰 1건에 걸리던 시간이에요. 홈의 성과 기록이 이 값과 비교해 몇 % 줄었는지 보여 줘요.">
          {baselines.data ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <BaselineInput kind="research" label="자료조사 (분)" value={baselines.data.baselines.research} fallback={baselines.data.defaults.research} />
              <BaselineInput kind="pre_interview" label="사전 인터뷰 정리 (분)" value={baselines.data.baselines.pre_interview} fallback={baselines.data.defaults.pre_interview} />
            </div>
          ) : baselines.error ? (
            <ErrorNotice title="기준을 불러오지 못했어요" error={{ code: "BASELINES_LOAD_FAILED", message: errorMessage(baselines.error) }} />
          ) : (
            <Skeleton className="h-16 rounded-xl" />
          )}
        </Group>
      </div>
    </section>
  );
}
