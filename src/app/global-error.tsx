"use client";

import "pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css";
import "./globals.css";
import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Logo } from "@/components/layout/logo";

/** 최상위 레이아웃에서 생긴 예외 — 레이아웃을 대신하므로 html·body 와 글꼴·스타일을 직접 가진다 */
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <html lang="ko">
      <body className="min-h-full">
        <title>스튜디오1216</title>
        <div className="flex min-h-dvh flex-col bg-background">
          <header className="px-4 py-5 sm:px-8">
            <Logo height={20} />
          </header>
          <main className="flex flex-1 flex-col items-center justify-center gap-5 px-4 pb-24 text-center" data-testid="global-error">
            <div className="grid max-w-md gap-2">
              <h1 className="text-xl font-semibold">화면을 불러오지 못했어요</h1>
              <p className="text-md text-muted-foreground">잠깐 연결이 끊겼거나 화면을 여는 중에 문제가 생겼어요. 다시 시도해도 같으면 새로고침해 주세요.</p>
            </div>
            <Button onClick={() => retry()}>다시 시도</Button>
          </main>
        </div>
      </body>
    </html>
  );
}
