"use client";

import * as React from "react";
import { PencilLine } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input, Label, Textarea } from "@/components/ui/input";
import { Switch } from "@/components/ui/controls";
import { ChoiceGroup } from "@/components/archive/choice-group";
import { ApiError } from "@/lib/client/api";
import { QUESTION_COUNTS, RESEARCH_MAX_SEARCHES, RESEARCH_STORY_MAX, parseLinks } from "@/lib/research/shared";
import { MAX_RESEARCH_URLS, checkResearchUrl, domainOf } from "@/lib/research/url";
import { cn } from "@/lib/utils";
import type { ResearchInput, ResearchMode } from "@/lib/types";

type FieldKey = "name" | "organization" | "field" | "topic" | "story" | "curious" | "urls";
export type FieldErrors = Partial<Record<FieldKey, string>>;

const FIELD_KEYS: FieldKey[] = ["name", "organization", "field", "topic", "story", "curious", "urls"];

/** 공개 링크 칸 검사 — 형식이 맞지 않는 줄을 한 줄로 알린다 */
function linksError(urls: string[]): string | undefined {
  if (urls.length > MAX_RESEARCH_URLS) return `공개 링크는 ${MAX_RESEARCH_URLS}개까지 넣을 수 있어요.`;
  for (const [i, u] of urls.entries()) {
    const r = checkResearchUrl(u);
    if (!r.ok) return `${i + 1}번째 링크: ${r.message}`;
  }
  return undefined;
}

/** 출연자 정보에서 가져오는 칸 — 출연자 정보가 있으면 리서치 입력에서는 읽기만 한다 */
export const GUEST_BOUND_KEYS: readonly FieldKey[] = ["name", "topic", "story", "urls"];

/** 만들기 전 검사 (서버도 같은 규칙으로 다시 검사한다). fromGuest 면 이름·주제 사유를 출연자 정보 기준으로 */
export function validateResearchInput(v: ResearchInput, opts: { fromGuest?: boolean } = {}): FieldErrors {
  const out: FieldErrors = {};
  if (!v.name.trim() && !v.organization.trim()) out.name = opts.fromGuest ? "출연자 정보에 이름을 넣거나, 아래 소속을 넣어 주세요." : "출연자 이름이나 소속 중 하나는 넣어 주세요.";
  if (!v.topic.trim()) out.topic = opts.fromGuest ? "출연자 정보에 인터뷰 주제를 적어 주세요." : "인터뷰 주제를 적어 주세요.";
  const links = linksError(v.urls);
  if (links) out.urls = links;
  return out;
}

/** 서버 검사 오류(VALIDATION issues) → 칸별 오류. 칸에 붙일 수 없는 오류면 null */
export function serverFieldErrors(err: unknown): FieldErrors | null {
  if (!(err instanceof ApiError) || err.code !== "VALIDATION" || !Array.isArray(err.issues)) return null;
  const out: FieldErrors = {};
  for (const issue of err.issues as Array<{ path?: Array<string | number>; message?: string }>) {
    const path = (issue.path ?? []).filter((p) => p !== "input");
    const [key, index] = path;
    const message = issue.message ?? "입력한 값이 올바르지 않아요.";
    if (key === "urls") out.urls = typeof index === "number" ? `${index + 1}번째 링크: ${message}` : message;
    else if (typeof key === "string" && (FIELD_KEYS as string[]).includes(key)) out[key as FieldKey] = message;
  }
  return Object.keys(out).length ? out : null;
}

export function hasFieldErrors(e: FieldErrors): boolean {
  return FIELD_KEYS.some((k) => Boolean(e[k]));
}

/** 첫 오류 칸 */
export function firstErrorKey(e: FieldErrors): FieldKey | null {
  return FIELD_KEYS.find((k) => e[k]) ?? null;
}

/** 첫 오류 칸의 id — 만들기를 눌렀을 때 커서를 옮긴다 */
export function firstErrorFieldId(e: FieldErrors, idPrefix = "research"): string | null {
  const key = FIELD_KEYS.find((k) => e[k]);
  return key ? `${idPrefix}-${key}` : null;
}

/** 출연자 정보에서 가져온 값 — 이름·인터뷰 주제·하고 싶은 이야기·공개 링크(공개 웹 주소만, 최대 MAX_RESEARCH_URLS 개) */
export interface GuestBound {
  name: string;
  topic: string;
  story: string;
  urls: string[];
  skippedLinks: number;
  storyCut: boolean;
  onEdit: () => void;
}

/** 출연자 정보가 있을 때 — 가져오는 4칸을 읽기 전용으로 보이고 '출연자 정보 고치기'로 위 칸에 간다 */
function GuestBoundBlock({ guest, errors }: { guest: GuestBound; errors: FieldErrors }) {
  const rows: Array<{ label: string; value: string; testId: string; clamp?: boolean }> = [
    { label: "이름", value: guest.name || "비어 있어요", testId: "research-guest-name" },
    { label: "인터뷰 주제", value: guest.topic || "비어 있어요", testId: "research-guest-topic", clamp: true },
    { label: "하고 싶은 이야기", value: guest.story || "없어요", testId: "research-guest-story", clamp: true },
    {
      label: "공개 링크",
      value: guest.urls.length ? `${guest.urls.length}개 · ${[...new Set(guest.urls.map(domainOf))].join(", ")}` : "없어요",
      testId: "research-guest-links",
    },
  ];
  const problems = [errors.name, errors.topic].filter(Boolean);
  return (
    <div className="grid gap-3 rounded-lg border bg-muted/40 px-3 py-3 sm:px-4" data-testid="research-guest-bound">
      <p className="text-sm text-muted-foreground [word-break:keep-all]">이름·인터뷰 주제·하고 싶은 이야기·공개 링크는 위 출연자 정보를 그대로 써요. 연락처·이메일은 넘기지 않아요.</p>
      <dl className="grid gap-x-4 gap-y-1.5 text-sm sm:grid-cols-[auto_minmax(0,1fr)]">
        {rows.map((r) => (
          <div key={r.label} className="contents">
            <dt className="text-muted-foreground">{r.label}</dt>
            <dd className={cn("min-w-0 break-words [word-break:keep-all]", r.clamp && "line-clamp-2")} data-testid={r.testId}>
              {r.value}
            </dd>
          </div>
        ))}
      </dl>
      {guest.storyCut ? (
        <p className="text-xs text-muted-foreground [word-break:keep-all]" data-testid="research-guest-story-cut">
          하고 싶은 이야기는 앞 {RESEARCH_STORY_MAX.toLocaleString("ko-KR")}자만 리서치에 써요.
        </p>
      ) : null}
      {guest.skippedLinks ? (
        <p className="text-xs text-muted-foreground [word-break:keep-all]" data-testid="research-guest-skipped">
          공개 웹 주소가 아니거나 {MAX_RESEARCH_URLS}개를 넘은 링크 {guest.skippedLinks}개는 리서치에 쓰지 않아요.
        </p>
      ) : null}
      {problems.length ? (
        <p role="alert" className="text-sm text-destructive [word-break:keep-all]">
          {problems.join(" ")}
        </p>
      ) : null}
      <Button type="button" variant="ghost" size="sm" className="min-h-11 justify-self-start sm:min-h-8" onClick={guest.onEdit} data-testid="research-guest-edit">
        <PencilLine /> 출연자 정보 고치기
      </Button>
    </div>
  );
}

/**
 * 리서치 입력 — 이름 · 소속 · 하는 일 · 인터뷰 주제 · 하고 싶은 이야기 · 공개 링크(여러 줄) · 더 알고 싶은 점 · 질문 수 · 웹에서 찾기.
 * 고치면 바로 자동 저장된다(만들기 버튼은 공개자료 아래). 연락처·이메일 칸은 두지 않는다(AI 에 보내지 않음).
 * 출연자 정보가 있으면(guest) 이름·주제·하고 싶은 이야기·공개 링크는 출연자 정보를 읽기만 하고, 나머지 칸만 고친다.
 */
export function ResearchInputFields({
  value,
  onChange,
  errors,
  readOnly,
  mode,
  idPrefix = "research",
  guest = null,
}: {
  value: ResearchInput;
  onChange: (v: ResearchInput) => void;
  errors: FieldErrors;
  readOnly: boolean;
  mode: ResearchMode;
  idPrefix?: string;
  guest?: GuestBound | null;
}) {
  const id = (k: string) => `${idPrefix}-${k}`;
  const set = (patch: Partial<ResearchInput>) => onChange({ ...value, ...patch });

  // 공개 링크는 여러 줄 글로 고친다 — 입력 중인 줄바꿈·공백을 지키려고 글 자체를 따로 둔다.
  // 바깥에서 주소 목록이 바뀌면(다른 곳에서 저장한 내용을 불러옴) 글을 다시 맞춘다.
  const [linksText, setLinksText] = React.useState(() => value.urls.join("\n"));
  const [syncedUrls, setSyncedUrls] = React.useState(value.urls);
  if (value.urls !== syncedUrls) {
    setSyncedUrls(value.urls);
    if (parseLinks(linksText).join("\n") !== value.urls.join("\n")) setLinksText(value.urls.join("\n"));
  }

  const webPossible = mode === "anthropic";

  if (guest) {
    return (
      <div className="grid gap-4" data-testid="research-form" data-guest="true">
        <GuestBoundBlock guest={guest} errors={errors} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="소속 (가게·회사·단체)" htmlFor={id("organization")} error={errors.organization} className="content-start">
            <Input id={id("organization")} value={value.organization} maxLength={80} autoComplete="off" readOnly={readOnly} onChange={(e) => set({ organization: e.target.value })} />
          </Field>
          <Field label="하는 일·분야" htmlFor={id("field")} error={errors.field} hint="예: 동네 빵집 운영, 천연 발효빵" className="content-start">
            <Input id={id("field")} value={value.field} maxLength={120} autoComplete="off" readOnly={readOnly} onChange={(e) => set({ field: e.target.value })} />
          </Field>
        </div>
        <ResearchExtraFields value={value} set={set} errors={errors} readOnly={readOnly} webPossible={webPossible} id={id} />
      </div>
    );
  }

  return (
    <div className="grid gap-4" data-testid="research-form">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="이름" htmlFor={id("name")} error={errors.name} hint="이름이나 소속 중 하나는 꼭 넣어 주세요" className="content-start">
          <Input id={id("name")} value={value.name} maxLength={60} autoComplete="off" readOnly={readOnly} aria-invalid={Boolean(errors.name) || undefined} onChange={(e) => set({ name: e.target.value })} />
        </Field>
        <Field label="소속 (가게·회사·단체)" htmlFor={id("organization")} error={errors.organization} className="content-start">
          <Input id={id("organization")} value={value.organization} maxLength={80} autoComplete="off" readOnly={readOnly} onChange={(e) => set({ organization: e.target.value })} />
        </Field>
      </div>
      <Field label="하는 일·분야" htmlFor={id("field")} error={errors.field} hint="예: 동네 빵집 운영, 천연 발효빵">
        <Input id={id("field")} value={value.field} maxLength={120} autoComplete="off" readOnly={readOnly} onChange={(e) => set({ field: e.target.value })} />
      </Field>
      <Field label="인터뷰 주제" htmlFor={id("topic")} error={errors.topic}>
        <Textarea
          id={id("topic")}
          rows={2}
          maxLength={500}
          value={value.topic}
          readOnly={readOnly}
          aria-invalid={Boolean(errors.topic) || undefined}
          className="min-h-16 max-h-48 [field-sizing:content]"
          onChange={(e) => set({ topic: e.target.value })}
        />
      </Field>
      <Field label="하고 싶은 이야기 (선택)" htmlFor={id("story")} error={errors.story} hint="신청서에 적은 이야기가 있으면 옮겨 주세요. 질문 근거에 '신청서'로 표시돼요">
        <Textarea id={id("story")} rows={3} maxLength={1000} value={value.story} readOnly={readOnly} className="min-h-20 max-h-60 [field-sizing:content]" onChange={(e) => set({ story: e.target.value })} />
      </Field>
      <Field
        label={`공개 링크 (선택 · 최대 ${MAX_RESEARCH_URLS}개)`}
        htmlFor={id("urls")}
        error={errors.urls}
        hint={webPossible ? "홈페이지·블로그·SNS 주소를 한 줄에 하나씩 넣으면 웹에서 찾을 때 먼저 읽어요" : "홈페이지·블로그·SNS 주소를 한 줄에 하나씩 넣어 주세요"}
      >
        <Textarea
          id={id("urls")}
          rows={2}
          value={linksText}
          readOnly={readOnly}
          spellCheck={false}
          autoComplete="off"
          placeholder="https://"
          aria-invalid={Boolean(errors.urls) || undefined}
          className="min-h-16 max-h-48 font-mono text-sm [field-sizing:content]"
          onChange={(e) => {
            setLinksText(e.target.value);
            const urls = parseLinks(e.target.value);
            setSyncedUrls(urls);
            set({ urls });
          }}
        />
      </Field>
      <ResearchExtraFields value={value} set={set} errors={errors} readOnly={readOnly} webPossible={webPossible} id={id} />
    </div>
  );
}

/** 더 알고 싶은 점 · 질문 수 · 웹에서 찾기 (두 모양이 같이 쓴다) */
function ResearchExtraFields({
  value,
  set,
  errors,
  readOnly,
  webPossible,
  id,
}: {
  value: ResearchInput;
  set: (patch: Partial<ResearchInput>) => void;
  errors: FieldErrors;
  readOnly: boolean;
  webPossible: boolean;
  id: (k: string) => string;
}) {
  return (
    <>
      <Field label="더 알고 싶은 점 (선택)" htmlFor={id("curious")} error={errors.curious} hint="질문지에 꼭 넣고 싶은 내용이 있으면 적어 주세요">
        <Textarea id={id("curious")} rows={2} maxLength={500} value={value.curious} readOnly={readOnly} className="min-h-16 max-h-48 [field-sizing:content]" onChange={(e) => set({ curious: e.target.value })} />
      </Field>

      <div className="grid gap-2">
        <span id={id("count-label")} className="text-sm font-medium">
          질문 수
        </span>
        <ChoiceGroup
          labelledBy={id("count-label")}
          value={String(value.questionCount)}
          onChange={(v) => !readOnly && set({ questionCount: Number(v) })}
          choices={QUESTION_COUNTS.map((n) => ({ value: String(n), label: `${n}개` }))}
          testId="research-count"
        />
      </div>

      {webPossible ? (
        <div className="flex items-start gap-2.5">
          <Switch id={id("web")} className="mt-0.5" checked={value.webSearch} disabled={readOnly} onCheckedChange={(v) => set({ webSearch: v })} data-testid="research-web" />
          <Label htmlFor={id("web")} className="grid cursor-pointer gap-0.5">
            <span>웹에서 공개자료 찾기</span>
            <span className="text-xs font-normal text-muted-foreground [word-break:keep-all]">
              리포트를 만들 때 웹 검색을 최대 {RESEARCH_MAX_SEARCHES}번 해서 찾은 자료를 공개자료 목록에 이어 붙여요. 끄면 직접 넣은 자료만 써요.
            </span>
          </Label>
        </div>
      ) : null}
    </>
  );
}
