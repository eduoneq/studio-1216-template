"use client";

import * as React from "react";
import type { EditorController } from "./editor-controller";

export interface EditorConfig {
  /** 검증 기준 미디어 길이 (서버와 같은 값: media_files.duration_ms) */
  durationMs: number | null;
  /** 전사본에 시간 정보가 있는지 (시간 없음 경고) */
  timed: boolean;
}

interface EditorContextValue {
  controller: EditorController;
  config: EditorConfig;
}

const EditorContext = React.createContext<EditorContextValue | null>(null);

export function EditorProvider({ controller, config, children }: { controller: EditorController; config: EditorConfig; children: React.ReactNode }) {
  const { durationMs, timed } = config;
  const value = React.useMemo(() => ({ controller, config: { durationMs, timed } }), [controller, durationMs, timed]);
  return <EditorContext.Provider value={value}>{children}</EditorContext.Provider>;
}

export function useEditor(): EditorContextValue {
  const v = React.useContext(EditorContext);
  if (!v) throw new Error("useEditor must be used inside <EditorProvider>");
  return v;
}
