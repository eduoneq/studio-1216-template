"use client";

/**
 * 텍스트 원고 AI 초안 — 블로그 · 뉴스레터 · 스레드. 고쳐서 저장하고(다른 곳에서 먼저 저장했으면 409),
 * 전사 줄에서 찾지 못한 숫자·이름은 '확인 필요'로 보여 준다(고칠 때마다 다시 센다).
 */
import * as React from "react";
import { Check, RotateCcw, Save } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/controls";
import { Textarea } from "@/components/ui/input";
import { DemoBadge, ErrorNotice } from "@/components/common/status";
import { ApiError } from "@/lib/client/api";
import { formatDateTime } from "@/lib/format";
import { sourceFacts, uncheckedFacts } from "@/lib/media/edit/facts";
import { SCRIPT_KINDS, SCRIPT_LABEL, type EditResponse, type EditScripts, type ScriptKind } from "@/lib/media/edit/model";
import type { MediaDTO } from "@/lib/types";
import { ApprovalCheck, EditAiJobLine, toErrorInfo } from "./edit-list";
import { VisualsLink } from "./highlights-block";
import { useSaveScripts } from "./use-edit";

const EMPTY: EditScripts = { blog: "", newsletter: "", thread: "" };

export function ScriptsBlock({ projectId, media, data, onReload }: { projectId: string; media: MediaDTO; data: EditResponse; onReload: () => void }) {
  const edit = data.edit;
  const server = edit.scripts ?? EMPTY;
  const save = useSaveScripts(projectId, media.id);
  const [tab, setTab] = React.useState<ScriptKind>("blog");
  const [draft, setDraft] = React.useState<EditScripts>(server);
  const [base, setBase] = React.useState(edit.scriptsVersion);
  const dirty = SCRIPT_KINDS.some((k) => draft[k] !== (server[k] ?? ""));
  const conflict = save.error instanceof ApiError && save.error.status === 409;

  // 서버 원고가 바뀌면(다시 만들기·다른 곳에서 저장) 마지막으로 본 원고에서 고친 것이 없을 때만 따라간다.
  // 고치던 중이면 그대로 두고, 저장하면 409 → '새 원고 불러오기'
  const [seen, setSeen] = React.useState({ version: edit.scriptsVersion, scripts: server });
  if (seen.version !== edit.scriptsVersion) {
    const editing = SCRIPT_KINDS.some((k) => draft[k] !== (seen.scripts[k] ?? ""));
    setSeen({ version: edit.scriptsVersion, scripts: server });
    if (!editing) {
      setDraft(server);
      setBase(edit.scriptsVersion);
    }
  }

  const facts = React.useMemo(() => sourceFacts(edit.lines.map((l) => l.text).join("\n")), [edit.lines]);
  const names = edit.scriptsMeta?.facts ?? [];
  const meta = edit.scriptsMeta;
  const hasAny = SCRIPT_KINDS.some((k) => draft[k].trim());

  const submit = () =>
    save.mutate(
      { baseVersion: base, scripts: draft },
      {
        onSuccess: (state) => {
          const next = state.edit.scripts ?? EMPTY;
          setBase(state.edit.scriptsVersion);
          setSeen({ version: state.edit.scriptsVersion, scripts: next });
          setDraft(next);
        },
      },
    );

  const reload = () => {
    save.reset();
    onReload();
    setDraft(server);
    setBase(edit.scriptsVersion);
    setSeen({ version: edit.scriptsVersion, scripts: server });
  };

  return (
    <section aria-labelledby={`scripts-${media.id}`} className="grid grid-cols-1 gap-3 border-t pt-5" data-testid="edit-scripts">
      <div className="flex flex-wrap items-center gap-2">
        <h3 id={`scripts-${media.id}`} className="text-base font-semibold">
          텍스트 원고 AI 초안
        </h3>
        {meta?.isDemo ? <DemoBadge reason="규칙으로 전사 문장을 옮긴 초안이에요. 실제 AI 글이 아니에요." /> : null}
        {meta ? (
          <span className="text-xs text-muted-foreground">
            {meta.isDemo ? "데모 규칙" : meta.provider} · <span className="tabular">{formatDateTime(meta.at)}</span>
          </span>
        ) : null}
      </div>
      <EditAiJobLine kind="scripts" job={data.jobs.scripts} />
      {!edit.scripts && !dirty ? (
        <p className="text-sm text-muted-foreground" data-testid="edit-scripts-empty">
          ‘텍스트 원고 만들기’를 누르면 블로그·뉴스레터·스레드 초안을 써요. 아래 칸에 직접 써도 돼요.
        </p>
      ) : null}

      <Tabs value={tab} onValueChange={(v) => setTab(v as ScriptKind)}>
        <TabsList aria-label="원고 종류">
          {SCRIPT_KINDS.map((k) => (
            <TabsTrigger key={k} value={k} data-testid={`edit-script-tab-${k}`}>
              {SCRIPT_LABEL[k]}
            </TabsTrigger>
          ))}
        </TabsList>
        {SCRIPT_KINDS.map((k) => {
          const unchecked = uncheckedFacts(draft[k], facts, names);
          const id = `script-${media.id}-${k}`;
          return (
            <TabsContent key={k} value={k} className="mt-3 grid gap-2">
              <label htmlFor={id} className="sr-only">
                {SCRIPT_LABEL[k]} 원고
              </label>
              <Textarea
                id={id}
                rows={12}
                value={draft[k]}
                onChange={(e) => setDraft((d) => ({ ...d, [k]: e.target.value }))}
                aria-describedby={unchecked.length ? `${id}-facts` : undefined}
                data-testid={`edit-script-${k}`}
              />
              {unchecked.length ? (
                <div id={`${id}-facts`} className="flex flex-wrap items-center gap-1.5" data-testid={`edit-script-facts-${k}`}>
                  <Badge variant="warning" dot>
                    확인 필요
                  </Badge>
                  {unchecked.map((f) => (
                    <Badge key={f} variant="outline">
                      {f}
                    </Badge>
                  ))}
                  <span className="text-xs text-muted-foreground">전사 줄에서 찾지 못한 숫자·이름이에요. 맞는지 확인해 주세요</span>
                </div>
              ) : draft[k].trim() ? (
                <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Check className="size-3.5 text-success" aria-hidden /> 원고의 숫자·이름을 모두 전사 줄에서 찾았어요
                </p>
              ) : null}
            </TabsContent>
          );
        })}
      </Tabs>

      <div className="flex flex-wrap items-center gap-2">
        <Button className="max-sm:h-11" type="button" variant="outline" size="sm" onClick={submit} disabled={!dirty || save.isPending} loading={save.isPending} data-testid="edit-scripts-save">
          <Save aria-hidden /> 원고 저장
        </Button>
        <span className="text-xs text-muted-foreground" data-testid="edit-scripts-status">
          {dirty ? "고친 내용이 아직 저장되지 않았어요" : edit.scriptsVersion ? `저장됨 · v${edit.scriptsVersion}` : "아직 원고가 없어요"}
        </span>
        {edit.scripts?.blog?.trim() ? <VisualsLink testId="edit-scripts-visuals" /> : null}
      </div>
      {save.error ? (
        <ErrorNotice
          title="원고를 저장하지 못했어요"
          error={toErrorInfo(save.error, "SCRIPTS_SAVE_FAILED")}
          action={
            conflict ? (
              <Button className="max-sm:h-11" size="xs" variant="outline" onClick={reload} data-testid="edit-scripts-reload">
                <RotateCcw aria-hidden /> 새 원고 불러오기
              </Button>
            ) : undefined
          }
        />
      ) : null}
      <ApprovalCheck
        approvalKey="scripts"
        data={data}
        projectId={projectId}
        mediaId={media.id}
        disabled={dirty || !hasAny}
        hint={dirty ? "고친 원고를 저장한 뒤 체크할 수 있어요" : !hasAny ? "원고가 있으면 체크할 수 있어요" : "숫자·이름과 표현을 확인한 뒤 체크해 주세요. 내용을 바꾸면 체크가 풀려요"}
      />
    </section>
  );
}
