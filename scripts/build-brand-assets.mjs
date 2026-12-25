#!/usr/bin/env node
/**
 * 브랜드 비주얼 빌드 — 사용자의 Higgsfield 생성물(이미지·영상)을 웹용으로 최적화해 public/brand 에 둔다.
 *
 *   node scripts/build-brand-assets.mjs [--src <원본 폴더>]
 *
 * 원본은 Higgsfield CDN 에서 내려받는다(Higgsfield 출력 URL 은 계정 기록에 남아 있는 동안 유효).
 * --src 를 주면 해당 폴더의 같은 파일명을 우선 사용한다.
 * 필요: ffmpeg (libwebp, libx264, libvpx-vp9)
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const OUT = path.join(ROOT, "public", "brand");
const CDN = "https://d8j0ntlcm91z4.cloudfront.net/user_3GXjLq789ePaXVnVC9PxJ7jYKwD";

/**
 * key → Higgsfield 생성물 (모델 · 원본 파일 · 생성 프롬프트).
 * 2026-11 보라 브랜드: 인터뷰 스튜디오 사물 한 가지 + 보라(#7A3BFF) 한 점, 연한 회색 스튜디오 배경, 글자 없음.
 */
const IMAGES = {
  "mic": { file: "hf_20261124_230248_5d76cc2b-5d72-44e0-b42f-a3e7709aa52b.png", model: "gpt_image_2_6", label: "마이크와 원고", prompt: "A single studio podcast microphone on a short black desk stand, wearing a matte violet foam windscreen in the exact color #7A3BFF, beside two loosely stacked printed interview script pages with light pencil marks. Setting: a plain, very light warm-grey tabletop meeting a plain wall of the same tone (#F5F5F5), nothing else in the room. Light: soft overcast daylight from a window on the left, gentle natural contact shadows, matte materials, true colors, no glow. Style: calm cinematic product photograph, shallow depth of field, 50mm lens, eye level slightly above the table. Composition: the microphone and pages sit in the right third of the frame, the left two thirds are calm empty wall and table. Exclusions: no text, no letters, no numbers, no logos, no user interface, no watermark, no people, no neon, no gradients, no lens flare." },
  "headphones": { file: "hf_20261124_230823_b56b61cb-2790-4434-b78e-bb21fc7e5fae.png", model: "gpt_image_2_6", label: "헤드폰", prompt: "A single pair of closed-back studio headphones with matte violet ear cushions in the exact color #7A3BFF, resting on a closed plain grey notebook. Setting: a plain, very light warm-grey tabletop meeting a plain wall of the same tone (#F5F5F5), nothing else in the room. Light: soft overcast daylight from a window on the left, gentle natural contact shadows, matte materials, true colors, no glow. Style: calm cinematic product photograph, shallow depth of field, 50mm lens, eye level slightly above the table. Composition: the headphones sit in the right third of the frame, the left two thirds are calm empty wall and table. Exclusions: no text, no letters, no numbers, no logos, no user interface, no watermark, no people, no neon, no gradients, no lens flare." },
  "script": { file: "hf_20261124_230823_0f3c35e4-0aac-4cef-9d4d-912af7feab00.png", model: "gpt_image_2_6", label: "원고 묶음", prompt: "A short neat stack of printed interview script pages held together by one matte violet binder clip in the exact color #7A3BFF, with a plain graphite pencil lying beside it. The printed lines are tiny and unreadable. Setting: a plain, very light warm-grey tabletop meeting a plain wall of the same tone (#F5F5F5), nothing else in the room. Light: soft overcast daylight from a window on the left, gentle natural contact shadows, matte materials, true colors, no glow. Style: calm cinematic product photograph, shallow depth of field, 50mm lens, seen slightly from above. Composition: the stack sits in the right third of the frame, the left two thirds are calm empty table and wall. Exclusions: no readable text, no letters, no numbers, no logos, no user interface, no watermark, no people, no neon, no gradients, no lens flare." },
  "recorder": { file: "hf_20261124_230823_618be8a1-9875-495c-a9e1-46b5ac56ac79.png", model: "gpt_image_2_6", label: "녹음기", prompt: "A single compact handheld audio field recorder in matte black, standing upright on its small tripod, with a violet fabric wrist strap in the exact color #7A3BFF draped on the table. Setting: a plain, very light warm-grey tabletop meeting a plain wall of the same tone (#F5F5F5), nothing else in the room. Light: soft overcast daylight from a window on the left, gentle natural contact shadows, matte materials, true colors, no glow, the small screen of the recorder is switched off. Style: calm cinematic product photograph, shallow depth of field, 50mm lens, eye level slightly above the table. Composition: the recorder sits in the right third of the frame, the left two thirds are calm empty wall and table. Exclusions: no text, no letters, no numbers, no logos, no brand marks, no user interface, no watermark, no people, no neon, no gradients, no lens flare." },
  "quotes": { file: "hf_20261124_230821_078e69b1-3403-4d33-9a27-07c4b4e343dc.png", model: "gpt_image_2_6", label: "따옴표", prompt: "Two chunky hand-cut shapes of thick matte violet card stock in the exact color #7A3BFF, each shaped like a large curved comma, standing side by side on edge like a pair of opening quotation marks, casting soft shadows. Setting: a plain, very light warm-grey tabletop meeting a plain wall of the same tone (#F5F5F5), nothing else in the room. Light: soft overcast daylight from a window on the left, gentle natural contact shadows, paper fibre visible up close, true colors, no glow. Style: calm cinematic still life photograph, shallow depth of field, 50mm lens, eye level. Composition: the two shapes sit in the right third of the frame, the left two thirds are calm empty wall and table. Exclusions: no text, no letters, no numbers, no logos, no user interface, no watermark, no people, no neon, no gradients, no lens flare." },
  "chairs": { file: "hf_20261124_230822_392b2adb-297e-461d-8709-9806ea0b2361.png", model: "gpt_image_2_6", label: "마주 앉은 의자", prompt: "Two simple wooden chairs facing each other across a small round side table in a bright, empty studio room, one chair has a violet upholstered seat in the exact color #7A3BFF and the other a light grey seat, a single glass of water on the table. Setting: plain light warm-grey walls and floor of the same tone (#F5F5F5), nothing else in the room. Light: soft overcast daylight from a large window on the left, gentle natural shadows, matte materials, true colors, no glow. Style: calm cinematic interior photograph, 35mm lens, eye level. Composition: the chairs and table sit in the right half of the frame, the left half is calm empty wall and floor. Exclusions: no text, no letters, no numbers, no logos, no user interface, no watermark, no people, no plants, no neon, no gradients, no lens flare." },
  "mugs": { file: "hf_20261124_230822_c66cda28-6faa-4935-9baa-f31acafaf9ea.png", model: "gpt_image_2_6", label: "두 잔", prompt: "Two ceramic mugs on a table as if two people just sat down to talk, one mug glazed matte violet in the exact color #7A3BFF and one plain white, with a slim black smartphone lying face down between them. Setting: a plain, very light warm-grey tabletop meeting a plain wall of the same tone (#F5F5F5), nothing else in the room. Light: soft overcast daylight from a window on the left, gentle natural contact shadows, matte materials, true colors, no glow, no steam. Style: calm cinematic still life photograph, shallow depth of field, 50mm lens, eye level slightly above the table. Composition: the mugs sit in the right third of the frame, the left two thirds are calm empty wall and table. Exclusions: no text, no letters, no numbers, no logos, no user interface, no watermark, no people, no neon, no gradients, no lens flare." },
  "pencil": { file: "hf_20261124_230822_61f442a6-d6af-40ab-8417-24fe52edc463.png", model: "gpt_image_2_6", label: "교정 연필", prompt: "A single printed transcript page lying flat on a table with a few short violet pencil underlines in the exact color #7A3BFF, and a violet pencil resting diagonally across the page. The printed lines are tiny and unreadable. Setting: a plain, very light warm-grey tabletop (#F5F5F5), nothing else on it. Light: soft overcast daylight from the left, gentle natural contact shadows, matte paper, true colors, no glow. Style: calm cinematic still life photograph seen from above at a slight angle, 50mm lens, shallow depth of field. Composition: the page and pencil occupy the right half of the frame, the left half is calm empty table. Exclusions: no readable text, no letters, no numbers, no logos, no user interface, no watermark, no people, no hands, no neon, no gradients, no lens flare." },
};

/** 화면 한 곳에만 쓰는 단독 이미지 (로그인 세로 패널) — 2:3 생성 후 2K 업스케일 */
const SINGLES = {
  "login-portrait": {
    file: "hf_20261125_025520_ff73e684-716f-4d8c-8e0f-beb6d77871e4.png",
    model: "gpt_image_2_6 (2:3) + bytedance_image_upscale (2k)",
    width: 1280,
    prompt:
      "A single studio podcast microphone on a short black desk stand, wearing a matte violet foam windscreen in the exact color #7A3BFF, beside two loosely stacked printed interview script pages with light pencil marks. Setting: a plain, very light warm-grey tabletop meeting a plain wall of the same tone (#F5F5F5), nothing else in the room. Light: soft overcast daylight from a window on the left, gentle natural contact shadows, matte materials, true colors, no glow. Style: calm cinematic product photograph, shallow depth of field, 50mm lens, eye level slightly above the table. Composition: vertical portrait frame, the microphone and pages sit in the lower middle of the frame, the upper half is calm empty wall. Exclusions: no text, no letters, no numbers, no logos, no user interface, no watermark, no people, no neon, no gradients, no lens flare.",
  },
};

/** 그린스크린 기기 목업 (README·소개 이미지 합성용) */
const MOCKUPS = {
  "laptop-greenscreen": { file: "hf_20261026_144602_b13760ba-5d3e-47b5-be65-0356164eaa84.png", model: "nano_banana_2" },
  "tablet-greenscreen": { file: "hf_20261026_144603_8fd41244-7d3d-45bd-b98b-aefeb50d0c0f.png", model: "nano_banana_2" },
};

/** 장식 영상은 쓰지 않는다(처리 중 표시는 코드로 그린 캡슐 막대) */
const VIDEOS = {};

const args = process.argv.slice(2);
const srcIdx = args.indexOf("--src");
const SRC = srcIdx >= 0 ? path.resolve(args[srcIdx + 1]) : null;
const CACHE = path.join(ROOT, ".brand-cache");

async function source(file) {
  if (SRC && fs.existsSync(path.join(SRC, file))) return path.join(SRC, file);
  fs.mkdirSync(CACHE, { recursive: true });
  const cached = path.join(CACHE, file);
  if (fs.existsSync(cached)) return cached;
  const res = await fetch(`${CDN}/${file}`);
  if (!res.ok) throw new Error(`download failed ${res.status}: ${file}`);
  fs.writeFileSync(cached, Buffer.from(await res.arrayBuffer()));
  return cached;
}

function ff(argv) {
  execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...argv], { stdio: "inherit" });
}

const manifest = { generatedBy: "Higgsfield", images: {}, singles: {}, mockups: {}, videos: {} };

fs.mkdirSync(path.join(OUT, "covers"), { recursive: true });
const MOCK_OUT = path.join(ROOT, "docs", "assets", "mockups");
fs.mkdirSync(MOCK_OUT, { recursive: true });
fs.mkdirSync(path.join(OUT, "video"), { recursive: true });

/** WebP 인코더: cwebp 가 있으면 그것, 없으면 ffmpeg(libwebp) */
function hasCwebp() {
  try {
    execFileSync("cwebp", ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}
const CWEBP = hasCwebp();

function toWebp(src, out, width, quality) {
  if (CWEBP) execFileSync("cwebp", ["-quiet", "-q", String(quality), "-m", "6", "-resize", String(width), "0", src, "-o", out], { stdio: "inherit" });
  else ff(["-i", src, "-vf", `scale='min(${width},iw)':-2:flags=lanczos`, "-c:v", "libwebp", "-quality", String(quality), "-compression_level", "6", out]);
}

for (const [key, { file, model, prompt }] of Object.entries(IMAGES)) {
  const src = await source(file);
  for (const [size, w, q] of [
    ["md", 720, 80],
    ["lg", 1600, 82],
  ]) {
    toWebp(src, path.join(OUT, "covers", `${key}-${size}.webp`), w, q);
  }
  manifest.images[key] = { model, source: file, prompt };
  console.log("image", key);
}

for (const [key, { file, model, width, prompt }] of Object.entries(SINGLES)) {
  const src = await source(file);
  toWebp(src, path.join(OUT, `${key}.webp`), width, 82);
  manifest.singles[key] = { model, source: file, prompt };
  console.log("single", key);
}

for (const [key, { file, model }] of Object.entries(MOCKUPS)) {
  const src = await source(file);
  // 크로마키 합성을 위해 무손실 PNG(축소)로 저장
  toWebp(src, path.join(MOCK_OUT, `${key}.webp`), 1600, 92);
  manifest.mockups[key] = { model, source: file };
  console.log("mockup", key);
}

for (const [key, { file, model, width }] of Object.entries(VIDEOS)) {
  const src = await source(file);
  const vf = `scale=${width}:-2:flags=lanczos,fps=24`;
  ff(["-i", src, "-an", "-vf", vf, "-c:v", "libx264", "-preset", "slow", "-crf", "27", "-pix_fmt", "yuv420p", "-movflags", "+faststart", path.join(OUT, "video", `${key}.mp4`)]);
  ff(["-i", src, "-an", "-vf", vf, "-c:v", "libvpx-vp9", "-b:v", "0", "-crf", "40", "-row-mt", "1", path.join(OUT, "video", `${key}.webm`)]);
  manifest.videos[key] = { model, source: file };
  console.log("video", key);
}

fs.writeFileSync(path.join(OUT, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log("done →", path.relative(ROOT, OUT));
