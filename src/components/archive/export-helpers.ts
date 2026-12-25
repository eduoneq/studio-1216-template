/**
 * 내보내기 화면(자주 쓰는 형식 · 다른 형식)이 같이 쓰는 규칙.
 * 어떤 녹음을 쓸지, 데모·다시 만들기 권장 안내를 보일지 — 문서 안 표시와 같은 기준이다.
 */
import type { ExportAvailability } from "@/lib/exports/catalog";
import type { ExportScope } from "@/lib/types";

/** 녹음 선택값: 모든 녹음을 한 문서로 */
export const ALL_MEDIA = "all";

/**
 * 실제로 쓸 녹음 — 고른 녹음이 목록에 없거나(삭제됨) 자막인데 '모든 녹음'이면 첫 녹음(자막은 문장 시간이 있는 녹음 우선)
 */
export function pickMedia(choice: string, a: ExportAvailability, opts: { canAll: boolean; subtitle: boolean }): string {
  if (choice === ALL_MEDIA && opts.canAll) return ALL_MEDIA;
  const found = a.transcripts.find((t) => t.mediaId === choice);
  if (found) return found.mediaId;
  const fallback = opts.subtitle ? (a.transcripts.find((t) => t.hasTimestamps) ?? a.transcripts[0]) : a.transcripts[0];
  return fallback?.mediaId ?? "";
}

/** 이 선택으로 만든 파일에 데모 결과가 들어가는지 (파일 이름·문서에도 '데모'가 붙는다) */
export function exportHasDemo(scope: ExportScope, a: ExportAvailability, sel: { media: string; includeTranscript: boolean }): boolean {
  const transcripts = a.transcripts;
  if (scope === "transcript") {
    if (sel.media === ALL_MEDIA) return transcripts.some((t) => t.isDemo);
    return Boolean(transcripts.find((t) => t.mediaId === sel.media)?.isDemo);
  }
  if (scope === "drafts") return Boolean(a.draft?.isDemo);
  if (scope === "qa") return a.qa.demo > 0;
  if (scope === "research") return Boolean(a.research?.isDemo);
  return Boolean(a.draft?.isDemo) || a.qa.demo > 0 || (sel.includeTranscript && transcripts.some((t) => t.isDemo));
}

/** 정리를 만든 뒤 전사문이 바뀌었는지 — 정리·정리 보고서에 '다시 만들기 권장'이 들어간다 */
export function exportIsStale(scope: ExportScope, a: ExportAvailability): boolean {
  return (scope === "drafts" || scope === "report") && Boolean(a.draft?.hasContent && a.draft.stale);
}
