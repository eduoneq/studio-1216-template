"use client";

import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Logo } from "@/components/layout/logo";

/** 초대 링크(인터뷰이) 화면의 예외 — 로그인 화면으로 보내지 않고, 이 자리에서 다시 시도하거나 스튜디오1216에 알리게 한다 */
export default function InviteError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <header className="mx-auto w-full max-w-5xl px-4 py-5 sm:px-8">
        <Logo height={20} />
      </header>
      <main className="mx-auto grid w-full max-w-xl flex-1 content-start gap-6 px-4 pb-12 pt-4 sm:pt-10" data-testid="invite-error">
        <div className="grid gap-3">
          <h1 className="text-xl font-semibold">화면을 불러오지 못했어요</h1>
          <p className="text-md text-muted-foreground">
            잠깐 연결이 끊겼거나 화면을 여는 중에 문제가 생겼어요. 이미 보낸 답변은 저장돼 있어요. 다시 시도해도 이어서 답할 수 없으면 스튜디오1216에 새 링크를 요청해 주세요.
          </p>
        </div>
        <Button size="lg" className="w-full" onClick={() => retry()}>
          다시 시도
        </Button>
      </main>
    </div>
  );
}
