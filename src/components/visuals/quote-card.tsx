"use client";

import * as React from "react";
import { LOGO_WORDMARK_SRC } from "@/components/layout/logo";
import { cn } from "@/lib/utils";
import { LogoQuotes } from "@/components/common/logo-quotes";

/**
 * 핵심 발언 카드 (4:5) — 흰 바탕 또는 사진 배경 위에 로고의 큰 따옴표·발언·화자·인터뷰 이름·STUDIO 1216 워드마크.
 * PNG 로 저장되는 결과물이므로 화면 테마와 무관하게 브랜드 색을 고정해 쓴다(글자 #0F172A, 따옴표 #6A38FD).
 * 사진 배경이면 글자 아래에 한 색 반투명 흰 면을 깐다(그라데이션 없음) — 어떤 사진이어도 글자 대비 4.5:1 이상.
 * 글자 크기는 카드 너비 기준(cqw)이라 미리보기와 저장본의 배치가 같다.
 * 데모 정리(데모 AI·데모 전사문 근거)의 발언이면 카드 안에 '데모' 도장을 찍는다 — 저장한 PNG 에도 그대로 남는다(구현 원칙).
 */
export interface QuoteCardProps {
  quote: string;
  speaker: string | null;
  projectTitle: string;
  /** 사진 배경 (같은 출처 — 생성한 배경 /api/visuals/<id>/file 또는 브랜드 사진). 없으면 흰 바탕 */
  backgroundUrl: string | null;
  /** 사진에서 보일 자리 (CSS object-position). 브랜드 사진은 사물이 오른쪽에 있어 오른쪽으로 맞춘다 */
  backgroundPosition?: string;
  /** 데모 정리의 발언 — 카드 안에 '데모' 도장 */
  demo?: boolean;
  /** post = 4:5 게시물(1080×1350) · story = 9:16 스토리·숏폼 표지(1080×1920) */
  format?: "post" | "story";
  className?: string;
}

const INK = "#0F172A";
const MUTED_INK = "#575B5C";
const LINE = "#E2E8F0";
const LOGO_PURPLE = "#6A38FD";
/** 사진 위 글자 면 — 한 색 반투명 흰색 */
const VEIL = "rgba(255, 255, 255, 0.88)";
const DEMO = "#7A3BFF";
/** PNG 로 저장되는 카드·표지 공용 고정 색 (화면 테마와 무관 — DESIGN.md 의 예외, 위 값을 그대로 쓴다) */
export const CARD_INK = INK;
export const CARD_MUTED_INK = MUTED_INK;
export const CARD_VEIL = VEIL;
export const CARD_FONT = '"Pretendard Variable", Pretendard, system-ui, sans-serif';

/** 카드·표지 안 '데모' 도장 — html-to-image 가 이 노드를 그대로 PNG 에 넣는다 */
export function CardDemoStamp({ caption = "데모 데이터로 만든 카드" }: { caption?: string }) {
  return (
    <div
      className="absolute grid justify-items-center leading-none"
      style={{
        right: "6cqw",
        top: "6.5cqw",
        transform: "rotate(-6deg)",
        border: `0.6cqw solid ${DEMO}`,
        borderRadius: "1.6cqw",
        background: "#F2EBFD",
        color: DEMO,
        padding: "1.1cqw 2.8cqw",
      }}
      data-testid="quote-card-demo-stamp"
      data-demo="true"
    >
      <span className="font-semibold" style={{ fontSize: "5.2cqw" }}>
        데모
      </span>
      <span className="font-medium" style={{ marginTop: "0.9cqw", fontSize: "2.1cqw" }}>
        {caption}
      </span>
    </div>
  );
}

/** 카드 아래 줄의 STUDIO 1216 워드마크 (밝은 바탕용 고정 벡터) */
export function CardWordmark({ height = "3.4cqw" }: { height?: string }) {
  // eslint-disable-next-line @next/next/no-img-element -- 고정 벡터 로고 (PNG 에 그대로 들어간다)
  return <img src={LOGO_WORDMARK_SRC} alt="STUDIO 1216" className="shrink-0" style={{ height, width: "auto" }} data-testid="quote-card-wordmark" />;
}

function LogoQuoteMark({ width }: { width: string }) {
  return <LogoQuotes color={LOGO_PURPLE} style={{ width }} data-testid="quote-card-mark" />;
}

function quoteSize(len: number): number {
  if (len <= 36) return 7.2;
  if (len <= 70) return 6.2;
  if (len <= 120) return 5.2;
  if (len <= 190) return 4.4;
  if (len <= 280) return 3.8;
  return 3.3;
}

export const QuoteCard = React.forwardRef<HTMLDivElement, QuoteCardProps>(function QuoteCard({ quote, speaker, projectTitle, backgroundUrl, backgroundPosition, demo = false, format = "post", className }, ref) {
  const text = quote.trim();
  const photo = Boolean(backgroundUrl);
  // 세로판은 같은 너비에 세로가 길어 발언을 조금 더 크게 쓴다
  const size = quoteSize(text.length) * (photo ? 0.92 : 1) * (format === "story" ? 1.12 : 1);
  return (
    <div
      ref={ref}
      className={cn("relative w-full overflow-hidden rounded-xl bg-white [container-type:inline-size]", format === "story" ? "aspect-[9/16]" : "aspect-[4/5]", className)}
      style={{ fontFamily: CARD_FONT, color: INK }}
      data-testid="quote-card-preview"
      data-background={photo ? "photo" : "white"}
      data-format={format}
      data-demo={demo ? "true" : undefined}
    >
      {backgroundUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- html-to-image 로 그대로 PNG 에 넣는다
        <img
          src={backgroundUrl}
          alt=""
          className="absolute inset-0 size-full object-cover"
          style={backgroundPosition ? { objectPosition: backgroundPosition } : undefined}
          loading="eager"
          decoding="sync"
          data-testid="quote-card-photo"
        />
      ) : null}
      <div className="relative flex h-full flex-col" style={{ padding: "7cqw" }}>
        {/* 흰 바탕: 발언 묶음을 위아래 여백 사이(조금 위)에 둔다. 사진: 생성 배경이 비워 둔 위쪽에 둔다 */}
        <div className="min-h-0 overflow-hidden" style={photo ? { background: VEIL, borderRadius: "2.4cqw", padding: "5.5cqw" } : { marginBlock: "auto" }}>
          <LogoQuoteMark width="11cqw" />
          <p
            className="whitespace-pre-line font-semibold [overflow-wrap:anywhere] [word-break:keep-all]"
            style={{ marginTop: "4.5cqw", fontSize: `${size}cqw`, lineHeight: 1.45, letterSpacing: "-0.01em" }}
            data-testid="quote-card-text"
          >
            {text}
          </p>
          {speaker ? (
            <p className="font-medium" style={{ marginTop: "4cqw", fontSize: "3.6cqw", color: MUTED_INK }} data-testid="quote-card-speaker">
              — {speaker}
            </p>
          ) : null}
        </div>
        <div
          className="mt-auto flex items-center justify-between"
          style={
            photo
              ? { gap: "4cqw", marginTop: "auto", background: VEIL, borderRadius: "2.4cqw", padding: "3cqw 4cqw" }
              : { gap: "4cqw", borderTop: `0.25cqw solid ${LINE}`, paddingTop: "4cqw" }
          }
        >
          <p className="min-w-0 font-medium" style={{ fontSize: "3.1cqw", lineHeight: 1.35, color: MUTED_INK }} data-testid="quote-card-project">
            {projectTitle}
          </p>
          {/* 화면 테마와 무관한 밝은 바탕용 워드마크 (PNG 에 그대로 들어간다) */}
          <CardWordmark />
        </div>
      </div>
      {/* 화면 테마와 무관한 고정 색(데모 보라) — html-to-image 가 이 노드를 그대로 PNG 에 넣는다 */}
      {demo ? <CardDemoStamp /> : null}
    </div>
  );
});
