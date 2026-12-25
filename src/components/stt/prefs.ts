import { DEFAULT_BROWSER_MODEL, findBrowserModel } from "@/lib/stt/options";
import type { SttProviderId, SystemStatusDTO } from "@/lib/types";

/**
 * 마지막으로 고른 받아쓰기 설정(브라우저 localStorage) — "다시 시도"·"받아쓰기 시작"이 같은 설정으로 실행되도록.
 * 저장소를 쓸 수 없으면(사생활 보호 모드 등) 조용히 기본값을 쓴다.
 */
export interface SttChoice {
  provider: SttProviderId;
  language: string;
  model?: string | null;
}

const KEY = "studio1216:stt:";

export function loadChoice(scope: string): SttChoice | null {
  try {
    const raw = window.localStorage.getItem(KEY + scope);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<SttChoice>;
    if (v && (v.provider === "openai" || v.provider === "browser" || v.provider === "demo") && typeof v.language === "string") {
      return { provider: v.provider, language: v.language, model: typeof v.model === "string" ? v.model : null };
    }
  } catch {
    /* 무시 */
  }
  return null;
}

export function saveChoice(scope: string, choice: SttChoice): void {
  try {
    window.localStorage.setItem(KEY + scope, JSON.stringify(choice));
  } catch {
    /* 무시 */
  }
}

type ProviderStatus = SystemStatusDTO["stt"]["providers"][number];

/** 데모가 아닌 서버 받아쓰기가 연결돼 있는지 */
export function realServerProvider(status: SystemStatusDTO | undefined): ProviderStatus | undefined {
  return status?.stt.providers.find((p) => p.runsIn === "server" && p.configured && !p.demo);
}

/**
 * 고르지 않고 바로 시작할 때의 설정 — 마지막 선택 → 서버 기본값 → 데모가 아닌 첫 제공자 → 아무 제공자 순.
 * 브라우저 모델은 이 기기에서 돌릴 수 있는 것만(WebGPU 전용 모델은 지원될 때만) 쓴다.
 */
export function resolveStartChoice(
  status: SystemStatusDTO | undefined,
  remembered: SttChoice | null,
  opts: { browserBusy?: boolean; webgpuFp16?: boolean } = {},
): SttChoice | null {
  if (!status) return null;
  const providers = status.stt.providers;
  const usable = (p: ProviderStatus | undefined) => Boolean(p && p.configured && !(p.id === "browser" && opts.browserBusy));
  const byId = (id: SttProviderId | null | undefined) => providers.find((p) => p.id === id);
  const provider: SttProviderId | undefined = usable(byId(remembered?.provider))
    ? remembered!.provider
    : usable(byId(status.stt.defaultProvider))
      ? status.stt.defaultProvider
      : (providers.find((p) => usable(p) && !p.demo)?.id ?? providers.find((p) => usable(p))?.id);
  if (!provider) return null;
  const language = remembered?.language ?? status.stt.language ?? "ko";
  const rememberedModel = remembered?.model ? findBrowserModel(remembered.model) : undefined;
  const model = rememberedModel && (!rememberedModel.requiresWebGPU || opts.webgpuFp16) ? rememberedModel.id : DEFAULT_BROWSER_MODEL;
  return { provider, language, model: provider === "browser" ? model : null };
}
