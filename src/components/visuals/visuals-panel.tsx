"use client";

/**
 * Higgsfield 비주얼 (커버·핵심 발언 카드·숏폼 표지·기사 대표 이미지·모션·세로 숏폼) — 인터뷰 작업공간 '내보내기' 탭 아래 접힘 섹션.
 * 후속 '다매체 발행' 단계에 쓸 이미지·영상을 미리 만드는 선택 기능이다.
 * 연결(API 키)이 있으면 실제로 Higgsfield 를 호출하고, 없으면 '연결 필요' 한 줄과 설정 링크만 보여 준다(가짜 결과 없음).
 */
import * as React from "react";
import Link from "next/link";
import { ChevronDown, Clapperboard, ImageIcon, Newspaper, Quote, RectangleVertical, Smartphone } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton, Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/controls";
import { ErrorNotice } from "@/components/common/status";
import { usePrefersReducedMotion } from "@/lib/client/hooks";
import type { ProjectDTO, VisualDTO } from "@/lib/types";
import { cn } from "@/lib/utils";
import { ArticleGenerator } from "./article-generator";
import { BrandLibrary } from "./brand-library";
import { CoverGenerator } from "./cover-generator";
import { MotionGenerator } from "./motion-generator";
import { cardQuoteKey, QuoteCardGenerator, type CardBackgroundChoice, type CardFormat } from "./quote-card-generator";
import { ShortformGenerator } from "./shortform-generator";
import { toErrorInfo, useVisualModels, useVisuals } from "./use-visuals";
import { VerticalGenerator } from "./vertical-generator";
import { VisualGallery } from "./visual-gallery";

type GeneratorTab = "cover" | "quote_card" | "shortform" | "article" | "motion" | "vertical";

const VISUALS_ANCHOR = "#visuals";

function subscribeHash(cb: () => void) {
  window.addEventListener("hashchange", cb);
  return () => window.removeEventListener("hashchange", cb);
}

function readHash() {
  return window.location.hash;
}

/**
 * 내보내기 아래 '비주얼' 섹션. 연결 전에는 '연결 필요' 한 줄 + 설정 보기만,
 * 연결 후에는 접어 두었다가 펼치면 생성기·생성 기록·브랜드 사진이 나온다.
 */
export function VisualsSection({ project, defaultOpen = false }: { project: ProjectDTO; defaultOpen?: boolean }) {
  const models = useVisualModels();
  const reduced = usePrefersReducedMotion();
  const configured = models.data?.configured;
  // 검수 화면의 '비주얼 만들기' 링크(?tab=archive#visuals)로 들어오면 펼쳐서 이 섹션까지 내려 준다
  const hash = React.useSyncExternalStore(subscribeHash, readHash, () => "");
  const fromAnchor = hash === VISUALS_ANCHOR;
  const [openPick, setOpenPick] = React.useState<boolean | null>(null);
  const open = openPick ?? (defaultOpen || fromAnchor);
  const setOpen = (fn: (o: boolean) => boolean) => setOpenPick(fn(open));
  const sectionRef = React.useRef<HTMLElement>(null);

  // 예전 주소(?tab=visuals)나 #visuals 로 들어왔으면 내보내기 아래 비주얼까지 내려 준다 (한 번)
  const scrolled = React.useRef(false);
  const wantScroll = defaultOpen || fromAnchor;
  React.useEffect(() => {
    if (!wantScroll || scrolled.current || configured === undefined) return;
    scrolled.current = true;
    sectionRef.current?.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
  }, [wantScroll, configured, reduced]);

  return (
    <section
      ref={sectionRef}
      id="visuals"
      className="grid scroll-mt-4 grid-cols-1 gap-4 border-t pt-6"
      aria-labelledby="visuals-title"
      data-testid="visuals-panel"
      data-configured={configured === undefined ? "loading" : String(configured)}
    >
      <div className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-1.5">
        <h2 id="visuals-title" className="text-base font-semibold">
          비주얼
        </h2>
        {models.isLoading ? (
          <Skeleton className="h-4 w-56" />
        ) : models.error ? null : configured ? (
          <>
            <p className="min-w-0 text-sm text-muted-foreground">커버·핵심 발언 카드·숏폼 표지·기사 대표 이미지·모션 클립·세로 숏폼</p>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="ml-auto text-muted-foreground hover:text-foreground"
              aria-expanded={open}
              aria-controls="visuals-body"
              onClick={() => setOpen((o) => !o)}
              data-testid="visuals-toggle"
            >
              {open ? "접기" : "펼치기"}
              <ChevronDown className={cn("transition-transform duration-200", open && "rotate-180")} aria-hidden />
            </Button>
          </>
        ) : (
          <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm" data-testid="visuals-not-configured">
            <Badge variant="warning" dot>
              연결 필요
            </Badge>
            <span className="text-muted-foreground">커버·핵심 발언 카드는 연결 후 만들 수 있어요</span>
            <Button asChild variant="link" size="sm" className="h-auto px-0">
              <Link href="/settings">설정 보기</Link>
            </Button>
          </p>
        )}
      </div>

      {models.error ? <ErrorNotice title="비주얼 연결 상태를 불러오지 못했어요" error={toErrorInfo(models.error)} /> : null}

      <div id="visuals-body" hidden={!(configured && open)} className={configured && open ? "enter" : undefined}>
        {configured && open ? <VisualsPanel project={project} /> : null}
      </div>
    </section>
  );
}

/** 연결된 상태의 비주얼 본문 — 생성기(커버·핵심 발언 카드·모션) · 생성 기록 · 브랜드 사진 */
export function VisualsPanel({ project }: { project: ProjectDTO }) {
  const models = useVisualModels();
  const list = useVisuals(project.id);
  const reduced = usePrefersReducedMotion();
  const [tab, setTab] = React.useState<GeneratorTab>("cover");
  const [cardQuoteId, setCardQuoteId] = React.useState<string | null>(null);
  const [cardBackground, setCardBackground] = React.useState<CardBackgroundChoice>(null);
  const [cardFormat, setCardFormat] = React.useState<CardFormat>("post");
  const [shortformBackground, setShortformBackground] = React.useState<CardBackgroundChoice>(null);
  const [motionSourceId, setMotionSourceId] = React.useState<string | null>(null);
  const generatorsRef = React.useRef<HTMLDivElement>(null);

  const configured = Boolean(models.data?.configured);
  const visuals = list.data ?? [];
  const modelList = models.data?.models ?? [];

  const focusGenerator = (next: GeneratorTab) => {
    setTab(next);
    generatorsRef.current?.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
  };
  const useForCard = (v: VisualDTO) => {
    if (v.quoteId) setCardQuoteId(cardQuoteKey(v.sourceKind, v.quoteId));
    setCardFormat(v.kind === "quote_card_story" ? "story" : "post");
    setCardBackground(v.id);
    focusGenerator("quote_card");
  };
  const useForShortform = (v: VisualDTO) => {
    setShortformBackground(v.id);
    focusGenerator("shortform");
  };
  const useForMotion = (v: VisualDTO) => {
    setMotionSourceId(v.id);
    focusGenerator("motion");
  };

  if (models.isLoading) return <Skeleton className="h-80 rounded-xl" />;
  if (!models.data || !configured) return null;

  return (
    <div className="grid grid-cols-1 gap-8">
      <div ref={generatorsRef} className="scroll-mt-4 rounded-xl border bg-card p-4 sm:p-5">
        <Tabs value={tab} onValueChange={(v) => setTab(v as GeneratorTab)} className="grid gap-5">
          <div className="-mx-1 overflow-x-auto px-1 pb-1">
            <TabsList className="w-max">
              <TabsTrigger value="cover" data-testid="visual-tab-cover">
                <ImageIcon /> 커버 이미지
              </TabsTrigger>
              <TabsTrigger value="quote_card" data-testid="visual-tab-quote_card">
                <Quote /> 핵심 발언 카드
              </TabsTrigger>
              <TabsTrigger value="shortform" data-testid="visual-tab-shortform">
                <RectangleVertical /> 숏폼 표지
              </TabsTrigger>
              <TabsTrigger value="article" data-testid="visual-tab-article">
                <Newspaper /> 기사 대표 이미지
              </TabsTrigger>
              <TabsTrigger value="motion" data-testid="visual-tab-motion">
                <Clapperboard /> 모션 클립
              </TabsTrigger>
              <TabsTrigger value="vertical" data-testid="visual-tab-vertical">
                <Smartphone /> 세로 숏폼
              </TabsTrigger>
            </TabsList>
          </div>
          <TabsContent value="cover">
            <CoverGenerator project={project} models={modelList} defaultModel={models.data.defaults.image} latest={visuals.find((v) => v.kind === "cover") ?? null} />
          </TabsContent>
          <TabsContent value="quote_card">
            <QuoteCardGenerator
              project={project}
              models={modelList}
              defaultModel={models.data.defaults.image}
              visuals={visuals}
              quoteId={cardQuoteId}
              onQuoteChange={(id) => {
                setCardQuoteId(id);
                setCardBackground(null);
              }}
              backgroundId={cardBackground}
              onBackgroundChange={setCardBackground}
              format={cardFormat}
              onFormatChange={setCardFormat}
            />
          </TabsContent>
          <TabsContent value="shortform">
            <ShortformGenerator
              project={project}
              models={modelList}
              defaultModel={models.data.defaults.image}
              visuals={visuals}
              backgroundId={shortformBackground}
              onBackgroundChange={setShortformBackground}
              onUseForMotion={useForMotion}
            />
          </TabsContent>
          <TabsContent value="article">
            <ArticleGenerator project={project} models={modelList} defaultModel={models.data.defaults.image} visuals={visuals} />
          </TabsContent>
          <TabsContent value="motion">
            <MotionGenerator
              project={project}
              models={modelList}
              defaultModel={models.data.defaults.video}
              visuals={visuals}
              sourceId={motionSourceId}
              onSourceChange={setMotionSourceId}
              onGoCover={() => setTab("cover")}
            />
          </TabsContent>
          <TabsContent value="vertical">
            <VerticalGenerator project={project} visuals={visuals} />
          </TabsContent>
        </Tabs>
      </div>

      {list.error ? <ErrorNotice title="생성 기록을 불러오지 못했어요" error={toErrorInfo(list.error)} /> : null}
      {list.isLoading ? <Skeleton className="h-48 rounded-xl" /> : <VisualGallery project={project} visuals={visuals} models={modelList} onUseForCard={useForCard} onUseForShortform={useForShortform} onUseForMotion={useForMotion} />}

      <BrandLibrary project={project} />
    </div>
  );
}
