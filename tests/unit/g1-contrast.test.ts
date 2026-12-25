import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * contrast-tokens — globals.css 의 색 토큰이 글자 대비 WCAG AA(4.5:1)를 지키는지.
 * 실제로 함께 쓰이는 조합(버튼 글자/채움, 보조 글자/바탕, 배지 글자/연한 바탕)을 밝은·어두운 화면 모두 확인한다.
 */

const css = fs.readFileSync(path.resolve("src/app/globals.css"), "utf8");

function rawBlock(selector: ":root" | ".dark"): Record<string, string> {
  const out: Record<string, string> = {};
  let from = 0;
  const marker = `${selector} {`;
  while (from < css.length) {
    const start = css.indexOf(marker, from);
    if (start < 0) break;
    const body = css.slice(start, css.indexOf("}", start));
    for (const m of body.matchAll(/--([\w-]+):\s*([^;]+);/g)) out[m[1]!] = m[2]!.trim();
    from = start + marker.length;
  }
  return out;
}

function resolveHex(raw: Record<string, string>, name: string, seen = new Set<string>()): string {
  const value = raw[name];
  if (!value) throw new Error(`missing --${name}`);
  if (value.startsWith("#")) return value.toLowerCase();
  const ref = /var\(--([\w-]+)\)/.exec(value);
  if (!ref) throw new Error(`--${name} is not a color: ${value}`);
  if (seen.has(name)) throw new Error(`cycle at --${name}`);
  seen.add(name);
  return resolveHex(raw, ref[1]!, seen);
}

function tokens(selector: ":root" | ".dark"): Record<string, string> {
  const raw = selector === ".dark" ? { ...rawBlock(":root"), ...rawBlock(".dark") } : rawBlock(":root");
  const out: Record<string, string> = {};
  for (const name of Object.keys(raw)) out[name] = resolveHex(raw, name);
  return out;
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

/** [글자 토큰, 바탕 토큰] */
const TEXT_PAIRS: Array<[string, string]> = [
  ["primary-foreground", "primary"],
  ["primary-foreground", "primary-hover"],
  ["destructive-foreground", "destructive"],
  ["success-foreground", "success"],
  ["foreground", "background"],
  ["muted-foreground", "background"],
  ["muted-foreground", "card"],
  ["muted-foreground", "muted"],
  ["subtle-foreground", "background"],
  ["subtle-foreground", "card"],
  ["subtle-foreground", "muted"],
  ["subtle-foreground", "sidebar"],
  ["primary", "background"],
  ["primary", "card"],
  ["secondary-foreground", "secondary"],
  ["success", "success-soft"],
  ["success", "card"],
  ["warning", "warning-soft"],
  ["warning", "card"],
  ["destructive", "destructive-soft"],
  ["destructive", "card"],
  ["demo", "demo-soft"],
];

/** 어두운 화면에서는 파랑 글자(링크·강조)가 더 진한 바탕들 위에도 놓인다 */
const DARK_ONLY: Array<[string, string]> = [
  ["primary", "popover"],
  ["primary", "muted"],
  ["primary", "secondary"],
  ["primary", "sidebar"],
  ["subtle-foreground", "popover"],
  ["subtle-foreground", "secondary"],
];

describe("contrast-tokens WCAG AA (4.5:1)", () => {
  for (const [theme, pairs] of [
    [":root", TEXT_PAIRS],
    [".dark", [...TEXT_PAIRS, ...DARK_ONLY]],
  ] as const) {
    it(`${theme === ":root" ? "밝은" : "어두운"} 화면`, () => {
      const t = tokens(theme);
      const failures: string[] = [];
      for (const [fg, bg] of pairs) {
        expect(t[fg], `${theme} --${fg}`).toBeDefined();
        expect(t[bg], `${theme} --${bg}`).toBeDefined();
        const r = contrast(t[fg]!, t[bg]!);
        if (r < 4.5) failures.push(`--${fg} on --${bg}: ${r.toFixed(2)}:1`);
      }
      expect(failures).toEqual([]);
    });
  }
});
