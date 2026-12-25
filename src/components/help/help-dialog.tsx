"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowRight, CircleHelp, MapPin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { TUTORIAL_STEPS, tutorialContext } from "@/lib/tutorial";

function readLocation(): string {
  return `${window.location.pathname}${window.location.search}`;
}

function HelpBody() {
  // 대화상자를 열 때 한 번 읽는다(열려 있는 동안은 뒤 화면을 누를 수 없어 주소가 바뀌지 않는다)
  const here = React.useSyncExternalStore(
    () => () => {},
    readLocation,
    () => "",
  );
  const url = here ? new URL(here, "http://local") : null;
  const hint = url ? tutorialContext(url.pathname, url.searchParams.get("tab")) : null;
  // 로그인 전 화면에서는 로그인이 필요한 링크를 숨긴다
  const signedOut = url ? url.pathname.startsWith("/login") : true;

  return (
    <>
      <DialogHeader>
        <DialogTitle>사용 안내</DialogTitle>
        <DialogDescription className="sr-only">지금 화면 안내, 쓰는 순서</DialogDescription>
      </DialogHeader>
      {hint ? (
        <p className="flex items-start gap-2 rounded-lg bg-muted px-3 py-2.5 text-sm text-foreground" data-testid="help-here">
          <MapPin className="mt-0.5 size-4 shrink-0 stroke-[1.75] text-muted-foreground" aria-hidden />
          {hint}
        </p>
      ) : null}
      <ol className="grid gap-3" aria-label="쓰는 순서">
        {TUTORIAL_STEPS.map((step, index) => (
          <li key={step.id} className="grid grid-cols-[1.5rem_minmax(0,1fr)] gap-2">
            <span className="tabular text-sm font-semibold text-subtle-foreground" aria-hidden>
              {index + 1}
            </span>
            <div className="grid gap-0.5">
              <p className="font-medium">{step.title}</p>
              <p className="text-sm text-muted-foreground">{step.body}</p>
            </div>
          </li>
        ))}
      </ol>
      {signedOut ? null : (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t pt-4">
          <DialogClose asChild>
            <Link href="/guide" className="inline-flex items-center gap-1 text-sm font-medium text-primary underline-offset-4 hover:underline" data-testid="help-guide-link">
              운영 안내 자세히 보기 <ArrowRight className="size-4 stroke-[1.75]" aria-hidden />
            </Link>
          </DialogClose>
          <DialogClose asChild>
            <Link href="/settings" className="text-sm font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
              연결 상태 보기
            </Link>
          </DialogClose>
        </div>
      )}
    </>
  );
}

/** 사이드바·모바일 머리·로그인 화면의 '사용 안내'. 열면 지금 화면 안내, 안내 영상, 쓰는 순서, 운영 안내 링크를 보여 준다. */
export function HelpButton() {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label="사용 안내">
          <CircleHelp />
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-2xl">
        <HelpBody />
      </DialogContent>
    </Dialog>
  );
}
