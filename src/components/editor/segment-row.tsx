"use client";

import * as React from "react";
import { AlertTriangle, Info, LocateFixed, MoreHorizontal, Play, Scissors, Merge, BetweenHorizontalStart, BetweenHorizontalEnd, Trash2, Clock3 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Kbd } from "@/components/ui/controls";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, Popover, PopoverAnchor, PopoverContent } from "@/components/ui/menu";
import { formatTimeInput, MAX_SPEAKER_LENGTH, MAX_TEXT_LENGTH, parseTimeInput, segmentIssues, TIME_INPUT_HINT, type EditSegment, type SegmentIssue, type TextMatch } from "@/lib/transcripts/edit-ops";
import { cn } from "@/lib/utils";
import { formatTimestamp } from "@/lib/format";
import { CapsuleBars } from "@/components/common/capsule-bars";
import { useEditor } from "./editor-context";
import type { RowField } from "./editor-controller";
import type { TimeField as TimeFieldName } from "./draft-model";

export interface SegmentRowProps {
  segment: EditSegment;
  index: number;
  prevStartMs: number | null;
  prevEndMs: number | null;
  hasPrev: boolean;
  isLast: boolean;
  canDelete: boolean;
  /** 저장본과 다름 (저장 안 됨) */
  changed: boolean;
  /** 재생 위치가 이 문장 안에 있음 */
  active: boolean;
  /** 이 문장이 지금 소리 나는 중 (active + 재생 중) */
  playing?: boolean;
  /** 딥링크(근거 질의 출처·핵심 발언)로 찾아온 문장 */
  highlighted: boolean;
  matches: TextMatch[] | undefined;
  currentMatchStart: number | null;
  startError?: string;
  endError?: string;
  serverIssues?: string[];
}

/** 미러(검색 강조)와 textarea 가 똑같이 줄바꿈되도록 같은 글꼴·여백을 쓴다 */
const TEXT_BOX =
  "col-start-1 row-start-1 block w-full min-h-8 whitespace-pre-wrap rounded-md border px-2 py-0.5 font-sans text-md [overflow-wrap:anywhere] [word-break:keep-all]";

function renderMarks(text: string, matches: TextMatch[] | undefined, currentStart: number | null): React.ReactNode {
  if (!matches?.length) return text;
  const out: React.ReactNode[] = [];
  let pos = 0;
  for (const m of matches) {
    if (m.start < pos) continue;
    if (m.start > pos) out.push(text.slice(pos, m.start));
    out.push(
      <mark key={m.start} data-current={m.start === currentStart ? "true" : undefined} className={cn("rounded-[3px] p-0 text-transparent", m.start === currentStart && "bg-highlight outline-2 outline-offset-1 outline-warning")}>
        {text.slice(m.start, m.end)}
      </mark>,
    );
    pos = m.end;
  }
  if (pos < text.length) out.push(text.slice(pos));
  return out;
}

// ───────────────────────── 시간 칸 ─────────────────────────

function TimeInput({
  rowKey,
  field,
  value,
  label,
  error,
  invalid,
  describedBy,
}: {
  rowKey: string;
  field: TimeFieldName;
  value: number | null;
  label: string;
  error?: string;
  invalid: boolean;
  describedBy?: string;
}) {
  const { controller } = useEditor();
  // 입력 중인 글자 — base 는 입력을 시작할 때의 값. 값이 밖에서 바뀌면(현재 위치로 지정·실행 취소) 입력 중인 글자는 버린다
  const [edit, setEdit] = React.useState<{ text: string; base: number | null } | null>(null);
  const skipBlurCommit = React.useRef(false);
  const editing = edit && edit.base === value ? edit : null;
  const shown = editing ? editing.text : formatTimeInput(value);

  const commit = () => {
    if (!editing) return;
    const r = parseTimeInput(editing.text);
    if (!r.ok) {
      controller.setInputError(rowKey, field, r.message);
      return;
    }
    setEdit(null);
    controller.setInputError(rowKey, field, null);
    if (r.ms !== value) controller.setTime(rowKey, field, r.ms);
  };

  return (
    <input
      type="text"
      inputMode="text"
      autoComplete="off"
      spellCheck={false}
      data-field={field}
      data-testid={field === "startMs" ? "segment-start" : "segment-end"}
      aria-label={label}
      aria-invalid={Boolean(error) || invalid || undefined}
      aria-describedby={describedBy}
      title={`${label} — ${TIME_INPUT_HINT}`}
      placeholder="--:--.--"
      value={shown}
      onChange={(e) => setEdit({ text: e.target.value, base: value })}
      onBlur={() => {
        if (skipBlurCommit.current) {
          skipBlurCommit.current = false;
          return;
        }
        commit();
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Enter") {
          e.preventDefault();
          commit();
        } else if (e.key === "Escape") {
          // 원래 값으로 되돌리고 칸에서 나간다
          e.preventDefault();
          setEdit(null);
          controller.setInputError(rowKey, field, null);
          skipBlurCommit.current = true;
          e.currentTarget.blur();
        } else if ((e.ctrlKey || e.metaKey) && e.code === "KeyS") {
          // 저장 단축키보다 먼저 입력 중인 시간을 확정한다
          commit();
        }
      }}
      className={cn(
        "h-8 w-[6.25rem] rounded-md border border-input bg-card px-2 text-center text-sm tabular transition-colors placeholder:text-subtle-foreground focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/15",
        (error || invalid) && "border-destructive ring-destructive/20",
      )}
    />
  );
}

// ───────────────────────── 화자 콤보박스 ─────────────────────────

function SpeakerInput({ rowKey, value, label }: { rowKey: string; value: string | null; label: string }) {
  const { controller } = useEditor();
  const listId = React.useId();
  const anchorRef = React.useRef<HTMLDivElement>(null);
  const [open, setOpen] = React.useState(false);
  const [options, setOptions] = React.useState<string[]>([]);
  const [filtering, setFiltering] = React.useState(false);
  const [highlight, setHighlight] = React.useState(-1);
  const text = value ?? "";
  const q = text.trim().toLowerCase();
  const shown = filtering && q ? options.filter((o) => o.toLowerCase().includes(q)) : options;
  const hi = highlight >= 0 && highlight < shown.length ? highlight : -1;

  const openList = (filter: boolean) => {
    setOptions(controller.speakerNames());
    setFiltering(filter);
    setHighlight(-1);
    setOpen(true);
  };
  const pick = (name: string) => {
    controller.setSpeaker(rowKey, name);
    setOpen(false);
  };

  return (
    <Popover open={open && shown.length > 0} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <div ref={anchorRef} className="min-w-0 flex-1 basis-40 sm:max-w-52">
          <input
            type="text"
            role="combobox"
            aria-expanded={open && shown.length > 0}
            aria-controls={open && shown.length > 0 ? listId : undefined}
            aria-autocomplete="list"
            aria-activedescendant={hi >= 0 ? `${listId}-${hi}` : undefined}
            aria-label={label}
            data-field="speaker"
            data-testid="segment-speaker"
            autoComplete="off"
            maxLength={MAX_SPEAKER_LENGTH}
            placeholder="화자"
            value={text}
            onChange={(e) => {
              controller.setSpeaker(rowKey, e.target.value);
              if (!open) openList(true);
              else setFiltering(true);
              setHighlight(-1);
            }}
            onClick={() => (open ? undefined : openList(false))}
            onBlur={() => setOpen(false)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.altKey) return;
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                if (!open) {
                  openList(false);
                  return;
                }
                const n = shown.length;
                if (!n) return;
                setHighlight((h) => (e.key === "ArrowDown" ? (h + 1) % n : (h <= 0 ? n : h) - 1));
              } else if (e.key === "Enter") {
                if (open && hi >= 0) {
                  e.preventDefault();
                  pick(shown[hi]!);
                } else if (open) {
                  e.preventDefault();
                  setOpen(false);
                }
              } else if (e.key === "Escape" && open && shown.length) {
                e.preventDefault();
                e.stopPropagation();
                setOpen(false);
              }
            }}
            className="h-8 w-full min-w-0 rounded-md border border-input bg-card px-2.5 text-sm transition-colors placeholder:text-subtle-foreground focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/15"
          />
        </div>
      </PopoverAnchor>
      <PopoverContent
        align="start"
        sideOffset={4}
        className="w-[var(--radix-popover-trigger-width)] min-w-44 max-w-72 p-1"
        onOpenAutoFocus={(e) => e.preventDefault()}
        onCloseAutoFocus={(e) => e.preventDefault()}
        onInteractOutside={(e) => {
          if (anchorRef.current?.contains(e.target as Node)) e.preventDefault();
        }}
      >
        <ul id={listId} role="listbox" aria-label="화자 목록" className="grid max-h-56 gap-0.5 overflow-y-auto">
          {shown.map((name, i) => (
            <li
              key={name}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === hi}
              className={cn("cursor-default truncate rounded-md px-2.5 py-1.5 text-sm", i === hi ? "bg-muted" : "hover:bg-muted", name === text.trim() && "font-semibold text-primary")}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(name)}
            >
              {name}
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

// ───────────────────────── 문장 내용 ─────────────────────────

function SegmentText({
  rowKey,
  label,
  value,
  matches,
  currentMatchStart,
  invalid,
  describedBy,
  textareaRef,
}: {
  rowKey: string;
  label: string;
  value: string;
  matches: TextMatch[] | undefined;
  currentMatchStart: number | null;
  invalid: boolean;
  describedBy?: string;
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
}) {
  const { controller } = useEditor();
  return (
    <div className="grid">
      {/* 같은 칸에 겹친 미러: 높이(자동 늘어남)와 검색 강조를 맡는다 */}
      <div aria-hidden className={cn(TEXT_BOX, "pointer-events-none -mx-2 w-[calc(100%+1rem)] border-transparent text-transparent")}>
        {renderMarks(value, matches, currentMatchStart)}
        {"​"}
      </div>
      <textarea
        ref={textareaRef}
        rows={1}
        data-field="text"
        data-testid="segment-text"
        aria-label={label}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        maxLength={MAX_TEXT_LENGTH}
        placeholder="문장 내용을 적어 주세요"
        value={value}
        onChange={(e) => controller.setText(rowKey, e.target.value.replace(/\r?\n/g, " "))}
        className={cn(
          TEXT_BOX,
          "-mx-2 w-[calc(100%+1rem)] resize-none overflow-hidden border-transparent bg-transparent text-foreground transition-colors placeholder:text-subtle-foreground hover:bg-muted/60 focus-visible:border-ring focus-visible:bg-card focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/15",
          invalid && "border-destructive",
        )}
      />
    </div>
  );
}

// ───────────────────────── 문장 행 ─────────────────────────

function IssueLine({ level, children }: { level: SegmentIssue["level"]; children: React.ReactNode }) {
  const Icon = level === "error" ? AlertTriangle : Info;
  return (
    <li className={cn("flex items-start gap-1.5", level === "error" ? "text-destructive" : "text-warning")} data-level={level}>
      <Icon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      <span>{children}</span>
    </li>
  );
}

/** 문장 시작 시각 — 누르면 그 문장부터 재생. 지금 소리 나는 문장이면 캡슐 막대가 움직인다 */
function TimeChip({ n, startMs, active, playing, onPlay }: { n: number; startMs: number | null; active: boolean; playing?: boolean; onPlay: () => void }) {
  return (
    <button
      type="button"
      onClick={onPlay}
      aria-label={`${n}번 문장부터 재생`}
      title="이 문장부터 재생"
      data-testid="segment-play"
      className={cn(
        "group/tc -ml-1 inline-flex h-6 items-center gap-1.5 whitespace-nowrap rounded-sm px-1 text-xs tabular transition-colors hover:bg-muted hover:text-primary",
        active ? "font-medium text-primary" : "text-subtle-foreground",
      )}
    >
      <span className="grid w-4 place-items-center" aria-hidden>
        {playing ? <CapsuleBars live size="xs" /> : <Play className="size-3 fill-current opacity-0 transition-opacity group-hover/tc:opacity-100 group-focus-visible/tc:opacity-100" />}
      </span>
      {formatTimestamp(startMs)}
    </button>
  );
}

function SegmentRowView(props: SegmentRowProps) {
  const { segment, index, prevStartMs, prevEndMs, hasPrev, isLast, canDelete, changed, active, playing, highlighted, matches, currentMatchStart, startError, endError, serverIssues } = props;
  const { controller, config } = useEditor();
  const key = segment.key;
  const n = index + 1;
  const textareaRef = React.useRef<HTMLTextAreaElement>(null);
  const msgId = React.useId();

  const issues = React.useMemo(
    () => segmentIssues(segment, hasPrev ? { startMs: prevStartMs, endMs: prevEndMs } : undefined, { durationMs: config.durationMs, timed: config.timed }),
    [segment, hasPrev, prevStartMs, prevEndMs, config.durationMs, config.timed],
  );
  const has = (field: SegmentIssue["field"]) => issues.some((i) => i.field === field && i.level === "error");
  const messages: Array<{ level: SegmentIssue["level"]; message: string }> = [
    ...(startError ? [{ level: "error" as const, message: `시작: ${startError}` }] : []),
    ...(endError ? [{ level: "error" as const, message: `끝: ${endError}` }] : []),
    ...issues,
    ...(serverIssues ?? []).map((m) => ({ level: "error" as const, message: `서버 확인: ${m}` })),
  ];
  const describedBy = messages.length ? msgId : undefined;
  const hasError = messages.some((m) => m.level === "error");
  // 읽기·교정 모드: 평소엔 화자와 글만. 펼치거나(시간·화자 고치기) 시간 오류가 있으면 편집 칸이 나온다
  const expandedByUser = React.useSyncExternalStore(controller.subscribeExpanded, () => controller.isExpanded(key), () => false);
  const timeTrouble = Boolean(startError || endError) || issues.some((i) => (i.field === "start" || i.field === "end") && i.level === "error");
  const expanded = expandedByUser || timeTrouble;
  const toggleId = React.useId();

  const onKeyDown = (e: React.KeyboardEvent<HTMLLIElement>) => {
    if (e.nativeEvent.isComposing) return;
    const target = e.target as HTMLElement;
    const field = (target.dataset.field as RowField | undefined) ?? undefined;
    if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      // Alt+↑/↓: 이전/다음 문장의 같은 칸으로
      e.preventDefault();
      const sibling = (e.key === "ArrowUp" ? e.currentTarget.previousElementSibling : e.currentTarget.nextElementSibling) as HTMLElement | null;
      const next = sibling?.querySelector<HTMLElement>(`[data-field="${field ?? "text"}"]`);
      if (next) {
        next.focus({ preventScroll: true });
        next.scrollIntoView({ block: "nearest" });
      } else if (field && field !== "text" && sibling?.dataset.segKey) {
        // 옆 문장이 접혀 있어 시간·화자 칸이 없으면 펼치면서 같은 칸으로 간다
        controller.focusRow(sibling.dataset.segKey, field);
      }
      return;
    }
    if (e.altKey && !e.ctrlKey && !e.metaKey && (e.code === "BracketLeft" || e.code === "BracketRight")) {
      // Alt+[ / Alt+]: 현재 재생 위치를 이 문장의 시작/끝 시간으로
      e.preventDefault();
      controller.setTimeFromPlayer(key, e.code === "BracketLeft" ? "startMs" : "endMs");
      return;
    }
    if (field === "text" && e.key === "Enter") {
      // 문장 안 줄바꿈은 저장 때 공백으로 합쳐지므로 막는다. Ctrl/⌘+Enter = 커서 위치에서 나누기
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) controller.split(key, (target as HTMLTextAreaElement).selectionStart ?? 0);
      return;
    }
    if (e.key === "Escape" && (field === "text" || field === "speaker")) {
      e.preventDefault();
      target.blur();
    }
  };

  return (
    <li
      data-testid="segment-row"
      data-seg-key={key}
      data-segment-id={segment.id ?? undefined}
      data-index={index}
      data-active-segment={active ? "true" : undefined}
      data-highlighted={highlighted ? "true" : undefined}
      data-changed={changed ? "true" : undefined}
      data-expanded={expanded ? "true" : undefined}
      aria-current={active ? "true" : undefined}
      onKeyDown={onKeyDown}
      className={cn(
        "group relative grid scroll-mb-28 scroll-mt-72 grid-cols-1 gap-x-3 rounded-lg px-2 py-2.5 transition-colors duration-200 [contain-intrinsic-size:auto_84px] [content-visibility:auto] focus-within:[content-visibility:visible] sm:grid-cols-[4rem_minmax(0,1fr)] sm:px-3",
        active ? "bg-[var(--now-row)]" : "hover:bg-muted/40",
        expanded && !active && "bg-muted/40",
        highlighted && "seg-flash ring-2 ring-highlight",
        hasError && "ring-1 ring-destructive/40",
      )}
    >
      {/* 시간 — 누르면 이 문장부터 재생 (모바일은 화자 줄 안) */}
      <div className="hidden pt-1 sm:block">
        <TimeChip n={n} startMs={segment.startMs} active={active} playing={playing} onPlay={() => controller.playFrom(key)} />
      </div>

      <div className="grid min-w-0 gap-1">
        <div className="flex min-h-6 items-center gap-2">
          <span className="sm:hidden">
            <TimeChip n={n} startMs={segment.startMs} active={active} playing={playing} onPlay={() => controller.playFrom(key)} />
          </span>
          <span className={cn("min-w-0 truncate text-sm font-medium", active ? "text-foreground" : "text-muted-foreground", !segment.speaker && "font-normal text-subtle-foreground")} data-testid="segment-speaker-label">
            {segment.speaker || "화자 없음"}
          </span>
          {changed ? (
            <Badge variant="warning" dot data-testid="segment-unsaved">
              저장 안 됨
            </Badge>
          ) : segment.edited ? (
            <Badge variant="neutral" title="담당자가 고친 문장">
              고침
            </Badge>
          ) : null}
          <div
            className={cn(
              "ml-auto flex shrink-0 items-center gap-0.5 transition-[opacity,visibility] duration-150",
              // 평소엔 숨김(문장당 보이는 조작은 시간 칩과 글 2개). 마우스·초점이 오거나 펼쳤을 때만 보인다.
              // visibility 로 숨겨 터치 기기에서 보이지 않는 버튼이 눌리지 않게 한다. 시간 칩에 초점이 오면 행이 focus-within 이 되어 Tab 으로 닿는다
              expanded ? "visible opacity-100" : "invisible opacity-0 group-focus-within:visible group-focus-within:opacity-100 group-hover:visible group-hover:opacity-100",
            )}
          >
            <Button
              variant={expanded ? "secondary" : "ghost"}
              size="icon-xs"
              aria-label={`${n}번 문장 시간·화자 고치기`}
              aria-expanded={expanded}
              aria-controls={expanded ? toggleId : undefined}
              title="시간·화자 고치기"
              onClick={() => controller.setExpanded(key, !expandedByUser)}
              data-testid="segment-expand"
            >
              <Clock3 />
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon-xs" aria-label={`${n}번 문장 메뉴`}>
                  <MoreHorizontal />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                className="min-w-56"
                onCloseAutoFocus={(e) => {
                  if (controller.hasPendingFocus()) e.preventDefault();
                }}
              >
                <DropdownMenuItem onSelect={() => controller.playFrom(key)}>
                  <Play /> 이 문장부터 재생
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => controller.split(key, textareaRef.current?.selectionStart ?? 0)}>
                  <Scissors /> 커서 위치에서 나누기
                  <Kbd className="ml-auto">Ctrl+Enter</Kbd>
                </DropdownMenuItem>
                <DropdownMenuItem disabled={isLast} onSelect={() => controller.merge(key)}>
                  <Merge /> 다음 문장과 합치기
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => controller.insert(key, "before")}>
                  <BetweenHorizontalEnd /> 위에 문장 추가
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => controller.insert(key, "after")}>
                  <BetweenHorizontalStart /> 아래에 문장 추가
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem destructive disabled={!canDelete} onSelect={() => controller.remove(key)}>
                  <Trash2 /> 문장 삭제
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        <SegmentText
          rowKey={key}
          label={`${n}번 문장 내용`}
          value={segment.text}
          matches={matches}
          currentMatchStart={currentMatchStart}
          invalid={has("text")}
          describedBy={describedBy}
          textareaRef={textareaRef}
        />

        {expanded ? (
          <div id={toggleId} className="enter flex flex-wrap items-center gap-x-2 gap-y-2 pb-1 pt-1.5" data-testid="segment-details">
            <div className="flex items-center gap-0.5">
              <TimeInput rowKey={key} field="startMs" value={segment.startMs} label={`${n}번 문장 시작 시간`} error={startError} invalid={has("start")} describedBy={describedBy} />
              <Button variant="ghost" size="icon-xs" aria-label={`현재 재생 위치를 ${n}번 문장 시작 시간으로`} title="현재 재생 위치를 시작 시간으로 (Alt+[)" onClick={() => controller.setTimeFromPlayer(key, "startMs")}>
                <LocateFixed />
              </Button>
              <span aria-hidden className="px-0.5 text-subtle-foreground">
                –
              </span>
              <TimeInput rowKey={key} field="endMs" value={segment.endMs} label={`${n}번 문장 끝 시간`} error={endError} invalid={has("end")} describedBy={describedBy} />
              <Button variant="ghost" size="icon-xs" aria-label={`현재 재생 위치를 ${n}번 문장 끝 시간으로`} title="현재 재생 위치를 끝 시간으로 (Alt+])" onClick={() => controller.setTimeFromPlayer(key, "endMs")}>
                <LocateFixed />
              </Button>
            </div>
            <SpeakerInput rowKey={key} value={segment.speaker} label={`${n}번 문장 화자`} />
          </div>
        ) : null}

        {messages.length ? (
          <ul id={msgId} className="grid gap-0.5 text-xs" data-testid="segment-issues">
            {messages.map((m, i) => (
              <IssueLine key={i} level={m.level}>
                {m.message}
              </IssueLine>
            ))}
          </ul>
        ) : null}
      </div>
    </li>
  );
}

export const SegmentRow = React.memo(SegmentRowView);
