"use client";

import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Logo } from "@/components/layout/logo";

/**
 * 화면을 그리다 생긴 예외 — Next 기본 영어 화면 대신 같은 자리에서 다시 시도할 수 있게 한다.
 * 다시 시도할 때 저장해 둔 서버 응답(쿼리 캐시)을 비워, 같은 응답으로 또 실패하지 않고 새로 받아 오게 한다.
 */
export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  const queryClient = useQueryClient();
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <header className="px-4 py-5 sm:px-8">
        <Logo height={20} />
      </header>
      <main className="flex flex-1 flex-col items-center justify-center gap-5 px-4 pb-24 text-center" data-testid="app-error">
        <div className="grid max-w-md gap-2">
          <h1 className="text-xl font-semibold">화면을 불러오지 못했어요</h1>
          <p className="text-md text-muted-foreground">잠깐 연결이 끊겼거나 화면을 여는 중에 문제가 생겼어요. 다시 시도해도 같으면 새로고침해 주세요.</p>
        </div>
        <Button
          onClick={() => {
            void queryClient.resetQueries();
            retry();
          }}
        >
          다시 시도
        </Button>
      </main>
    </div>
  );
}
