"use client";

import * as React from "react";
import Link from "next/link";
import { ChevronDown, Cpu, FlaskConical, Laptop, Server, ShieldCheck, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Select, Skeleton } from "@/components/ui/controls";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/input";
import { DemoBadge } from "@/components/common/status";
import { useSystemStatus } from "@/lib/client/queries";
import { BROWSER_MODELS, DEFAULT_BROWSER_MODEL, STT_LANGUAGES, findBrowserModel, languageLabel } from "@/lib/stt/options";
import { cn } from "@/lib/utils";
import type { MediaDTO, ProjectDTO, SttProviderId, SystemStatusDTO } from "@/lib/types";
import { checkWebGpu, isRunActive, useBrowserRuns, useWebGpuSupport } from "./browser-runner";
import { loadChoice, resolveStartChoice } from "./prefs";
import { useStartTranscription } from "./use-transcription";

export type StartMode = "start" | "retranscribe" | "retry";

type SttProviderStatus = SystemStatusDTO["stt"]["providers"][number];

function providerIcon(id: SttProviderId) {
  return id === "openai" ? Server : id === "browser" ? Laptop : FlaskConical;
}

function sizeLabel(mb: number): string {
  return mb >= 1000 ? `${(mb / 1000).toFixed(1)}GB` : `${mb}MB`;
}

/** 받아쓰기 방법을 한 마디로 (접힌 요약줄) */
export function methodLabel(id: SttProviderId | undefined): string {
  return id === "openai" ? "서버에서 받아쓰기" : id === "browser" ? "이 브라우저에서 받아쓰기" : id === "demo" ? "데모" : "방법 없음";
}

/** 방법마다 한 줄 설명 (고급 설정 안) */
function methodDetail(p: SttProviderStatus): string {
  if (p.id === "openai") return p.configured ? "서버에서 받아써요. 긴 녹음은 나눠서 차례로 받아써요." : "받아쓰기 서버를 연결하면 쓸 수 있어요.";
  if (p.id === "browser") return "이 브라우저에서 무료로 받아써요. 처음 한 번 모델을 내려받아요.";
  return "예시 문장으로 흐름만 확인해요.";
}

/**
 * '고급 설정' 접기 — 기본값으로 바로 쓰고, 고를 것은 여기에 둔다.
 * 펼침 단추는 aria-expanded 로 상태를 알린다.
 */
export function AdvancedSettings({
  children,
  defaultOpen = false,
  summary,
  lead,
  className,
  "data-testid": testId,
}: {
  children: React.ReactNode;
  defaultOpen?: boolean;
  /** 접혀 있을 때 단추 옆에 보이는 지금 설정 한 줄 */
  summary?: React.ReactNode;
  /** 늘 보이는 앞줄(왼쪽) — 있으면 펼침 단추는 오른쪽 끝으로 간다 */
  lead?: React.ReactNode;
  className?: string;
  "data-testid"?: string;
}) {
  const [open, setOpen] = React.useState(defaultOpen);
  const id = React.useId();
  return (
    <div className={cn("grid gap-3", className)} data-testid={testId}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        {lead ? <div className="min-w-0 flex-1 text-sm text-muted-foreground">{lead}</div> : null}
        <button
          type="button"
          className={cn("inline-flex min-h-9 items-center gap-1 rounded-md text-sm font-medium text-muted-foreground transition-colors hover:text-foreground", lead && "ml-auto")}
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen((o) => !o)}
        >
          고급 설정
          <ChevronDown className={cn("size-4 stroke-[1.75] transition-transform", open && "rotate-180")} aria-hidden />
        </button>
        {!open && summary ? <span className="min-w-0 text-sm text-subtle-foreground">{summary}</span> : null}
      </div>
      {open ? (
        <div id={id} className="enter grid gap-4">
          {children}
        </div>
      ) : null}
    </div>
  );
}

/** 직접 고르려고 연 대화상자는 설정을 바로 보이고, 다시 받아쓰기는 지금 설정 그대로 '고급 설정'에 접어 둔다 */
function SettingsFold({ folded, summary, children }: { folded: boolean; summary: React.ReactNode; children: React.ReactNode }) {
  if (folded) return <AdvancedSettings summary={summary}>{children}</AdvancedSettings>;
  return <div className="grid gap-4">{children}</div>;
}

/** 받아쓰기 설정 대화상자 — 방법·언어(·브라우저 모델)를 직접 고를 때와 다시 받아쓸 때 */
export function StartTranscriptionDialog({
  open,
  onOpenChange,
  media,
  project,
  mode,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  media: MediaDTO;
  project: ProjectDTO;
  mode: StartMode;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl" data-testid="start-transcription-dialog">
        {open ? <StartForm media={media} project={project} mode={mode} onDone={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function StartForm({ media, project, mode, onDone }: { media: MediaDTO; project: ProjectDTO; mode: StartMode; onDone: () => void }) {
  const { data: status, isLoading } = useSystemStatus();
  const start = useStartTranscription(project.id);
  const runs = useBrowserRuns();
  const browserBusy = Object.values(runs).some((r) => isRunActive(r) && r.mediaId !== media.id);
  // 대화상자는 클릭 후에만 그려진다(클라이언트) — 저장된 선택을 한 번 읽는다
  const [remembered] = React.useState(() => loadChoice(media.id) ?? loadChoice(`project:${project.id}`));
  const gpu = useWebGpuSupport();
  React.useEffect(() => {
    checkWebGpu();
  }, []);
  const hasWebGpu = gpu.available;

  const providers: SttProviderStatus[] = status?.stt.providers ?? [];
  const usable = (p: SttProviderStatus | undefined) => Boolean(p && p.configured && !(p.id === "browser" && browserBusy));
  const byId = (id: SttProviderId | null | undefined) => providers.find((p) => p.id === id);
  const fallback = resolveStartChoice(status, remembered, { browserBusy, webgpuFp16: gpu.available && gpu.fp16 });

  const [providerOverride, setProvider] = React.useState<SttProviderId | null>(null);
  const [languageOverride, setLanguage] = React.useState<string | null>(null);
  const [modelOverride, setModel] = React.useState<string | null>(null);
  const provider = providerOverride ?? fallback?.provider;
  const language = languageOverride ?? fallback?.language ?? "ko";
  const model = modelOverride ?? fallback?.model ?? (remembered?.model && findBrowserModel(remembered.model) ? remembered.model : DEFAULT_BROWSER_MODEL);
  const selected = byId(provider);
  const modelInfo = findBrowserModel(model);
  const modelBlocked = provider === "browser" && Boolean(modelInfo?.requiresWebGPU && !(gpu.available && gpu.fp16));

  const title = mode === "retranscribe" ? "다시 받아쓰기" : mode === "retry" ? "설정을 바꿔 다시 받아쓰기" : "받아쓰기 설정";
  const groupId = React.useId();

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!provider || !usable(selected) || modelBlocked) return;
    start.mutate({ media, provider, language, model: provider === "browser" ? model : null }, { onSuccess: () => onDone() });
  };

  return (
    <form className="grid gap-5" onSubmit={submit}>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription className="break-all">{media.originalName}</DialogDescription>
      </DialogHeader>

      {mode === "retranscribe" && media.transcription.transcript ? (
        <p className="flex gap-2 rounded-lg bg-warning-soft px-3 py-2.5 text-sm text-warning" role="note">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 stroke-[1.75]" aria-hidden />
          <span>
            지금 전사문(문장 <span className="tabular">{media.transcription.transcript.segmentCount}</span>개)은 버전 기록에 남고 새 결과로 바뀌어요. 직접 고친 내용도 버전 기록에서 되돌릴 수 있어요.
          </span>
        </p>
      ) : null}

      <SettingsFold folded={mode === "retranscribe"} summary={provider ? `${methodLabel(provider)} · ${languageLabel(language)}` : null}>
        <fieldset className="grid gap-2">
          <legend className="mb-2 text-sm font-medium">방법</legend>
          {isLoading ? (
            <div className="grid gap-2">
              <Skeleton className="h-14 rounded-lg" />
              <Skeleton className="h-14 rounded-lg" />
            </div>
          ) : (
            <div className="grid gap-2" role="radiogroup" aria-label="받아쓰기 방법">
              {providers.map((p) => {
                const Icon = providerIcon(p.id);
                const disabled = !usable(p);
                const id = `${groupId}-${p.id}`;
                return (
                  <label
                    key={p.id}
                    htmlFor={id}
                    className={cn(
                      "flex cursor-pointer items-start gap-3 rounded-lg border bg-card px-3.5 py-3 transition-colors hover:bg-muted has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring",
                      provider === p.id && "border-primary bg-accent hover:bg-accent",
                      disabled && "cursor-not-allowed opacity-60 hover:bg-card",
                    )}
                    data-testid={`stt-provider-${p.id}`}
                  >
                    <input
                      id={id}
                      type="radio"
                      name={`${groupId}-provider`}
                      value={p.id}
                      checked={provider === p.id}
                      disabled={disabled}
                      onChange={() => setProvider(p.id)}
                      className="mt-1 size-4 shrink-0 accent-primary"
                    />
                    <span className="grid min-w-0 flex-1 gap-0.5">
                      <span className="flex flex-wrap items-center gap-1.5 text-base font-medium">
                        <Icon className="size-4 stroke-[1.75] text-muted-foreground" aria-hidden />
                        {p.label}
                        {p.demo ? <DemoBadge /> : null}
                        {!p.configured ? <Badge variant="neutral">연결 필요</Badge> : null}
                        {p.configured && p.id === "browser" && browserBusy ? <Badge variant="neutral">다른 녹음을 받아쓰는 중</Badge> : null}
                      </span>
                      <span className="text-sm text-muted-foreground">
                        {methodDetail(p)}
                        {!p.configured ? (
                          <>
                            {" "}
                            <Link href="/settings" className="font-medium text-primary hover:underline">
                              설정 보기
                            </Link>
                          </>
                        ) : null}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>
          )}
        </fieldset>

        {provider === "browser" ? (
          <div className="grid gap-3 border-t pt-4">
            <div className="grid gap-1.5">
              <Label htmlFor={`${groupId}-model`}>모델</Label>
              <Select
                id={`${groupId}-model`}
                aria-label="브라우저 Whisper 모델"
                value={model}
                onValueChange={setModel}
                options={BROWSER_MODELS.map((m) => ({
                  value: m.id,
                  label: `${m.label} · 약 ${sizeLabel(hasWebGpu ? m.webgpuSizeMb : m.sizeMb)}`,
                  description: m.description,
                  disabled: Boolean(m.requiresWebGPU && !(gpu.available && gpu.fp16)),
                }))}
              />
            </div>
            <ul className="grid gap-1.5 text-sm text-muted-foreground">
              <li className="flex gap-2">
                <Cpu className="mt-0.5 size-4 shrink-0 stroke-[1.75]" aria-hidden />
                {!gpu.checked
                  ? "그래픽 가속(WebGPU)을 쓸 수 있는지 확인하는 중이에요."
                  : hasWebGpu
                    ? "그래픽 가속(WebGPU)으로 빠르게 받아써요."
                    : "그래픽 가속(WebGPU)을 쓸 수 없어 CPU(WASM)로 받아써요. 긴 녹음은 오래 걸릴 수 있어요."}
              </li>
              <li className="flex gap-2" data-testid="browser-stt-privacy">
                <ShieldCheck className="mt-0.5 size-4 shrink-0 stroke-[1.75]" aria-hidden />
                <span>
                  외부 STT 서비스로 음성을 보내지 않고 이 브라우저에서 받아써요. 올린 원본과 추출한 소리는 이 서버에 보관되고, 브라우저는 이 서버에서 소리를 받아 와요. 모델 파일은 처음 한 번 Hugging
                  Face에서 내려받아 브라우저에 저장해요.
                </span>
              </li>
              <li className="flex gap-2 text-warning">
                <TriangleAlert className="mt-0.5 size-4 shrink-0 stroke-[1.75]" aria-hidden />
                이 탭을 닫거나 새로고침하면 받아쓰기가 멈춰요.
              </li>
            </ul>
            {modelBlocked ? <p className="text-sm text-destructive">이 모델은 WebGPU(shader-f16)가 있어야 해요. 다른 모델을 골라 주세요.</p> : null}
          </div>
        ) : null}

        <div className="grid gap-4 border-t pt-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] sm:items-start">
          <div className="grid gap-1.5">
            <Label htmlFor={`${groupId}-lang`}>언어</Label>
            <Select id={`${groupId}-lang`} aria-label="받아쓰기 언어" value={language} onValueChange={setLanguage} options={STT_LANGUAGES.map((l) => ({ value: l.value, label: l.label }))} />
          </div>
          <div className="grid gap-1 text-sm text-muted-foreground" data-testid="glossary-hint">
            <span className="font-medium text-foreground">용어 힌트</span>
            {project.glossary ? (
              <>
                <span className="line-clamp-3 break-all text-foreground">{project.glossary}</span>
                <span>{provider === "openai" ? "서버 받아쓰기 요청에 함께 보내 고유명사·전문용어를 더 잘 알아들어요." : "서버에서 받아쓸 때만 쓰여요."}</span>
              </>
            ) : (
              <span>인터뷰 정보에 고유명사·전문용어를 용어 힌트로 적어 두면 서버 받아쓰기가 더 정확해져요.</span>
            )}
          </div>
        </div>
      </SettingsFold>

      {selected?.demo ? (
        <p className="flex items-center gap-2 text-sm text-demo" role="note">
          <DemoBadge /> 데모 결과예요. 실제 받아쓰기가 아니에요.
        </p>
      ) : null}

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          취소
        </Button>
        <Button type="submit" loading={start.isPending} disabled={!provider || !usable(selected) || modelBlocked || isLoading} data-testid="start-transcription-submit">
          {mode === "start" ? "받아쓰기 시작" : "다시 받아쓰기"}
        </Button>
      </DialogFooter>
    </form>
  );
}
