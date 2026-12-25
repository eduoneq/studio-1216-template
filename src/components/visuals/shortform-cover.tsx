"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { CARD_FONT, CARD_INK, CARD_MUTED_INK, CARD_VEIL, CardDemoStamp, CardWordmark } from "./quote-card";

/**
 * 숏폼 표지 (9:16, PNG 1080×1920) — 배경(생성 사진·채널 사진·브랜드 사진·흰 바탕) 위에 채널 이름 · 숏폼 제목 · STUDIO 1216 워드마크.
 * 핵심 발언 카드와 같은 규칙: PNG 로 저장되므로 색은 카드 고정 색, 사진 위 글자 아래에는 한 색 반투명 흰 면(그라데이션 없음),
 * 글자 크기는 표지 너비 기준(cqw)이라 미리보기와 저장본의 배치가 같다. 데모 출처면 '데모' 도장이 PNG 에도 남는다.
 */
export interface ShortformCoverProps {
  title: string;
  channelName: string | null;
  backgroundUrl: string | null;
  backgroundPosition?: string;
  /** 사진을 불러오지 못하면 대신 쓸 주소 (채널 사진 → 기존 브랜드 사진) */
  fallbackUrl?: string | null;
  demo?: boolean;
  className?: string;
}

function titleSize(len: number): number {
  if (len <= 14) return 10.5;
  if (len <= 24) return 9;
  if (len <= 40) return 7.6;
  if (len <= 64) return 6.4;
  return 5.4;
}

export const ShortformCover = React.forwardRef<HTMLDivElement, ShortformCoverProps>(function ShortformCover({ title, channelName, backgroundUrl, backgroundPosition, fallbackUrl, demo = false, className }, ref) {
  const text = title.trim();
  const [src, setSrc] = React.useState(backgroundUrl);
  React.useEffect(() => setSrc(backgroundUrl), [backgroundUrl]);
  const photo = Boolean(src);
  return (
    <div
      ref={ref}
      className={cn("relative aspect-[9/16] w-full overflow-hidden rounded-xl bg-white [container-type:inline-size]", className)}
      style={{ fontFamily: CARD_FONT, color: CARD_INK }}
      data-testid="shortform-cover-preview"
      data-background={photo ? "photo" : "white"}
      data-demo={demo ? "true" : undefined}
    >
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element -- html-to-image 로 그대로 PNG 에 넣는다
        <img
          src={src}
          alt=""
          className="absolute inset-0 size-full object-cover"
          style={backgroundPosition ? { objectPosition: backgroundPosition } : undefined}
          loading="eager"
          decoding="sync"
          onError={() => {
            if (fallbackUrl && src !== fallbackUrl) setSrc(fallbackUrl);
          }}
          data-testid="shortform-cover-photo"
        />
      ) : null}
      <div className="relative flex h-full flex-col" style={{ padding: "7cqw", paddingTop: demo ? "22cqw" : "9cqw" }}>
        <div className="min-h-0 overflow-hidden" style={photo ? { background: CARD_VEIL, borderRadius: "2.4cqw", padding: "6cqw" } : { paddingInline: "1cqw" }}>
          {channelName ? (
            <p className="font-medium" style={{ fontSize: "4.2cqw", color: CARD_MUTED_INK, letterSpacing: "-0.005em" }} data-testid="shortform-cover-channel">
              {channelName}
            </p>
          ) : null}
          <p
            className="whitespace-pre-line font-semibold [overflow-wrap:anywhere] [word-break:keep-all] [text-wrap:balance]"
            style={{ marginTop: channelName ? "3.5cqw" : 0, fontSize: `${titleSize(text.length)}cqw`, lineHeight: 1.28, letterSpacing: "-0.02em" }}
            data-testid="shortform-cover-title"
          >
            {text}
          </p>
        </div>
        <div className="mt-auto flex items-center justify-end" style={photo ? { background: CARD_VEIL, borderRadius: "2.4cqw", padding: "3cqw 4cqw", marginLeft: "auto" } : { paddingInline: "1cqw" }}>
          <CardWordmark height="4cqw" />
        </div>
      </div>
      {demo ? <CardDemoStamp caption="데모 데이터로 만든 표지" /> : null}
    </div>
  );
});
