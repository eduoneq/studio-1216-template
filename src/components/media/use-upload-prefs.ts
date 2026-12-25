"use client";

import * as React from "react";
import { useSystemStatus } from "@/lib/client/queries";
import type { SttProviderId } from "@/lib/types";
import type { UploadOptions } from "./use-uploader";

/**
 * 녹음 탭의 '올리면 바로 받아쓰기' 설정 — 파일 올리기와 바로 녹음이 같은 설정을 쓴다.
 * 사용자가 바꾸기 전까지는 서버 설정에서 기본값을 계산한다(고를 것 0개).
 */
export function useUploadPrefs() {
  const { data: status } = useSystemStatus();
  const serverProviders = (status?.stt.providers ?? []).filter((p) => p.runsIn === "server" && p.configured);
  const realServer = serverProviders.find((p) => !p.demo);
  const defaultServer = serverProviders.find((p) => p.id === status?.stt.defaultProvider) ?? realServer ?? serverProviders[0];
  const browserProvider = status?.stt.providers.find((p) => p.id === "browser" && p.configured);
  const browserReady = Boolean(browserProvider);
  // '올리면 바로 받아쓰기'에 고를 수 있는 방법: 서버 받아쓰기 + (있으면) 이 브라우저
  const autoProviders = browserProvider ? [...serverProviders, browserProvider] : serverProviders;
  // 기본은 실제 서버 받아쓰기. 없으면 서버 설정의 기본 방법(STT_DEFAULT_PROVIDER)을 따른다 — 브라우저면 브라우저 Whisper, 데모면 데모
  const defaultAuto = realServer ? defaultServer : status?.stt.defaultProvider === "browser" && browserProvider ? browserProvider : defaultServer;

  const [autoOverride, setAutoTranscribe] = React.useState<boolean | null>(null);
  const [providerOverride, setProvider] = React.useState<SttProviderId | null>(null);
  const [languageOverride, setLanguage] = React.useState<string | null>(null);
  const provider: SttProviderId | undefined = providerOverride ?? defaultAuto?.id;
  const language = languageOverride ?? (status?.stt.language || "ko");
  // 실제(비데모) 받아쓰기가 있으면 — 서버든 브라우저든 — 자동 받아쓰기를 켜 둔다
  const autoTranscribe = autoOverride ?? Boolean(defaultAuto && !defaultAuto.demo);
  const selected = autoProviders.find((p) => p.id === provider);
  const autoOn = autoTranscribe && Boolean(selected);

  /** 올리기 옵션(파일 하나하나에 같은 값) */
  const uploadOptions = React.useCallback((): UploadOptions => ({ autoTranscribe: autoOn, provider, language }), [autoOn, provider, language]);

  return {
    status,
    serverProviders,
    realServer,
    browserReady,
    autoProviders,
    provider,
    language,
    selected,
    autoOn,
    setAutoTranscribe,
    setProvider,
    setLanguage,
    uploadOptions,
  };
}

export type UploadPrefs = ReturnType<typeof useUploadPrefs>;
