"use client";

import * as React from "react";
import Link from "next/link";
import { CheckCircle2, ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox, Select } from "@/components/ui/controls";
import { Field, Input, Textarea } from "@/components/ui/input";
import { api, ApiError } from "@/lib/client/api";
import { cn } from "@/lib/utils";
import { LEGAL_PATHS } from "@/lib/public-paths";

/** 접힘 여닫기 — 글자 버튼 + 꺾쇠. 펼친 내용은 aria-controls 로 잇는다 */
function DisclosureButton({ open, onToggle, controls, children, testId }: { open: boolean; onToggle: () => void; controls: string; children: React.ReactNode; testId?: string }) {
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={controls}
      onClick={onToggle}
      className="-mx-1 inline-flex min-h-9 items-center gap-1 rounded-md px-1 text-sm font-medium text-muted-foreground hover:text-foreground"
      data-testid={testId}
    >
      {children}
      <ChevronDown className={cn("size-4 transition-transform", open && "rotate-180")} aria-hidden />
    </button>
  );
}

interface PublicChannel {
  slug: string;
  name: string;
  isDefault: boolean;
}

const NO_CHANNEL = "none";

/** 서버 검증 오류의 칸 이름(issues[0].path[0]) */
function fieldOf(err: unknown): string | null {
  if (!(err instanceof ApiError)) return null;
  const f = (err.issues as Array<{ path?: unknown[] }> | undefined)?.[0]?.path?.[0];
  return typeof f === "string" ? f : null;
}

/**
 * 공개 출연 신청 — 보이는 칸은 이름·연락처·이메일·주제·이야기와 동의 2개.
 * 공개 링크·채널·소속·역할·일정(선택)은 '더 적기' 안에 접는다. 주소의 ?ch=hagojob 이 있으면 그 채널을 미리 고른다.
 * 동의 문구는 출연 안내 페이지 신청서와 같은 뜻이다.
 */
export function PreInterviewForm() {
  const [name, setName] = React.useState("");
  const [contact, setContact] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [organization, setOrganization] = React.useState("");
  const [role, setRole] = React.useState("");
  const [topic, setTopic] = React.useState("");
  const [story, setStory] = React.useState("");
  const [links, setLinks] = React.useState("");
  const [scheduleNote, setScheduleNote] = React.useState("");
  const [channel, setChannel] = React.useState<string>(NO_CHANNEL);
  const [channels, setChannels] = React.useState<PublicChannel[]>([]);
  const [consentPersonal, setConsentPersonal] = React.useState(false);
  const [consentVoice, setConsentVoice] = React.useState(false);
  const [companyUrl, setCompanyUrl] = React.useState("");
  const [moreOpen, setMoreOpen] = React.useState(false);
  const [termsOpen, setTermsOpen] = React.useState(false);
  const [error, setError] = React.useState<{ message: string; field: string | null } | null>(null);
  const [pending, setPending] = React.useState(false);
  const [done, setDone] = React.useState(false);
  const doneRef = React.useRef<HTMLHeadingElement>(null);
  const formRef = React.useRef<HTMLFormElement>(null);

  React.useEffect(() => {
    if (done) doneRef.current?.focus();
  }, [done]);

  // 채널 이름(공개 목록)과 주소의 ?ch= — 채널은 선택이라 불러오지 못해도 신청은 된다
  React.useEffect(() => {
    let alive = true;
    const wanted = new URLSearchParams(window.location.search).get("ch")?.trim().toLowerCase() ?? "";
    void api<{ channels: PublicChannel[] }>("/api/public/channels")
      .then((r) => {
        if (!alive) return;
        setChannels(r.channels);
        if (wanted && r.channels.some((c) => c.slug === wanted)) setChannel(wanted);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  // 오류 칸으로 초점을 옮긴다(접힌 칸이면 펼친다)
  React.useEffect(() => {
    if (!error?.field) return;
    const id = { name: "pre-name", contact: "pre-contact", email: "pre-email", topic: "pre-topic", story: "pre-story", links: "pre-links", consentPersonal: "pre-consent-personal", consentVoice: "pre-consent-voice" }[error.field];
    if (id) requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>(`#${id}`)?.focus());
  }, [error]);

  const picked = channels.find((c) => c.slug === channel) ?? null;
  const inv = (f: string) => (error?.field === f ? true : undefined);
  const errFor = (f: string) => (error?.field === f ? error.message : null);

  if (done) {
    return (
      <div className="enter grid gap-3 border-t pt-8" data-testid="pre-interview-done">
        <h2 ref={doneRef} tabIndex={-1} className="flex items-center gap-2 text-xl font-semibold outline-none">
          <CheckCircle2 className="size-6 shrink-0 text-success" aria-hidden />
          신청을 받았어요
        </h2>
        <p className="text-md text-muted-foreground">
          스튜디오1216이 내용을 확인하고 남겨 주신 연락처나 이메일로 안내해 드릴게요. 출연이 확정되면 촬영 전에 사전 인터뷰 링크를 보내 드려요. 녹화는 촬영 당일 다시 동의를 받은 뒤에 시작해요.
        </p>
      </div>
    );
  }

  return (
    <form
      ref={formRef}
      className="grid gap-6"
      data-testid="pre-interview-form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        setPending(true);
        setError(null);
        void api<{ ok: true }>("/api/pre", {
          method: "POST",
          json: {
            name,
            contact,
            email,
            organization,
            role,
            topic,
            story,
            scheduleNote,
            links,
            channel: channel === NO_CHANNEL ? "" : channel,
            consentPersonal,
            consentVoice,
            companyUrl,
          },
        })
          .then(() => setDone(true))
          .catch((err: Error) => {
            const field = fieldOf(err);
            if (field === "links") setMoreOpen(true);
            setError({ message: err.message, field });
          })
          .finally(() => setPending(false));
      }}
    >
      {picked ? (
        <p className="text-sm text-muted-foreground" data-testid="pre-channel-line">
          <span className="font-medium text-foreground">{picked.name}</span> 출연 신청이에요.
        </p>
      ) : null}
      <Field label="이름" htmlFor="pre-name" error={errFor("name")}>
        <Input id="pre-name" name="name" autoComplete="name" required className="h-11 text-md" value={name} onChange={(e) => setName(e.target.value)} placeholder="홍길동" aria-invalid={inv("name")} data-testid="pre-name" />
      </Field>
      <Field label="연락처" htmlFor="pre-contact" hint="전화번호예요. 안내 연락에만 써요" error={errFor("contact")}>
        <Input
          id="pre-contact"
          name="contact"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          className="h-11 text-md"
          value={contact}
          onChange={(e) => setContact(e.target.value)}
          placeholder="010-1234-5678"
          aria-invalid={inv("contact")}
          data-testid="pre-contact"
        />
      </Field>
      <Field label="이메일" htmlFor="pre-email" hint="사전 인터뷰 링크와 원고를 받을 주소예요" error={errFor("email")}>
        <Input id="pre-email" name="email" type="email" autoComplete="email" className="h-11 text-md" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" aria-invalid={inv("email")} data-testid="pre-email" />
      </Field>
      <Field label="인터뷰 주제" htmlFor="pre-topic" error={errFor("topic")}>
        <Input id="pre-topic" name="topic" required className="h-11 text-md" value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="예: 퇴사 후 동네 빵집을 연 3년" aria-invalid={inv("topic")} data-testid="pre-topic" />
      </Field>
      <Field label="하고 싶은 이야기" htmlFor="pre-story" hint="다루면 좋은 장면, 꼭 넣고 싶은 말, 피하고 싶은 주제를 10자 이상 적어요" error={errFor("story")}>
        <Textarea id="pre-story" name="story" required minLength={10} rows={5} className="text-md" value={story} onChange={(e) => setStory(e.target.value)} aria-invalid={inv("story")} data-testid="pre-story" />
      </Field>

      <div className="grid gap-4">
        <DisclosureButton open={moreOpen} onToggle={() => setMoreOpen((v) => !v)} controls="pre-more" testId="pre-more-toggle">
          더 적기 · 공개 링크, 채널, 소속, 가능한 일정 (선택)
        </DisclosureButton>
        {moreOpen ? (
          <div id="pre-more" className="enter grid gap-6">
            <Field label="공개 링크" htmlFor="pre-links" hint="인스타그램, 웹사이트, 유튜브 주소를 한 줄에 하나씩 적어요" error={errFor("links")}>
              <Textarea id="pre-links" name="links" rows={3} className="text-md" value={links} onChange={(e) => setLinks(e.target.value)} placeholder="https://instagram.com/아이디" aria-invalid={inv("links")} data-testid="pre-links" />
            </Field>
            {channels.length ? (
              <Field label="출연하고 싶은 채널" htmlFor="pre-channel">
                <Select
                  id="pre-channel"
                  value={channel}
                  onValueChange={setChannel}
                  className="h-11 text-md"
                  options={[{ value: NO_CHANNEL, label: "잘 모르겠어요" }, ...channels.map((c) => ({ value: c.slug, label: c.name }))]}
                />
              </Field>
            ) : null}
            <div className="grid gap-6 sm:grid-cols-2 sm:gap-4">
              <Field label="소속" htmlFor="pre-org">
                <Input id="pre-org" name="organization" autoComplete="organization" className="h-11 text-md" value={organization} onChange={(e) => setOrganization(e.target.value)} data-testid="pre-org" />
              </Field>
              <Field label="역할" htmlFor="pre-role">
                <Input id="pre-role" name="role" autoComplete="organization-title" className="h-11 text-md" value={role} onChange={(e) => setRole(e.target.value)} placeholder="대표, 작가" data-testid="pre-role" />
              </Field>
            </div>
            <Field label="가능한 일정" htmlFor="pre-when">
              <Input id="pre-when" name="scheduleNote" className="h-11 text-md" value={scheduleNote} onChange={(e) => setScheduleNote(e.target.value)} placeholder="예: 다음 주 평일 오후" data-testid="pre-when" />
            </Field>
          </div>
        ) : null}
      </div>

      <fieldset className="grid gap-3 rounded-xl bg-muted px-4 py-3">
        <legend className="sr-only">동의</legend>
        <div className="flex items-start gap-3">
          <Checkbox
            id="pre-consent-personal"
            className="mt-1 size-5"
            checked={consentPersonal}
            onCheckedChange={(v) => setConsentPersonal(v === true)}
            aria-describedby="pre-terms"
            aria-invalid={inv("consentPersonal")}
            data-testid="pre-consent-personal"
          />
          <label htmlFor="pre-consent-personal" className="min-h-7 flex-1 cursor-pointer text-base leading-relaxed">
            개인정보 수집·이용에 동의해요 (이름·연락처·이메일·신청 내용, 인터뷰 제작 안내 목적)
          </label>
        </div>
        <div className="flex items-start gap-3">
          <Checkbox
            id="pre-consent-voice"
            className="mt-1 size-5"
            checked={consentVoice}
            onCheckedChange={(v) => setConsentVoice(v === true)}
            aria-describedby="pre-terms"
            aria-invalid={inv("consentVoice")}
            data-testid="pre-consent-voice"
          />
          <label htmlFor="pre-consent-voice" className="min-h-7 flex-1 cursor-pointer text-base leading-relaxed">
            출연이 확정되면 음성·영상 녹화와 콘텐츠 공개에 동의해요 (촬영 당일 다시 확인)
          </label>
        </div>
        <div className="pl-8">
          <DisclosureButton open={termsOpen} onToggle={() => setTermsOpen((v) => !v)} controls="pre-terms" testId="pre-terms-toggle">
            동의 내용 보기
          </DisclosureButton>
        </div>
        {termsOpen ? (
          <dl id="pre-terms" className="enter grid gap-3 pb-1 pl-8 text-sm leading-relaxed text-muted-foreground">
            <div className="grid gap-0.5">
              <dt className="font-medium text-foreground">개인정보</dt>
              <dd>
                이름·연락처·이메일·신청 내용은 인터뷰 제작 안내와 원고 전달에만 써요. 연락처와 이메일은 콘텐츠를 만드는 데 쓰는 도구(AI)에 넣지 않아요. 주민등록번호, 신분증, 계좌 정보는 받지 않아요.{" "}
                <Link href={LEGAL_PATHS.privacy} className="font-medium text-primary underline-offset-4 hover:underline">
                  개인정보 처리 안내
                </Link>
              </dd>
            </div>
            <div className="grid gap-0.5">
              <dt className="font-medium text-foreground">음성·영상</dt>
              <dd>
                출연이 확정되면 촬영한 목소리와 얼굴이 받아쓰기·요약·자막과 콘텐츠 공개에 쓰일 수 있어요. 카메라와 마이크는 이 페이지에서 켜지지 않고, 촬영 당일 다시 동의한 뒤에만 켜져요.{" "}
                <Link href={LEGAL_PATHS.voice} className="font-medium text-primary underline-offset-4 hover:underline">
                  음성·영상 동의 안내
                </Link>
              </dd>
            </div>
          </dl>
        ) : (
          <p id="pre-terms" className="sr-only">
            개인정보는 인터뷰 제작 안내와 원고 전달에만 쓰고, 녹화는 촬영 당일 다시 동의한 뒤에만 시작해요.
          </p>
        )}
      </fieldset>

      {/* 봇 차단 칸 — 사람에게는 보이지 않는다 */}
      <input tabIndex={-1} autoComplete="off" aria-hidden className="hidden" value={companyUrl} onChange={(e) => setCompanyUrl(e.target.value)} name="companyUrl" />

      {/* 칸 오류는 그 칸 아래에 보인다. 동의·칸 없는 오류만 여기에 */}
      {error && (!error.field || error.field.startsWith("consent")) ? (
        <p role="alert" className="text-sm text-destructive">
          {error.message}
        </p>
      ) : null}
      <Button type="submit" size="lg" className="w-full text-md" loading={pending} disabled={!consentPersonal || !consentVoice || pending} data-testid="pre-submit">
        출연 신청 보내기
      </Button>
    </form>
  );
}
