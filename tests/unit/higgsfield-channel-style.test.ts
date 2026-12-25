import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CHANNEL_PHOTO_KEYS, CHANNEL_STYLES, channelPhoto, channelStyleFor } from "@/lib/higgsfield/channel-style";
import { BRAND_COVERS } from "@/lib/brand";

/** 채널 스타일 — 하고잡·북톡·우리집인테리어. 채널 사진이 없으면 기존 브랜드 사진으로 대체 */

const PUBLIC = path.resolve(process.cwd(), "public");
const HANGUL = /[ᄀ-ᇿ㄰-㆏가-힯]/;

describe("channelStyleFor", () => {
  it("슬러그·이름·별칭으로 찾고, 띄어쓰기·대소문자·자모 분리(NFD)는 무시한다", () => {
    expect(channelStyleFor("booktalk")?.slug).toBe("booktalk");
    expect(channelStyleFor("북톡")?.slug).toBe("booktalk");
    expect(channelStyleFor(" 북 톡 ")?.slug).toBe("booktalk");
    expect(channelStyleFor("BookTalk")?.slug).toBe("booktalk");
    expect(channelStyleFor("하고잡".normalize("NFD"))?.slug).toBe("hagojob");
    expect(channelStyleFor("우리집 인테리어")?.slug).toBe("woorijip");
    expect(channelStyleFor("우리집인테리어")?.slug).toBe("woorijip");
  });

  it("모르는 채널·빈 값은 null (채널 꼬리 없이 기본 스타일)", () => {
    expect(channelStyleFor("다른채널")).toBeNull();
    expect(channelStyleFor("")).toBeNull();
    expect(channelStyleFor("   ")).toBeNull();
    expect(channelStyleFor(null)).toBeNull();
    expect(channelStyleFor(undefined)).toBeNull();
  });

  it("소품 문장은 영어이고 보라 소품은 하나만", () => {
    for (const c of CHANNEL_STYLES) {
      expect(c.props).not.toMatch(HANGUL);
      expect(c.props).toMatch(/only (one of them|the \w+) in matte violet/);
    }
  });
});

describe("channelPhoto", () => {
  it("채널 사진이 있으면 /brand/channels, 파일이 실제로 있다", () => {
    for (const c of CHANNEL_STYLES) {
      for (const size of ["md", "lg"] as const) {
        const p = channelPhoto(c, size);
        expect(p.fallback).toBe(false);
        expect(p.url).toBe(`/brand/channels/${c.photoKey}-${size}.webp`);
        expect(fs.statSync(path.join(PUBLIC, p.url)).size).toBeGreaterThan(1000);
        expect(fs.statSync(path.join(PUBLIC, p.fallbackUrl)).size).toBeGreaterThan(1000);
      }
    }
    expect([...CHANNEL_PHOTO_KEYS].sort()).toEqual(CHANNEL_STYLES.map((c) => c.photoKey).sort());
  });

  it("채널 사진이 없으면 기존 8장 중 지정한 사진으로 대체한다", () => {
    const keys = new Set(BRAND_COVERS.map((c) => c.key));
    for (const c of CHANNEL_STYLES) {
      expect(keys.has(c.fallbackCoverKey)).toBe(true);
      const p = channelPhoto(c, "lg", new Set());
      expect(p.fallback).toBe(true);
      expect(p.url).toBe(`/brand/covers/${c.fallbackCoverKey}-lg.webp`);
      expect(p.url).toBe(p.fallbackUrl);
      expect(fs.existsSync(path.join(PUBLIC, p.url))).toBe(true);
    }
  });
});
