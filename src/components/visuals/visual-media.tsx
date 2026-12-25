"use client";

import * as React from "react";
import { AlertTriangle, Ban, ImageIcon } from "lucide-react";
import { ProcessingVisual } from "@/components/common/processing-visual";
import { cssAspectRatio } from "@/lib/higgsfield/aspect";
import type { VisualParams } from "@/lib/higgsfield/api-types";
import type { VisualDTO } from "@/lib/types";
import { cn } from "@/lib/utils";

export const KIND_LABEL: Record<VisualDTO["kind"], string> = {
  cover: "커버 이미지",
  quote_card: "핵심 발언 카드 배경",
  motion: "모션 클립",
  shortform_cover: "숏폼 표지 배경",
  quote_card_story: "세로 카드 배경",
  article_hero: "기사 대표 이미지",
  shortform_vertical: "세로 숏폼",
};

/** 영상 결과인 종류 */
export function isVideoKind(kind: VisualDTO["kind"]): boolean {
  return kind === "motion" || kind === "shortform_vertical";
}

export function visualParams(v: VisualDTO): VisualParams {
  return (v.params ?? {}) as VisualParams;
}

/** 표시용 화면비 (완성 파일 크기 > 모델에 보낸 비율 > 요청 비율) */
export function visualAspect(v: VisualDTO): string {
  if (v.width && v.height) return `${v.width} / ${v.height}`;
  const p = visualParams(v);
  if (v.kind === "shortform_vertical") return "9 / 16";
  if (v.kind === "motion") {
    const s = p.source;
    if (s?.width && s?.height) return `${s.width} / ${s.height}`;
    return cssAspectRatio(s?.aspectRatio) ?? "16 / 9";
  }
  return cssAspectRatio(p.modelAspectRatio ?? p.aspectRatio) ?? "16 / 9";
}

/**
 * 비주얼 한 장 — 상태에 따라 처리 중(로고 캡슐 막대), 완성 이미지·영상, 실패·취소 표시.
 * 이미지 위에는 아무것도 얹지 않는다 — 단계·설명은 이미지 아래 줄에 둔다.
 * 완성 파일은 항상 이 서버의 사본(/api/visuals/<id>/file)이다.
 */
export function VisualMedia({
  visual,
  posterUrl,
  className,
  fit = "cover",
  controls = true,
  aspect,
}: {
  visual: VisualDTO;
  posterUrl?: string | null;
  className?: string;
  fit?: "cover" | "contain";
  controls?: boolean;
  /** CSS aspect-ratio — 생략하면 비주얼 비율, null 이면 지정하지 않음(부모 크기) */
  aspect?: string | null;
}) {
  const active = visual.status === "queued" || visual.status === "processing";
  const fitClass = fit === "contain" ? "object-contain" : "object-cover";
  const ratio = aspect === undefined ? visualAspect(visual) : aspect;
  return (
    <div className={cn("relative overflow-hidden bg-muted", className)} style={ratio ? { aspectRatio: ratio } : undefined}>
      {visual.status === "completed" && visual.outputUrl ? (
        isVideoKind(visual.kind) ? (
          <video
            src={visual.outputUrl}
            poster={posterUrl ?? undefined}
            className={cn("size-full", fitClass)}
            controls={controls}
            muted
            loop
            playsInline
            preload="metadata"
            aria-label={`${KIND_LABEL[visual.kind]} 미리보기`}
            data-testid="visual-video"
          />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element -- 이 서버에 저장된 생성 결과 (최적화 대상 아님)
          <img src={visual.outputUrl} alt={`${KIND_LABEL[visual.kind]}: ${visual.prompt.slice(0, 120)}`} className={cn("size-full", fitClass)} loading="lazy" data-testid="visual-image" />
        )
      ) : active ? (
        <ProcessingVisual className="absolute inset-0 rounded-none" label={visual.job?.stage ?? (visual.status === "queued" ? "대기 중" : "만드는 중")} />
      ) : (
        <div className="flex size-full flex-col items-center justify-center gap-1.5 p-4 text-center text-muted-foreground">
          {visual.status === "failed" ? (
            <AlertTriangle className="size-6 stroke-[1.75] text-destructive" aria-hidden />
          ) : visual.status === "canceled" ? (
            <Ban className="size-6 stroke-[1.75]" aria-hidden />
          ) : (
            <ImageIcon className="size-6 stroke-[1.75]" aria-hidden />
          )}
          <span className="text-xs">{visual.status === "failed" ? "만들지 못함" : visual.status === "canceled" ? "취소됨" : "결과 없음"}</span>
        </div>
      )}
    </div>
  );
}
