"use client";

import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowUpDown, Clock3, Download, FlaskConical, LocateFixed, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { findIssues, findMatches, isOutOfOrder, type TextMatch } from "@/lib/transcripts/edit-ops";
import type { WorkspaceTarget } from "@/lib/client/workspace-nav";
import type { MediaDTO, ProjectDTO, TranscriptDTO } from "@/lib/types";
import { NO_HIGHLIGHT, resolveDeepLink } from "./deep-link";
import { isDraftDirty } from "./draft-model";
import { draftStore } from "./draft-store";
import { EditorProvider } from "./editor-context";
import { createEditorController, rowElement } from "./editor-controller";
import { ConflictDialog, LeaveDialog, type LeaveRequest } from "./editor-dialogs";
import { EditorHeader } from "./editor-header";
import { HistoryDialog } from "./history-dialog";
import { registerLeaveHandler } from "./nav-guard";
import { PlayerCard } from "./player";
import { createPlayerStore } from "./player-store";
import { SaveBar } from "./save-bar";
import { EMPTY_SEARCH, SearchBar, type SearchState } from "./search-bar";
import { SegmentList } from "./segment-list";
import { ShortcutsDialog, useEditorShortcuts } from "./shortcuts";
import { SpeakerDialog } from "./speaker-dialog";
import { useDraft } from "./use-draft";
import { useTranscriptSave } from "./use-save";

export interface EditorNav {
  seg: string | null;
  /** 여러 문장 출처의 마지막 문장 id (seg~segEnd 를 모두 강조) */
  segEnd: string | null;
  t: number | null;
  goTo: (target: WorkspaceTarget, opts?: { replace?: boolean }) => void;
}

function groupMatches(matches: TextMatch[]): Map<string, TextMatch[]> {
  const m = new Map<string, TextMatch[]>();
  for (const x of matches) {
    const list = m.get(x.key);
    if (list) list.push(x);
    else m.set(x.key, [x]);
  }
  return m;
}

let leaveToastTimer: ReturnType<typeof setTimeout> | null = null;

/** 첫 화면에 바로 그릴 문장 수 — 긴 전사본은 나머지를 백그라운드(끊어서) 렌더해 화면이 멈추지 않게 한다 */
const INITIAL_ROWS = 60;

/**
 * 전사문 편집기 본문 (S12-F03): 파형 플레이어 + 문장 목록 + 찾기·화자 이름·버전 기록 + 저장 막대.
 * 수정 내용은 초안(draftStore)에 쌓이고 "저장"으로 PUT /api/media/:id/transcript 에 버전과 함께 보낸다.
 */
export function EditorWorkbench({
  project,
  media,
  mediaOptions,
  transcript,
  nav,
  onSelectMedia,
}: {
  project: ProjectDTO;
  media: MediaDTO;
  mediaOptions: MediaDTO[];
  transcript: TranscriptDTO;
  nav: EditorNav;
  onSelectMedia: (mediaId: string) => void;
}) {
  const qc = useQueryClient();
  const [player] = React.useState(() => createPlayerStore(media.durationMs));
  const [controller] = React.useState(() => createEditorController({ mediaId: media.id, queryClient: qc, player, durationMs: media.durationMs }));
  const durationMs = media.durationMs;
  React.useEffect(() => {
    controller.setDurationMs(durationMs);
  }, [controller, durationMs]);

  const draft = useDraft(media.id, transcript);
  // 처음 렌더는 앞부분만, 곧바로 이어지는 백그라운드 렌더(useDeferredValue)에서 전체 목록
  const fullList = React.useDeferredValue(true, false);
  const segments = draft.segments;
  const dirty = isDraftDirty(draft);
  const timed = React.useMemo(() => segments.some((s) => s.startMs !== null), [segments]);
  const outOfOrder = React.useMemo(() => isOutOfOrder(segments), [segments]);
  const report = React.useMemo(() => findIssues(segments, { durationMs, timed }), [segments, durationMs, timed]);
  const editedCount = React.useMemo(() => transcript.segments.filter((s) => s.edited).length, [transcript.segments]);
  const saver = useTranscriptSave({ controller, projectId: project.id, durationMs });

  const [follow, setFollow] = React.useState(true);
  const expandAll = React.useSyncExternalStore(controller.subscribeExpanded, () => controller.isExpandAll(), () => false);
  const [dialog, setDialog] = React.useState<null | "history" | "speakers" | "shortcuts">(null);
  const [leave, setLeave] = React.useState<LeaveRequest | null>(null);
  const leftWithConsent = React.useRef(false);

  // ── 찾기·바꾸기 ──
  const [search, setSearch] = React.useState<SearchState>(EMPTY_SEARCH);
  const matches = React.useMemo(() => findMatches(segments, search.query, { caseSensitive: search.caseSensitive }), [segments, search.query, search.caseSensitive]);
  const matchesByKey = React.useMemo(() => groupMatches(matches), [matches]);
  const matchIndex = matches.length ? Math.min(search.index, matches.length - 1) : -1;
  const currentMatch = matchIndex >= 0 ? matches[matchIndex]! : null;

  const moveMatch = (delta: 1 | -1) => {
    if (!matches.length) return;
    const next = (matchIndex + delta + matches.length) % matches.length;
    setSearch((s) => ({ ...s, index: next }));
    rowElement(matches[next]!.key)?.scrollIntoView({ block: "center" });
  };
  const replaceOne = () => {
    if (!currentMatch) return;
    controller.replaceOne(currentMatch, search.replacement);
    // 바꾼 글자에 찾는 말이 또 들어 있으면 같은 자리를 계속 바꾸지 않도록 다음으로
    const q = search.caseSensitive ? search.query : search.query.toLowerCase();
    const r = search.caseSensitive ? search.replacement : search.replacement.toLowerCase();
    if (q && r.includes(q)) setSearch((s) => ({ ...s, index: s.index + 1 }));
  };
  const replaceAll = () => {
    const n = controller.replaceAll(search.query, search.replacement, { caseSensitive: search.caseSensitive });
    if (n) toast.success(`${n}곳을 바꿨어요`, { description: "저장하면 확정돼요.", action: { label: "실행 취소", onClick: () => controller.undo() } });
    else toast.info("바꿀 곳이 없어요");
  };

  // ── 딥링크 (?seg=&segEnd=&t=) — 질문하기의 근거·핵심 발언에서 넘어온다 ──
  const deepLink = React.useMemo(() => resolveDeepLink(segments, nav.seg, nav.segEnd, nav.t), [segments, nav.seg, nav.segEnd, nav.t]);
  const deepLinkSig = nav.seg || nav.t !== null ? `${nav.seg ?? ""}|${nav.segEnd ?? ""}|${nav.t ?? ""}` : null;
  const runDeepLink = React.useEffectEvent(() => {
    if (!deepLink) return;
    const key = deepLink.key;
    if (key) {
      rowElement(key)?.scrollIntoView({ block: "center" });
      // 화면 밖 행(content-visibility)은 그려진 뒤 높이가 바뀔 수 있어 한 번 더 맞춘다
      requestAnimationFrame(() => requestAnimationFrame(() => rowElement(key)?.scrollIntoView({ block: "center" })));
    }
    if (deepLink.ms !== null) player.seek(deepLink.ms);
  });
  React.useEffect(() => {
    if (deepLinkSig && fullList) runDeepLink();
  }, [deepLinkSig, fullList]);
  const clearDeepLink = () => nav.goTo({ seg: null, segEnd: null, t: null }, { replace: true });

  // ── 떠나기 전 확인 ──
  React.useEffect(() => registerLeaveHandler((proceed) => setLeave({ target: "전사문에서 나가기", proceed })), []);
  const requestMediaSwitch = (id: string) => {
    if (id === media.id) return;
    const go = () => onSelectMedia(id);
    if (isDraftDirty(controller.resolve())) setLeave({ target: "다른 녹음으로 바꾸기", proceed: go });
    else go();
  };
  const goBackToEditor = React.useEffectEvent(() => nav.goTo({ tab: "editor", media: media.id, seg: null, segEnd: null, t: null }));
  React.useEffect(() => {
    // 저장하지 않은 채 편집기를 벗어나면(탭 이동 등) 한 번 알린다. 개발 모드 StrictMode 의 재마운트는 무시
    if (leaveToastTimer) clearTimeout(leaveToastTimer);
    leaveToastTimer = null;
    return () => {
      const d = draftStore.get(media.id);
      if (leftWithConsent.current || !isDraftDirty(d)) return;
      const count = d!.diff.count;
      leaveToastTimer = setTimeout(() => {
        leaveToastTimer = null;
        toast.warning(`고친 내용 ${count}곳이 아직 저장되지 않았어요`, {
          description: "전사문으로 돌아가면 이어서 고치고 저장할 수 있어요.",
          action: { label: "전사문으로 돌아가기", onClick: () => goBackToEditor() },
        });
      }, 0);
    };
  }, [media.id]);

  // ── 단축키 ──
  useEditorShortcuts({
    save: () => void saver.save(),
    togglePlay: () => player.toggle(),
    skip: (d) => player.skip(d),
    undo: () => controller.undo(),
    redo: () => controller.redo(),
    help: () => setDialog("shortcuts"),
  });

  const jumpTo = (keys: string[], level: "error" | "warning") => {
    const inputKey = level === "error" ? Object.keys(draft.inputErrors)[0] : undefined;
    const key = inputKey ? inputKey.slice(0, inputKey.lastIndexOf(":")) : keys[0];
    if (!key) return;
    const issue = report.byKey.get(key)?.find((i) => i.level === level);
    controller.focusRow(key, inputKey ? (inputKey.endsWith(":endMs") ? "endMs" : "startMs") : issue?.field === "start" ? "startMs" : issue?.field === "end" ? "endMs" : "text");
  };

  const serverNewer = dirty && transcript.version > draft.baseVersion ? transcript.version : null;
  const inputErrorCount = Object.keys(draft.inputErrors).length;
  const fallbackNotice = deepLink?.fallback ? (nav.t !== null ? "근거 문장이 바뀌어서 그 시간 위치로 옮겼어요" : "근거 문장을 찾지 못했어요. 문장을 고쳤거나 삭제했을 수 있어요.") : null;

  return (
    <EditorProvider controller={controller} config={{ durationMs, timed }}>
      <div className="grid gap-3" data-testid="transcript-editor" data-media-id={media.id} data-version={draft.baseVersion} data-dirty={dirty ? "true" : "false"}>
        <EditorHeader
          media={media}
          options={mediaOptions}
          transcript={transcript}
          version={draft.baseVersion}
          editedCount={editedCount}
          segmentCount={segments.length}
          expandAll={expandAll}
          onExpandAllChange={(o) => controller.setExpandAll(o)}
          onSelectMedia={requestMediaSwitch}
          onOpenHistory={() => setDialog("history")}
          onOpenSpeakers={() => setDialog("speakers")}
          onOpenShortcuts={() => setDialog("shortcuts")}
        />

        {transcript.isDemo ? (
          <div role="note" className="flex items-start gap-2.5 rounded-lg border bg-muted/50 px-3.5 py-2.5 text-sm" data-testid="demo-transcript-banner">
            <FlaskConical className="mt-0.5 size-4 shrink-0 text-demo" aria-hidden />
            <p>
              <span className="font-semibold text-foreground">데모 결과예요. 실제 받아쓰기가 아니에요.</span>{" "}
              <span className="text-muted-foreground">고치고 저장하는 기능은 그대로 쓸 수 있어요. 실제 받아쓰기는 녹음 탭에서 다시 시작해요.</span>
            </p>
          </div>
        ) : null}
        {!timed ? (
          <p role="note" className="flex items-start gap-2 rounded-lg border bg-muted/50 px-3.5 py-2.5 text-sm text-muted-foreground">
            <Clock3 className="mt-0.5 size-4 shrink-0" aria-hidden />
            이 전사문에는 문장별 시간이 없어요. &lsquo;시간 편집&rsquo;을 켜고 재생하면서 <LocateFixed className="inline size-3.5" aria-label="현재 위치" /> 버튼으로 시작·끝 시간을 채울 수 있어요.
          </p>
        ) : null}
        {outOfOrder ? (
          <div role="note" className="flex flex-wrap items-center gap-2 rounded-lg border border-warning/35 bg-warning-soft px-3.5 py-2 text-sm" data-testid="order-warning">
            <ArrowUpDown className="size-4 shrink-0 text-warning" aria-hidden />
            <span className="flex-1">시작 시간이 앞 문장보다 빠른 문장이 있어요. 순서를 확인하거나 시간순으로 정렬해 주세요.</span>
            <Button size="xs" variant="outline" onClick={() => controller.sortByTime()}>
              시간순으로 정렬
            </Button>
          </div>
        ) : null}
        {fallbackNotice ? (
          <div role="status" className="flex items-center gap-2 rounded-lg border border-warning/35 bg-warning-soft px-3.5 py-2 text-sm" data-testid="deeplink-fallback">
            <LocateFixed className="size-4 shrink-0 text-warning" aria-hidden />
            <span className="flex-1">{fallbackNotice}</span>
            <Button variant="ghost" size="icon-xs" aria-label="알림 닫기" onClick={clearDeepLink}>
              <X />
            </Button>
          </div>
        ) : null}
        {serverNewer ? (
          <div role="status" className="flex flex-wrap items-center gap-2 rounded-lg border border-warning/35 bg-warning-soft px-3.5 py-2 text-sm" data-testid="server-newer">
            <span className="flex-1">
              다른 곳에서 먼저 저장한 버전(v{serverNewer})이 있어요. 최신 내용을 불러오면 여기서 고친 내용은 사라져요.
            </span>
            <Button size="xs" variant="outline" onClick={() => void saver.loadLatest()} loading={saver.resolving === "load"}>
              <Download /> 최신 내용 불러오기
            </Button>
          </div>
        ) : null}

        {/* 재생 덱만 화면 위에 붙는다. 찾기 칸은 본문과 함께 스크롤된다(휴대폰에서 본문 자리를 지키도록) */}
        <div className="sticky top-14 z-20 -mx-1 bg-background px-1 pb-2 pt-1 lg:top-0">
          <PlayerCard media={media} store={player} segments={segments} follow={follow} onFollowChange={setFollow} />
        </div>
        <SearchBar
          state={search}
          onChange={(patch) => setSearch((s) => ({ ...s, ...patch }))}
          total={matches.length}
          current={matchIndex + 1}
          onMove={moveMatch}
          onReplaceOne={replaceOne}
          onReplaceAll={replaceAll}
        />

        <SegmentList
          draft={draft}
          limit={fullList ? undefined : INITIAL_ROWS}
          player={player}
          follow={follow}
          highlightKeys={deepLink?.keys ?? NO_HIGHLIGHT}
          matchesByKey={matchesByKey}
          currentMatch={currentMatch}
        />

        <div className="flex justify-center">
          <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => controller.insert(null, "after")}>
            <Plus /> 맨 아래에 문장 추가
          </Button>
        </div>

        <SaveBar
          version={draft.baseVersion}
          unsavedCount={draft.diff.count}
          inputErrorCount={inputErrorCount}
          errorCount={report.errorCount}
          warningCount={report.warningCount}
          canUndo={draft.past.length > 0}
          canRedo={draft.future.length > 0}
          saving={saver.saving}
          saveError={saver.saveError}
          onSave={() => void saver.save()}
          onDiscard={() => {
            const n = draft.diff.count;
            controller.discard();
            toast.info(`고친 내용 ${n}곳을 되돌렸어요`, { action: { label: "실행 취소", onClick: () => controller.undo() } });
          }}
          onUndo={() => controller.undo()}
          onRedo={() => controller.redo()}
          onJumpToError={() => jumpTo(report.errorKeys, "error")}
          onJumpToWarning={() => jumpTo(report.warningKeys, "warning")}
          onDismissError={saver.clearSaveError}
        />
      </div>

      <ConflictDialog conflict={saver.conflict} onClose={saver.closeConflict} onLoadLatest={() => void saver.loadLatest()} onOverwrite={() => void saver.overwrite()} busy={saver.resolving} />
      <LeaveDialog
        request={leave}
        unsavedCount={draft.diff.count}
        saving={saver.saving}
        onCancel={() => setLeave(null)}
        onLeave={() => {
          const go = leave?.proceed;
          leftWithConsent.current = true;
          setLeave(null);
          go?.();
        }}
        onSaveAndLeave={async () => {
          const go = leave?.proceed;
          const ok = await saver.save();
          setLeave(null);
          if (ok) go?.();
        }}
      />
      <HistoryDialog
        open={dialog === "history"}
        onOpenChange={(o) => setDialog(o ? "history" : null)}
        mediaId={media.id}
        transcript={transcript}
        unsavedCount={draft.diff.count}
        onConflict={() => void qc.invalidateQueries({ queryKey: ["media", media.id] })}
        onRestored={(t, from) => {
          saver.adoptServer(t);
          setDialog(null);
          toast.success(`v${from} 내용으로 되돌렸어요 · v${t.version}`);
        }}
      />
      <SpeakerDialog open={dialog === "speakers"} onOpenChange={(o) => setDialog(o ? "speakers" : null)} segments={segments} controller={controller} />
      <ShortcutsDialog open={dialog === "shortcuts"} onOpenChange={(o) => setDialog(o ? "shortcuts" : null)} />
    </EditorProvider>
  );
}
