/**
 * 전사 선택지 (서버·클라이언트 공용 — server-only 아님).
 */

export const STT_LANGUAGES = [
  { value: "ko", label: "한국어" },
  { value: "en", label: "영어" },
  { value: "ja", label: "일본어" },
  { value: "zh", label: "중국어" },
  { value: "auto", label: "자동 감지" },
] as const;

const EXTRA_LANGUAGE_LABELS: Record<string, string> = {
  es: "스페인어",
  fr: "프랑스어",
  de: "독일어",
  vi: "베트남어",
  th: "태국어",
  id: "인도네시아어",
  ru: "러시아어",
  yue: "광둥어",
};

export function languageLabel(code: string | null | undefined): string {
  if (!code) return "언어 미상";
  const found = STT_LANGUAGES.find((l) => l.value === code);
  return found ? found.label : (EXTRA_LANGUAGE_LABELS[code] ?? code);
}

/** "ko", "en", "yue", "auto" 형태만 허용 */
export function isValidLanguage(code: unknown): code is string {
  return typeof code === "string" && (code === "auto" || /^[a-z]{2,3}$/.test(code));
}

/** 브라우저 Whisper(transformers.js) 모델 */
export interface BrowserModelOption {
  id: string;
  label: string;
  description: string;
  /** 대략적인 내려받기 크기(MB) — WASM(q8) 기준, WebGPU 는 괄호 */
  sizeMb: number;
  webgpuSizeMb: number;
  requiresWebGPU?: boolean;
}

export const BROWSER_MODELS: BrowserModelOption[] = [
  { id: "onnx-community/whisper-tiny", label: "Whisper Tiny", description: "가장 빠름 · 정확도 낮음 (확인용)", sizeMb: 41, webgpuSizeMb: 120 },
  { id: "onnx-community/whisper-base", label: "Whisper Base", description: "기본값 · 속도와 정확도 균형", sizeMb: 77, webgpuSizeMb: 206 },
  { id: "onnx-community/whisper-small", label: "Whisper Small", description: "더 정확 · 느림 · 큰 내려받기", sizeMb: 249, webgpuSizeMb: 586 },
  {
    id: "onnx-community/whisper-large-v3-turbo",
    label: "Whisper Large v3 Turbo",
    description: "가장 정확 · WebGPU(그래픽 가속) 필요",
    sizeMb: 1_600,
    webgpuSizeMb: 1_608,
    requiresWebGPU: true,
  },
];

export const DEFAULT_BROWSER_MODEL = "onnx-community/whisper-base";

export function findBrowserModel(id: string | null | undefined): BrowserModelOption | undefined {
  return BROWSER_MODELS.find((m) => m.id === id);
}

/** 표시용 제공자 이름 */
export function providerDisplayName(provider: string | null | undefined, opts: { serverLabel?: string | null } = {}): string {
  switch (provider) {
    case "openai":
      return opts.serverLabel || "서버 Whisper";
    case "browser":
      return "브라우저 Whisper";
    case "demo":
      return "데모 받아쓰기";
    case "seed":
      return "예시 데이터";
    case null:
    case undefined:
    case "":
      return "알 수 없음";
    default:
      return provider;
  }
}

/** "onnx-community/whisper-base" → "whisper-base" */
export function shortModelName(model: string | null | undefined): string | null {
  if (!model) return null;
  const i = model.lastIndexOf("/");
  return i >= 0 ? model.slice(i + 1) : model;
}
