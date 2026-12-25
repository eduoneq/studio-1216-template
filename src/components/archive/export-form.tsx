"use client";

import * as React from "react";
import { Download, Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/input";
import { Select, Switch } from "@/components/ui/controls";
import { ErrorNotice } from "@/components/common/status";
import { ApiError, errorMessage } from "@/lib/client/api";
import { useWorkspaceNav } from "@/lib/client/workspace-nav";
import {
  DEFAULT_EXPORT_OPTIONS,
  EXPORT_FORMAT_INFO,
  EXPORT_OPTION_LABELS,
  EXPORT_SCOPE_INFO,
  EXPORT_SCOPES,
  SCOPE_FORMATS,
  applicableOptions,
  exportBlockReason,
  isSubtitleFormat,
  type ExportAvailability,
  type ExportOptionKey,
  type ExportOptions,
} from "@/lib/exports/catalog";
import type { ExportFormat, ExportScope, ProjectDTO } from "@/lib/types";
import { ChoiceGroup, type Choice } from "./choice-group";
import { ALL_MEDIA, pickMedia } from "./export-helpers";
import { useRunExport } from "./use-exports";

const OPTION_HELP: Record<ExportOptionKey, string> = {
  timestamps: "문장 앞에 [00:04]처럼 시작 시간을 넣어요",
  speakers: "문장 앞에 화자 이름을 넣어요",
  includeTranscript: "보고서 끝에 전사문 전체를 붙여요",
};

function scopeHint(scope: ExportScope, a: ExportAvailability): string {
  switch (scope) {
    case "transcript":
      return a.transcripts.length ? `녹음 ${a.transcripts.length}개` : "아직 없음";
    case "drafts":
      if (!a.draft) return "아직 없음";
      if (a.draft.hasContent) return a.draft.reviewedSections >= 3 ? "검토 완료" : "검토 전";
      return a.draft.status === "generating" ? "만드는 중" : "만들지 못함";
    case "qa":
      return a.qa.completed ? `${a.qa.completed}건` : "아직 없음";
    case "report": {
      const draft = Boolean(a.draft?.hasContent);
      if (draft && a.qa.completed) return `정리 + 질문 ${a.qa.completed}건`;
      if (draft) return "정리";
      if (a.qa.completed) return `질문 ${a.qa.completed}건`;
      return a.transcripts.length ? "전사문만" : "아직 없음";
    }
    case "pre_interview_note":
      return "녹음 탭 사전 인터뷰에서";
    case "research":
      if (!a.research) return "아직 없음";
      if (a.research.hasContent) return a.research.isDemo ? "데모" : "있음";
      return a.research.status === "generating" ? "만드는 중" : "아직 없음";
    case "script":
      return "정리 탭에서 내려받기";
    case "cut":
    case "review":
      return "";
  }
}

/** 고른 내용·형식에 대한 한 줄 설명 */
function formatNote(scope: ExportScope, format: ExportFormat): string {
  if (format === "json") {
    return scope === "transcript" ? "JSON에는 문장별 시간(ms)·화자·고친 여부까지 모두 들어가요." : "JSON은 다른 프로그램이 읽을 수 있는 전체 데이터예요(검토 상태·근거 포함).";
  }
  if (isSubtitleFormat(format)) return "자막에는 문장 시간이 늘 들어가요. 시간이 없는 문장은 건너뛰어요.";
  const enc = format === "txt" ? " TXT는 Windows 메모장·한글에서도 깨지지 않게 UTF-8(BOM)로 저장해요." : format === "docx" ? " DOCX는 맑은 고딕으로 만들어 워드·한글에서 바로 고칠 수 있어요." : "";
  if (scope === "drafts") return `섹션별 검토 상태와 근거 시간 [00:04]이 함께 들어가요.${enc}`;
  if (scope === "qa") return `질문·답변과 근거(녹음·시간·원문)가 함께 들어가요.${enc}`;
  if (scope === "report") return `요약·핵심 발언·다음 질문·질문하기 기록을 한 문서로 묶어요. 없는 항목은 아직 없다고 적어요.${enc}`;
  if (scope === "research") return `리서치 리포트와 채택한 질문에 출처 번호 [1]이 붙고, 문서 끝에 출처(제목·주소)가 들어가요.${enc}`;
  return enc.trim();
}

function scopeHasData(scope: ExportScope, a: ExportAvailability): boolean {
  if (scope === "transcript") return a.transcripts.length > 0;
  if (scope === "drafts") return Boolean(a.draft?.hasContent);
  if (scope === "qa") return a.qa.completed > 0;
  if (scope === "research") return Boolean(a.research?.hasContent);
  return Boolean(a.draft?.hasContent) || a.qa.completed > 0 || a.transcripts.length > 0;
}

/**
 * '다른 형식' — 내용(전사문·정리·질문하기 기록·정리 보고서·사전 리서치) × 형식 × 옵션을 직접 골라 만든다 (자주 쓰는 3가지는 위 버튼으로 한 번에).
 */
export function ExportForm({ project, available }: { project: ProjectDTO; available: ExportAvailability }) {
  const nav = useWorkspaceNav();
  const { create, run } = useRunExport(project.id);
  const [scope, setScope] = React.useState<ExportScope>("transcript");
  // 내용마다 마지막으로 고른 형식을 기억한다 (각 내용의 첫 형식이 기본값)
  const [formats, setFormats] = React.useState<Record<ExportScope, ExportFormat>>({ transcript: "txt", drafts: "md", qa: "md", report: "docx", research: "docx", cut: "xml", review: "md", pre_interview_note: "md", script: "docx" });
  const [mediaChoice, setMediaChoice] = React.useState<string>("");
  const [options, setOptions] = React.useState<ExportOptions>(DEFAULT_EXPORT_OPTIONS);

  const format = formats[scope];
  const subtitle = isSubtitleFormat(format);
  const transcripts = available.transcripts;

  const canAll = transcripts.length > 1 && !subtitle;
  const chosen = pickMedia(mediaChoice, available, { canAll, subtitle });
  const mediaId = scope === "transcript" && chosen && chosen !== ALL_MEDIA ? chosen : null;
  const selected = transcripts.find((t) => t.mediaId === mediaId) ?? null;

  const optionKeys = applicableOptions(scope, format, options.includeTranscript);
  const block = exportBlockReason(available, { scope, format, mediaId: scope === "transcript" ? mediaId : null, includeTranscript: options.includeTranscript });

  const scopeChoices: Array<Choice<ExportScope>> = EXPORT_SCOPES.map((s) => ({
    value: s,
    label: EXPORT_SCOPE_INFO[s].label,
    hint: scopeHint(s, available),
    muted: !scopeHasData(s, available),
  }));
  const formatChoices: Array<Choice<ExportFormat>> = SCOPE_FORMATS[scope].map((f) => ({
    value: f,
    label: EXPORT_FORMAT_INFO[f].label,
    hint: isSubtitleFormat(f) && selected && !selected.hasTimestamps ? "문장 시간 없음" : undefined,
  }));
  const mediaOptions = [
    ...transcripts.map((t) => ({
      value: t.mediaId,
      label: t.mediaName,
      description: `전사문 v${t.version} · 문장 ${t.segmentCount}개${t.hasTimestamps ? "" : " · 문장 시간 없음"}${t.isDemo ? " · 데모" : ""}`,
    })),
    ...(canAll ? [{ value: ALL_MEDIA, label: "모든 녹음을 한 문서로", description: `녹음 ${transcripts.length}개` }] : []),
  ];

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (block || create.isPending) return;
    run({ scope, format, mediaId, options: Object.fromEntries(optionKeys.map((k) => [k, options[k]])) });
  }

  const createError = create.error ? (create.error instanceof ApiError ? { code: create.error.code, message: create.error.message, detail: create.error.detail } : { code: "EXPORT_FAILED", message: errorMessage(create.error) }) : null;

  return (
    <form className="grid gap-6 rounded-xl border bg-card p-4 sm:p-5" onSubmit={submit} data-testid="export-form" aria-label="다른 형식으로 내보내기">
      <fieldset className="grid gap-2">
        <legend id="export-scope-label" className="mb-2 text-sm font-medium text-muted-foreground">
          내용
        </legend>
        <ChoiceGroup
          labelledBy="export-scope-label"
          value={scope}
          onChange={(s) => {
            setScope(s);
            create.reset();
          }}
          choices={scopeChoices}
          testId="export-scope"
        />
        <p className="text-sm text-muted-foreground">{EXPORT_SCOPE_INFO[scope].description}</p>
      </fieldset>

      {scope === "transcript" && transcripts.length > 0 ? (
        <div className="grid gap-1.5 sm:max-w-sm">
          <Label htmlFor="export-media">녹음</Label>
          <Select
            id="export-media"
            aria-label="녹음"
            value={chosen || undefined}
            onValueChange={(v) => {
              setMediaChoice(v);
              create.reset();
            }}
            options={mediaOptions}
          />
        </div>
      ) : null}

      <fieldset className="grid gap-2">
        <legend id="export-format-label" className="mb-2 text-sm font-medium text-muted-foreground">
          형식
        </legend>
        <ChoiceGroup
          labelledBy="export-format-label"
          value={format}
          onChange={(f) => {
            setFormats((prev) => ({ ...prev, [scope]: f }));
            create.reset();
          }}
          choices={formatChoices}
          testId="export-format"
        />
        <p className="max-w-[72ch] text-sm text-muted-foreground" data-testid="export-format-note">
          {EXPORT_FORMAT_INFO[format].description}. {formatNote(scope, format)}
        </p>
      </fieldset>

      {optionKeys.length ? (
        <fieldset className="grid gap-2">
          <legend className="mb-2 text-sm font-medium text-muted-foreground">옵션</legend>
          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:gap-x-8">
            {optionKeys.map((k) => (
              <div key={k} className="flex items-start gap-2.5">
                <Switch
                  id={`export-opt-${k}`}
                  className="mt-0.5"
                  checked={options[k]}
                  onCheckedChange={(v) => {
                    setOptions((o) => ({ ...o, [k]: v }));
                    create.reset();
                  }}
                />
                <Label htmlFor={`export-opt-${k}`} className="grid cursor-pointer gap-0.5">
                  <span>{EXPORT_OPTION_LABELS[k]}</span>
                  <span className="text-xs font-normal text-muted-foreground">{OPTION_HELP[k]}</span>
                </Label>
              </div>
            ))}
          </div>
        </fieldset>
      ) : null}

      {block ? (
        <div role="status" data-testid="export-block-reason" data-code={block.code} className="flex items-start gap-2.5 rounded-lg border bg-muted/50 px-3 py-2.5 text-sm">
          <Info className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          <div className="grid min-w-0 gap-1">
            <p>{block.message}</p>
            {block.tab ? (
              <Button type="button" variant="link" size="xs" className="h-auto w-fit p-0" onClick={() => nav.goTo({ tab: block.tab! })}>
                {block.tabLabel ?? "이동"}
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}

      {createError ? <ErrorNotice title="파일을 만들지 못했어요" error={createError} /> : null}

      <div>
        <Button type="submit" disabled={Boolean(block)} loading={create.isPending} data-testid="export-submit">
          {create.isPending ? null : <Download aria-hidden />}
          {create.isPending ? "만드는 중" : "만들고 내려받기"}
        </Button>
      </div>
    </form>
  );
}
