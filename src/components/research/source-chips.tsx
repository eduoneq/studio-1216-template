"use client";

import * as React from "react";
import { ExternalLink, Plus, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/input";
import { Tooltip } from "@/components/ui/menu";
import { MAX_MANUAL_SOURCES, MAX_SOURCE_BODY, MAX_SOURCE_TITLE } from "@/lib/research/shared";
import { checkResearchUrl } from "@/lib/research/url";
import { cn } from "@/lib/utils";
import type { ResearchSource } from "@/lib/types";

/** 작은 칩도 손가락으로 누를 수 있게 누르는 자리를 넓힌다(보이는 크기는 그대로) — 정리 탭 근거 칩과 같은 모양 */
const CHIP =
  "relative inline-flex h-7 min-w-7 items-center justify-center rounded-sm border bg-card px-1.5 text-xs font-medium text-muted-foreground tabular transition-colors after:absolute after:-inset-x-1 after:-inset-y-1 hover:border-primary/40 hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

export const sourceAnchor = (n: number) => `research-source-${n}`;

/** 출처 번호 칩 [1] — 주소가 있으면 새 탭으로, 직접 넣은 자료(주소 없음)는 공개자료 목록의 그 자료로 옮긴다 */
export function SourceChips({ nums, byNumber }: { nums: number[]; byNumber: Map<number, ResearchSource> }) {
  const shown = nums.filter((n) => byNumber.has(n));
  if (!shown.length) return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-1 align-middle">
      {shown.map((n) => {
        const s = byNumber.get(n)!;
        const name = s.title || s.domain || `자료 ${n}`;
        if (!s.url) {
          return (
            <Tooltip key={n} content={`${name} (공개자료 목록에서 보기)`}>
              <a href={`#${sourceAnchor(n)}`} className={CHIP} aria-label={`출처 ${n}: ${name} (공개자료 목록)`} data-testid="source-chip" data-source={n}>
                {n}
              </a>
            </Tooltip>
          );
        }
        return (
          <Tooltip key={n} content={`${name} · ${s.domain} (새 탭에서 열기)`}>
            <a href={s.url} target="_blank" rel="noopener noreferrer" className={CHIP} aria-label={`출처 ${n}: ${name} (새 탭)`} data-testid="source-chip" data-source={n}>
              {n}
            </a>
          </Tooltip>
        );
      })}
    </span>
  );
}

function originLabel(s: ResearchSource): string {
  if (s.kind === "manual") return "직접 넣은 자료";
  return s.provided ? "출연자 공개 링크" : "웹 검색";
}

/**
 * 공개자료 (N) — 직접 넣은 자료와 웹 검색 결과를 한 목록으로. 자료마다 [번호] 제목 · 고칠 수 있는 내용 · 삭제.
 * 아래 '자료 추가'로 제목·링크·본문을 직접 넣는다.
 */
export function SourcesEditor({
  sources,
  readOnly,
  stats,
  onEditBody,
  onRemove,
  onAdd,
  children,
}: {
  sources: ResearchSource[];
  readOnly: boolean;
  /** 웹 검색 횟수 줄 (웹에서 찾은 적이 있을 때만) */
  stats: string | null;
  onEditBody: (id: string, body: string) => void;
  onRemove: (s: ResearchSource) => void;
  onAdd: (item: { title: string; url: string; body: string }) => void;
  /** 목록 아래(만들기 버튼 등) */
  children?: React.ReactNode;
}) {
  const manualCount = sources.filter((s) => s.kind === "manual").length;
  return (
    <section className="grid gap-4 rounded-xl border bg-card p-4 sm:p-5" aria-labelledby="research-sources-title" data-testid="research-sources">
      <div className="grid gap-0.5">
        <h3 id="research-sources-title" className="text-base font-semibold">
          공개자료 <span className="font-normal text-muted-foreground tabular">({sources.length})</span>
        </h3>
        <p className="text-sm text-muted-foreground [word-break:keep-all]">기사·SNS·영상 설명처럼 공개된 자료를 넣으면 리포트의 출처가 돼요. 웹에서 찾은 자료도 같은 목록에 번호가 이어져요.</p>
        {stats ? (
          <p className="text-xs text-muted-foreground tabular" data-testid="research-search-stats">
            {stats}
          </p>
        ) : null}
      </div>

      {sources.length ? (
        <ol className="grid gap-3">
          {sources.map((s) => (
            <li key={s.id} id={sourceAnchor(s.n)} className="grid scroll-mt-24 gap-2 rounded-lg border px-3 py-3 target:border-primary/50" data-testid="source-item" data-kind={s.kind}>
              <div className="flex min-w-0 items-start gap-2">
                <span className="min-w-0 flex-1 pt-1.5 text-sm font-semibold [word-break:keep-all]">
                  <span className="tabular text-muted-foreground">[{s.n}]</span> {s.title || s.domain || `자료 ${s.n}`}
                </span>
                {!readOnly ? (
                  <Button variant="ghost" size="sm" className="-mr-1 shrink-0 text-muted-foreground hover:text-destructive" onClick={() => onRemove(s)} aria-label={`[${s.n}] ${s.title} 삭제`} data-testid="source-remove">
                    <Trash2 /> 삭제
                  </Button>
                ) : null}
              </div>
              <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                <Badge variant="outline">{originLabel(s)}</Badge>
                {s.url ? (
                  <a
                    href={s.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-w-0 max-w-full items-center gap-1 text-xs text-muted-foreground underline-offset-2 hover:text-primary hover:underline"
                  >
                    <span className="truncate">
                      {s.domain}
                      {s.pageAge ? ` · ${s.pageAge}` : ""}
                    </span>
                    <ExternalLink className="size-3 shrink-0" aria-hidden />
                    <span className="sr-only">(새 탭)</span>
                  </a>
                ) : null}
              </div>
              <label className="grid gap-1">
                <span className="text-xs font-medium text-muted-foreground">내용</span>
                <Textarea
                  aria-label={`[${s.n}] 내용`}
                  value={s.body}
                  readOnly={readOnly}
                  rows={2}
                  maxLength={MAX_SOURCE_BODY}
                  placeholder={s.kind === "web" ? "인용된 내용이 없어요" : ""}
                  className="min-h-16 max-h-72 text-sm [field-sizing:content] [word-break:keep-all]"
                  onChange={(e) => onEditBody(s.id, e.target.value)}
                />
              </label>
            </li>
          ))}
        </ol>
      ) : (
        <p className="rounded-lg bg-muted px-3.5 py-3 text-sm text-muted-foreground">아직 공개자료가 없어요. 아래에서 자료를 넣거나, 웹에서 찾기를 켜고 리포트를 만들 수 있어요.</p>
      )}

      {!readOnly ? <AddSourceForm onAdd={onAdd} full={manualCount >= MAX_MANUAL_SOURCES} /> : null}
      {children}
    </section>
  );
}

function AddSourceForm({ onAdd, full }: { onAdd: (item: { title: string; url: string; body: string }) => void; full: boolean }) {
  const [title, setTitle] = React.useState("");
  const [url, setUrl] = React.useState("");
  const [body, setBody] = React.useState("");
  const [errors, setErrors] = React.useState<{ url?: string; body?: string }>({});

  const add = () => {
    const next: typeof errors = {};
    if (url.trim()) {
      const r = checkResearchUrl(url);
      if (!r.ok) next.url = r.message;
    }
    if (!body.trim() && !url.trim()) next.body = "본문을 붙여넣거나 링크를 넣어 주세요.";
    setErrors(next);
    if (next.url || next.body) return;
    onAdd({ title, url, body });
    setTitle("");
    setUrl("");
    setBody("");
  };

  return (
    <div className={cn("grid gap-3 rounded-lg border border-dashed p-3 sm:p-4", full && "opacity-60")} role="group" aria-labelledby="research-add-source-title" data-testid="research-add-source">
      <h4 id="research-add-source-title" className="text-sm font-semibold">
        자료 추가
      </h4>
      {full ? (
        <p className="text-sm text-muted-foreground">직접 넣는 자료는 {MAX_MANUAL_SOURCES}개까지예요. 필요 없는 자료를 지운 뒤 넣어 주세요.</p>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="제목" htmlFor="research-add-title">
              <Input id="research-add-title" value={title} maxLength={MAX_SOURCE_TITLE} autoComplete="off" placeholder="예: 지역 신문 소개 기사" onChange={(e) => setTitle(e.target.value)} />
            </Field>
            <Field label="링크" htmlFor="research-add-url" error={errors.url}>
              <Input
                id="research-add-url"
                type="url"
                inputMode="url"
                value={url}
                maxLength={520}
                autoComplete="off"
                spellCheck={false}
                placeholder="https://"
                aria-invalid={Boolean(errors.url) || undefined}
                onChange={(e) => setUrl(e.target.value)}
              />
            </Field>
          </div>
          <Field label="기사·SNS·영상 설명 등 본문 붙여넣기" htmlFor="research-add-body" error={errors.body}>
            <Textarea
              id="research-add-body"
              rows={3}
              value={body}
              maxLength={MAX_SOURCE_BODY}
              aria-invalid={Boolean(errors.body) || undefined}
              className="min-h-20 max-h-72 [field-sizing:content]"
              onChange={(e) => setBody(e.target.value)}
            />
          </Field>
          <div>
            <Button type="button" variant="outline" size="sm" onClick={add} data-testid="research-add-source-submit">
              <Plus /> 자료 추가
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
