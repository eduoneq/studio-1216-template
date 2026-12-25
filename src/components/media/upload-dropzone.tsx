"use client";

import * as React from "react";
import Link from "next/link";
import { useDropzone } from "react-dropzone";
import { Mic, Upload } from "lucide-react";
import { Switch, Select } from "@/components/ui/controls";
import { Label } from "@/components/ui/input";
import { Button, buttonVariants } from "@/components/ui/button";
import { CapsuleBars } from "@/components/common/capsule-bars";
import { EmptyState } from "@/components/common/empty-state";
import { DemoBadge } from "@/components/common/status";
import { AdvancedSettings } from "@/components/stt/start-transcription-dialog";
import { EMPTY_ART } from "@/lib/brand";
import { formatBytes } from "@/lib/media/formats";
import { languageLabel } from "@/lib/stt/options";
import { cn } from "@/lib/utils";
import type { SttProviderId } from "@/lib/types";
import type { UploadOptions } from "./use-uploader";
import type { UploadPrefs } from "./use-upload-prefs";

export const LANGUAGE_OPTIONS = [
  { value: "ko", label: "한국어" },
  { value: "en", label: "영어" },
  { value: "ja", label: "일본어" },
  { value: "zh", label: "중국어" },
  { value: "auto", label: "자동 감지" },
];

/** 끌어 놓을 때 로고의 캡슐 막대가 조금 더 선다 (멈춰 있는 막대 — 처리 중이 아니다) */
const DRAG_LEVELS = [0.62, 0.9, 1, 0.9, 0.62] as const;

/**
 * 녹음 올리기 (S12-F01). 끌어 놓으면 바로 올리고, 서버 받아쓰기가 있으면 한국어로 바로 받아쓴다.
 * 서버 받아쓰기가 없고 브라우저 Whisper 를 쓸 수 있으면, 준비가 끝나는 대로 이 탭에서 받아쓴다(browser-auto.ts).
 * 자동 받아쓰기·방법·언어는 '고급 설정'에 접어 둔다(올리기 전에 고를 것 0개).
 * 형식 검증은 서버가 최종 판단하고 실패 사유를 목록에 남긴다.
 * empty: 녹음이 하나도 없을 때 — 빈 상태 그림과 '녹음 고르기' 버튼이 있는 큰 영역.
 */
export function UploadDropzone({
  onFiles,
  prefs,
  disabled,
  empty,
  onAutoTranscribeChange,
  onLiveRecord,
}: {
  onFiles: (files: File[], opts: UploadOptions) => void;
  /** '올리면 바로 받아쓰기' 설정 — 바로 녹음과 함께 쓴다 (use-upload-prefs.ts) */
  prefs: UploadPrefs;
  disabled?: boolean;
  empty?: boolean;
  /** '올리면 바로 받아쓰기'를 바꿀 때 — 끄면 이미 올린 녹음의 자동 받아쓰기 대기열도 비운다 */
  onAutoTranscribeChange?: (on: boolean) => void;
  /** '바로 녹음' — 있으면 버튼을 보인다 */
  onLiveRecord?: () => void;
}) {
  const { status, serverProviders, realServer, browserReady, autoProviders, provider, language, selected, autoOn, setAutoTranscribe, setProvider, setLanguage } = prefs;

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop: (accepted) => {
      if (accepted.length) onFiles(accepted, prefs.uploadOptions());
    },
    disabled,
    multiple: true,
    noKeyboard: false,
  });

  const maxSize = status ? formatBytes(status.storage.maxUploadMb * 1024 * 1024) : null;
  const limitLine = `음성·영상 파일${maxSize ? ` · 파일당 최대 ${maxSize}` : ""}`;

  // 올린 뒤 무슨 일이 일어나는지 한 줄 (서버 받아쓰기가 없을 때만 브라우저 방식을 권한다)
  const lead = autoOn ? (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      {selected?.id === "browser"
        ? `올리면 이 브라우저에서 ${language === "auto" ? "" : `${languageLabel(language)}로 `}바로 받아써요 · 끝날 때까지 이 탭을 열어 두세요`
        : language === "auto"
          ? "올리면 바로 받아써요 · 언어 자동 감지"
          : `올리면 ${languageLabel(language)}로 바로 받아써요`}
      {selected?.demo ? <DemoBadge reason="데모 결과예요. 실제 받아쓰기가 아니에요." /> : null}
    </span>
  ) : realServer || browserReady ? (
    "올린 뒤 ‘받아쓰기 시작’을 누르면 받아써요"
  ) : (
    <span>
      {"받아쓰기 서버가 아직 연결되지 않았어요"}
      {" · "}
      <Link href="/settings" className="font-medium text-primary underline-offset-4 hover:underline">
        설정 보기
      </Link>
    </span>
  );

  const input = <input {...getInputProps({ "aria-label": "녹음 파일 고르기" })} data-testid="upload-input" />;

  return (
    <div className="grid gap-2">
      {empty ? (
        <div {...getRootProps({ className: cn("rounded-xl", disabled && "pointer-events-none opacity-60") })} data-testid="upload-dropzone">
          {input}
          <EmptyState
            image={EMPTY_ART.recording}
            title={isDragActive ? "놓으면 바로 올려요" : "아직 녹음이 없어요"}
            description={
              <>
                {onLiveRecord ? "여기서 바로 녹음하거나, 파일을 끌어 놓거나 골라서 올릴 수 있어요" : "파일을 끌어 놓거나 골라서 올릴 수 있어요"}
                <span className="mt-0.5 block text-xs text-subtle-foreground">{limitLine}</span>
              </>
            }
            action={
              onLiveRecord ? (
                <>
                  <Button
                    type="button"
                    data-testid="live-open"
                    onClick={(e) => {
                      // 바깥 영역(파일 고르기)으로 번지지 않게
                      e.stopPropagation();
                      onLiveRecord();
                    }}
                  >
                    <Mic /> 바로 녹음
                  </Button>
                  <Button type="button" variant="outline">
                    <Upload /> 녹음 고르기
                  </Button>
                </>
              ) : (
                <Button type="button">
                  <Upload /> 녹음 고르기
                </Button>
              )
            }
            className={cn(
              "cursor-pointer border-dashed border-input transition-colors hover:border-primary/50",
              isDragActive && "border-primary bg-accent hover:border-primary",
            )}
          />
        </div>
      ) : (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-stretch">
        <div
          {...getRootProps({
            className: cn(
              "flex min-w-0 flex-1 cursor-pointer items-center gap-4 rounded-xl border border-dashed border-input bg-card px-4 py-3.5 transition-colors hover:border-primary/50 hover:bg-muted/50 sm:px-5",
              isDragActive && "border-primary bg-accent hover:border-primary hover:bg-accent",
              disabled && "pointer-events-none opacity-60",
            ),
          })}
          data-testid="upload-dropzone"
        >
          {input}
          <span className={cn("grid size-10 shrink-0 place-items-center rounded-lg text-primary transition-colors", isDragActive ? "bg-card" : "bg-accent")}>
            <CapsuleBars size="md" levels={isDragActive ? DRAG_LEVELS : undefined} />
          </span>
          <span className="grid min-w-0 flex-1 gap-0.5">
            <span className="text-base font-medium">{isDragActive ? "놓으면 바로 올려요" : "녹음을 끌어 놓거나 눌러서 고를 수 있어요"}</span>
            <span className="text-xs text-muted-foreground">{limitLine}</span>
          </span>
          <span className={cn(buttonVariants({ variant: "outline", size: "sm" }), "hidden sm:inline-flex")} aria-hidden>
            <Upload /> 녹음 고르기
          </span>
        </div>
        {onLiveRecord ? (
          <Button type="button" variant="outline" className="h-auto min-h-11 shrink-0 sm:px-5" onClick={onLiveRecord} disabled={disabled} data-testid="live-open">
            <Mic /> 바로 녹음
          </Button>
        ) : null}
        </div>
      )}

      <AdvancedSettings lead={lead} data-testid="upload-advanced">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          <div className="flex min-h-9 items-center gap-2">
            <Switch
              id="auto-transcribe"
              checked={autoOn}
              onCheckedChange={(on) => {
                setAutoTranscribe(on);
                onAutoTranscribeChange?.(on);
              }}
              disabled={!autoProviders.length}
            />
            <Label htmlFor="auto-transcribe">올리면 바로 받아쓰기</Label>
          </div>
          {autoProviders.length ? (
            <>
              <div className="flex items-center gap-2">
                <Label htmlFor="upload-stt-provider" className="text-muted-foreground">
                  방법
                </Label>
                <Select
                  id="upload-stt-provider"
                  aria-label="받아쓰기 방법"
                  className="w-56"
                  value={provider}
                  onValueChange={(v) => setProvider(v as SttProviderId)}
                  options={autoProviders.map((p) => ({ value: p.id, label: p.demo ? `${p.label} (데모)` : p.label, description: p.model ?? undefined }))}
                />
              </div>
              <div className="flex items-center gap-2">
                <Label htmlFor="upload-stt-language" className="text-muted-foreground">
                  언어
                </Label>
                <Select id="upload-stt-language" aria-label="받아쓰기 언어" className="w-32" value={language} onValueChange={setLanguage} options={LANGUAGE_OPTIONS} />
              </div>
            </>
          ) : null}
        </div>
        {!realServer ? (
          <p className="text-sm text-muted-foreground">
            {browserReady
              ? "브라우저 Whisper 는 받아쓰는 동안 이 탭을 열어 두어야 해요. 서버 받아쓰기(STT)를 연결하면 탭을 닫아도 서버에서 이어서 받아써요."
              : `올리면 바로 받아쓰기는 서버 받아쓰기(STT)를 연결해야 쓸 수 있어요${serverProviders.length ? ". 지금은 데모만 고를 수 있어요" : ""}.`}{" "}
            <Link href="/settings" className="font-medium text-primary underline-offset-4 hover:underline">
              설정 보기
            </Link>
          </p>
        ) : null}
      </AdvancedSettings>
    </div>
  );
}
