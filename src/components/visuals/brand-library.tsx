"use client";

import Image from "next/image";
import { SectionTitle } from "@/components/common/page-header";
import { BRAND_COVERS, brandCoverUrl, canonicalCoverKey } from "@/lib/brand";
import type { ProjectDTO } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useSetProjectCover } from "./use-visuals";

/**
 * 브랜드 사진 — Higgsfield 로 미리 만들어 둔 인터뷰 사물 사진 8장(public/brand/covers).
 * 생성 비용 없이 바로 인터뷰 커버로 쓸 수 있다. 고른 사진은 보라 테두리(outline) 하나로 표시한다.
 */
export function BrandLibrary({ project }: { project: ProjectDTO }) {
  const setCover = useSetProjectCover(project.id);
  const pending = setCover.isPending ? setCover.variables : null;
  return (
    <section className="grid grid-cols-1 gap-3" aria-labelledby="brand-library-title">
      <SectionTitle title={<span id="brand-library-title">브랜드 사진</span>} description="비용 없이 바로 인터뷰 커버로 쓸 수 있어요" />
      <div role="radiogroup" aria-labelledby="brand-library-title" className="grid grid-cols-4 gap-2 sm:grid-cols-8">
        {BRAND_COVERS.map((c) => {
          // 담당자가 고른 커버만 '선택됨'(기본으로 배정된 커버는 고른 것이 아니다)
                const selected = !project.coverVisualId && project.coverPreset !== null && canonicalCoverKey(project.coverPreset) === c.key;
          const busy = pending !== null && "coverPreset" in pending && pending.coverPreset === c.key;
          return (
            <button
              key={c.key}
              type="button"
              role="radio"
              aria-checked={selected}
              aria-label={c.label}
              title={c.label}
              disabled={setCover.isPending}
              onClick={() => setCover.mutate({ coverPreset: c.key })}
              data-testid="brand-cover"
              data-key={c.key}
              className={cn(
                "press relative aspect-[4/3] overflow-hidden rounded-lg bg-muted outline-offset-2 transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-wait",
                selected && "outline-2 outline-primary",
                busy && "opacity-60",
              )}
            >
              <Image src={brandCoverUrl(c.key)} alt="" fill sizes="(min-width: 640px) 12vw, 25vw" className="object-cover" />
            </button>
          );
        })}
      </div>
    </section>
  );
}
