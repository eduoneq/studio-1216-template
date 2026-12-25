"use client";

import { TranscriptEditorPanel } from "@/components/editor/transcript-editor-panel";
import type { ProjectDTO } from "@/lib/types";

/** S12-F03 전사문 탭 — 전사 수정·저장·시간 정보 */
export function EditorTab({ project }: { project: ProjectDTO }) {
  return <TranscriptEditorPanel project={project} />;
}
