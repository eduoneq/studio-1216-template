/**
 * 전사본 출처 표시 이름 — 문서(내보내기)와 화면(전사 편집기 머리글)이 파일·전사 탭과 같은 이름을 쓰도록 한 곳에서 만든다.
 * 내부 id(`openai`·`demo`)·언어 코드(`ko`) 대신: "Mock Whisper · whisper-1 · 한국어", 데모 전사는 "데모 전사 · 한국어".
 * (순수 모듈 — 브라우저·서버 공용)
 */
import { languageLabel, providerDisplayName, shortModelName } from "@/lib/stt/options";

export interface TranscriptSourceInfo {
  provider: string | null;
  model: string | null;
  language: string | null;
  isDemo: boolean;
}

/** STT 제공자 표시 이름 외에 저장소에 들어올 수 있는 값 */
const EXTRA_PROVIDER_LABELS: Record<string, string> = {
  manual: "직접 입력",
  seed: "예시 데이터",
};

/** STT 제공자 id → 표시 이름 (`openai` 는 서버 STT 의 표시 이름 STT_LABEL) */
export function sttProviderLabel(provider: string | null | undefined, serverLabel?: string | null): string {
  const extra = provider ? EXTRA_PROVIDER_LABELS[provider] : undefined;
  return extra ?? providerDisplayName(provider, { serverLabel });
}

/**
 * ["Mock Whisper", "whisper-1", "한국어"] — 데모 전사의 모델(`demo`)·제공자 id 와 같은 모델 이름은 빼고(“demo · demo” 방지),
 * 언어를 모르면 뺀다.
 */
export function transcriptSourceParts(t: TranscriptSourceInfo, serverLabel?: string | null): string[] {
  const parts = [sttProviderLabel(t.provider, serverLabel)];
  const model = shortModelName(t.model);
  if (model && !t.isDemo && model !== "demo" && model !== t.provider) parts.push(model);
  if (t.language) parts.push(languageLabel(t.language));
  return parts;
}

/** "Mock Whisper · whisper-1 · 한국어" */
export function transcriptSourceLabel(t: TranscriptSourceInfo, serverLabel?: string | null): string {
  return transcriptSourceParts(t, serverLabel).join(" · ");
}
