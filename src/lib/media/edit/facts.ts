/**
 * 원고 사실 확인 (순수 모듈, 화면·서버 공용) — 원고에 쓴 숫자·영문 낱말·고유명사 중
 * 전사 줄에서 찾을 수 없는 것을 '확인 필요'로 돌려준다. 결정적 규칙이라 고칠 때마다 화면에서 다시 센다.
 *
 *  - 숫자: 쉼표를 뺀 숫자가 전사 줄의 숫자에 없으면 (단위가 붙어 있으면 함께 보여 준다: 30%, 12월)
 *  - 영문 낱말: 대소문자 구분 없이 전사 줄에 없으면
 *  - 고유명사: 원고를 만든 모델이 적어 낸 이름(facts) 중 띄어쓰기를 빼고 전사 줄에 없으면
 *  - 목록 번호(1. · 1/5)와 데모 안내 줄은 보지 않는다
 */

const NUMBER_RE = /(?<![A-Za-z\d.,])\d[\d,]*(?:\.\d+)?(\s?(?:%|퍼센트|만|억|천|원|명|개|년|월|일|시간|시|분|초|배|곳|번|살|세|kg|km|cm|mm))?/g;
const LATIN_RE = /[A-Za-z][A-Za-z0-9+&'.-]*[A-Za-z0-9]|[A-Za-z]{2,}/g;
const LIST_MARK_RE = /^\s*(?:\d+\/\d+|\d+[.)])\s+/gm;
/** 데모 원고 머리의 안내 줄('[데모] 규칙으로 …') — 우리가 붙인 문장이라 보지 않는다 */
const DEMO_NOTE_RE = /^\s*\[데모\][^\n]*$/gm;

export const MAX_UNCHECKED = 30;

function compact(s: string): string {
  return s.normalize("NFC").replace(/\s+/g, "").toLowerCase();
}

export function sourceFacts(sourceText: string): { numbers: Set<string>; text: string } {
  const numbers = new Set<string>();
  for (const m of sourceText.normalize("NFC").matchAll(/\d[\d,]*(?:\.\d+)?/g)) numbers.add(m[0].replace(/,/g, ""));
  return { numbers, text: compact(sourceText) };
}

/** 확인 필요 낱말 (나온 순서, 중복 없이, 최대 MAX_UNCHECKED 개) */
export function uncheckedFacts(script: string, sourceText: string | ReturnType<typeof sourceFacts>, names: readonly string[] = []): string[] {
  const src = typeof sourceText === "string" ? sourceFacts(sourceText) : sourceText;
  const body = script.normalize("NFC").replace(DEMO_NOTE_RE, "").replace(LIST_MARK_RE, "");
  const found: Array<{ at: number; label: string; key: string }> = [];

  for (const m of body.matchAll(NUMBER_RE)) {
    const digits = m[0].replace(/\s?(?:%|퍼센트|만|억|천|원|명|개|년|월|일|시간|시|분|초|배|곳|번|살|세|kg|km|cm|mm)$/, "").replace(/,/g, "");
    if (!digits || src.numbers.has(digits)) continue;
    found.push({ at: m.index ?? 0, label: m[0].trim(), key: `n:${digits}` });
  }
  for (const m of body.matchAll(LATIN_RE)) {
    const word = m[0].replace(/[.'-]+$/, "");
    if (word.length < 2 || src.text.includes(word.toLowerCase())) continue;
    found.push({ at: m.index ?? 0, label: word, key: `w:${word.toLowerCase()}` });
  }
  for (const name of names) {
    const n = name.normalize("NFC").trim();
    if (!n || src.text.includes(compact(n))) continue;
    const at = body.indexOf(n);
    // 원고에 실제로 쓰지 않은 이름은 보여 주지 않는다
    if (at < 0) continue;
    found.push({ at, label: n, key: `p:${compact(n)}` });
  }

  found.sort((a, b) => a.at - b.at);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const f of found) {
    if (seen.has(f.key)) continue;
    seen.add(f.key);
    out.push(f.label);
    if (out.length >= MAX_UNCHECKED) break;
  }
  return out;
}
