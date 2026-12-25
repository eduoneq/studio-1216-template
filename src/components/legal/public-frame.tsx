import type { ReactNode } from "react";
import Link from "next/link";
import { Logo } from "@/components/layout/logo";
import { cn } from "@/lib/utils";
import { LEGAL_PATHS, PRE_INTERVIEW_PATH } from "@/lib/public-paths";

/**
 * 공개 화면(사전 신청·법적 고지) 틀 — 로고 한 줄, 넓은 여백의 본문, 아래 안내 링크.
 * `width="read"` 는 긴 글 읽기 폭(한 줄 65~75자), 기본은 짧은 폼 폭.
 */
export function PublicFrame({ children, width = "form", current }: { children: ReactNode; width?: "form" | "read"; current?: "apply" }) {
  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <header className="mx-auto flex w-full max-w-5xl items-center justify-between gap-3 px-4 py-5 sm:px-8">
        <Link href={PRE_INTERVIEW_PATH} aria-label="STUDIO 1216 사전 신청" className="-m-2 rounded-md p-2">
          <Logo height={20} />
        </Link>
        {current === "apply" ? null : (
          <Link href={PRE_INTERVIEW_PATH} className="-m-2 inline-flex min-h-11 items-center rounded-md px-2 text-sm font-medium text-primary underline-offset-4 hover:underline">
            사전 신청
          </Link>
        )}
      </header>
      <main className={cn("mx-auto w-full flex-1 px-4 pb-16 pt-6 sm:px-8 sm:pt-12", width === "read" ? "max-w-[46rem]" : "max-w-xl")}>{children}</main>
      <footer className="border-t px-4 py-6 text-xs text-muted-foreground sm:px-8">
        <nav className="mx-auto flex max-w-5xl flex-wrap items-center justify-center gap-x-5 gap-y-1" aria-label="안내">
          <Link href={LEGAL_PATHS.terms} className="inline-flex min-h-9 items-center hover:text-foreground">
            이용약관
          </Link>
          <Link href={LEGAL_PATHS.privacy} className="inline-flex min-h-9 items-center hover:text-foreground">
            개인정보 처리 안내
          </Link>
          <Link href={LEGAL_PATHS.voice} className="inline-flex min-h-9 items-center hover:text-foreground">
            음성·영상 동의
          </Link>
        </nav>
        <p className="mt-2 text-center">스튜디오1216</p>
      </footer>
    </div>
  );
}

/** 법적 고지 읽기 화면 — 본문 16px, 한 줄 70ch 안팎. 법적 문서라 '~합니다' 말투를 그대로 쓴다 */
export function LegalArticle({ title, meta, children }: { title: string; meta?: ReactNode; children: ReactNode }) {
  return (
    <article className="grid max-w-[70ch] gap-8 text-md">
      <header className="grid gap-2 border-b pb-6">
        <h1 className="text-xl font-semibold">{title}</h1>
        {meta ? <p className="text-sm text-muted-foreground">{meta}</p> : null}
      </header>
      {children}
    </article>
  );
}

export function LegalSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="grid gap-2">
      <h2 className="text-lg font-semibold">{title}</h2>
      <div className="grid gap-2 [&_li]:pl-1 [&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-5">{children}</div>
    </section>
  );
}
