"use client";

import { toPng } from "html-to-image";

/**
 * 핵심 발언 카드 → PNG (html-to-image).
 * Pretendard 는 글자 범위별(unicode-range) 수십 개 파일로 나뉘어 있어, 카드에 실제로 쓰인 글자가 속한
 * 글꼴 조각만 골라 data URL 로 넣는다 (전부 넣으면 수 MB). 실패하면 시스템 글꼴로라도 저장한다.
 */

function parseUnicodeRange(value: string): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (const raw of value.split(",")) {
    const t = raw.trim().replace(/^u\+/i, "");
    if (!t) continue;
    if (t.includes("?")) {
      out.push([Number.parseInt(t.replace(/\?/g, "0"), 16), Number.parseInt(t.replace(/\?/g, "F"), 16)]);
    } else if (t.includes("-")) {
      const [a, b] = t.split("-");
      out.push([Number.parseInt(a!, 16), Number.parseInt(b!.replace(/^u\+/i, ""), 16)]);
    } else {
      const n = Number.parseInt(t, 16);
      out.push([n, n]);
    }
  }
  return out.filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b));
}

function collectFontFaces(rules: CSSRuleList, out: CSSFontFaceRule[]): void {
  for (const rule of Array.from(rules)) {
    if (rule instanceof CSSFontFaceRule) out.push(rule);
    else if ("cssRules" in rule && (rule as CSSGroupingRule).cssRules) collectFontFaces((rule as CSSGroupingRule).cssRules, out);
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

const fontCache = new Map<string, Promise<string>>();

async function embedFontCss(node: HTMLElement, family = "Pretendard"): Promise<string> {
  const codepoints = new Set<number>();
  for (const ch of node.textContent ?? "") codepoints.add(ch.codePointAt(0)!);
  const faces: CSSFontFaceRule[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      collectFontFaces(sheet.cssRules, faces);
    } catch {
      // 다른 출처 스타일시트는 읽을 수 없다
    }
  }
  const needed = faces.filter((f) => {
    if (!f.style.getPropertyValue("font-family").includes(family)) return false;
    const range = f.style.getPropertyValue("unicode-range");
    if (!range) return true;
    const ranges = parseUnicodeRange(range);
    for (const cp of codepoints) if (ranges.some(([a, b]) => cp >= a && cp <= b)) return true;
    return false;
  });
  const css = await Promise.all(
    needed.map(async (f) => {
      const src = f.style.getPropertyValue("src");
      const m = /url\(\s*["']?([^"')]+)["']?\s*\)/.exec(src);
      if (!m) return "";
      const url = new URL(m[1]!, f.parentStyleSheet?.href ?? document.baseURI).href;
      let data = fontCache.get(url);
      if (!data) {
        data = fetch(url, { credentials: "same-origin" }).then(async (res) => {
          if (!res.ok) throw new Error(`font ${res.status}`);
          return blobToDataUrl(await res.blob());
        });
        fontCache.set(url, data);
      }
      const dataUrl = await data;
      return f.cssText.replace(m[0], `url("${dataUrl}")`);
    }),
  );
  return css.filter(Boolean).join("\n");
}

/**
 * 노드를 정확한 픽셀 크기(기본 1080×1350 — 4:5 카드)의 PNG 로 저장.
 * 소수 배율(pixelRatio)은 캔버스 크기가 1px 씩 어긋날 수 있어, 캔버스 크기를 직접 지정한다(SVG 는 그 크기로 다시 그려져 선명하다).
 */
export async function saveNodeAsPng(node: HTMLElement, fileName: string, opts: { width?: number; height?: number; backgroundColor?: string } = {}): Promise<void> {
  const width = opts.width ?? 1080;
  const height = opts.height ?? Math.round((width * node.clientHeight) / Math.max(1, node.clientWidth));
  let fontEmbedCSS: string | undefined;
  try {
    fontEmbedCSS = await embedFontCss(node);
  } catch (err) {
    console.warn("[quote-card] font embed failed — 시스템 글꼴로 저장합니다.", err);
    fontEmbedCSS = "";
  }
  const dataUrl = await toPng(node, {
    pixelRatio: 1,
    canvasWidth: width,
    canvasHeight: height,
    fontEmbedCSS,
    backgroundColor: opts.backgroundColor,
    cacheBust: false,
    // 화면 미리보기의 둥근 모서리·그림자는 저장본에 넣지 않는다 (게시용 사각 카드)
    style: { borderRadius: "0", boxShadow: "none" },
  });
  // 큰 data: URL 은 브라우저가 파일 이름(download 속성)을 무시하는 경우가 있어 Blob URL 로 내려받는다
  const blob = await (await fetch(dataUrl)).blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.rel = "noopener";
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 30_000);
}

/** 파일 이름에 쓸 수 없는 문자 정리 */
export function safeFileName(name: string, fallback = "스튜디오1216"): string {
  const n = name
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_")
    .trim()
    .slice(0, 60);
  return n || fallback;
}
