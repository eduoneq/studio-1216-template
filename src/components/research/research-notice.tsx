"use client";

import Link from "next/link";
import { FlaskConical, Unplug } from "lucide-react";
import type { ResearchStateDTO } from "@/lib/types";

/**
 * 준비 탭의 연결 안내 한 줄 (정리 탭 AiNotice 와 같은 모양) — 화면마다 한 자리에만 둔다.
 *  - 데모 결과: "데모: AI를 쓰지 않았어요." 실제 조사 결과가 아님
 *  - 데모 연결: AI 없이 직접 넣은 자료의 문장을 옮겨 틀을 만든다
 *  - OpenAI 호환 연결: 웹 검색은 Claude 연결에서만, 직접 넣은 공개자료로 리포트를 만든다
 *  - 연결 필요: AI 연결 후 쓸 수 있다
 * 환경 변수 이름은 여기에 쓰지 않는다(설정 화면 안내).
 */
export function ResearchNotice({ state }: { state: ResearchStateDTO }) {
  const r = state.research;
  const kind =
    r?.isDemo && r.status !== "generating" && r.generatedAt
      ? "demo-result"
      : state.mode === "demo"
        ? "demo"
        : state.mode === "openai"
          ? "no-web"
          : state.mode === "not_configured"
            ? "missing"
            : null;
  if (!kind) return null;
  const demoTone = kind === "demo-result" || kind === "demo";
  return (
    <div role="note" data-testid="research-notice" data-kind={kind} data-demo={demoTone ? "true" : undefined} className="flex items-start gap-2.5 rounded-lg border bg-muted/50 px-3.5 py-2.5 text-sm">
      {demoTone ? <FlaskConical className="mt-0.5 size-4 shrink-0 text-demo" aria-hidden /> : <Unplug className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />}
      <p className="min-w-0 flex-1 [word-break:keep-all]">
        {kind === "demo-result" ? (
          <>
            <span className="font-semibold text-foreground">데모: AI를 쓰지 않았어요.</span>{" "}
            <span className="text-muted-foreground">직접 넣은 공개자료의 문장을 그대로 옮기고, 질문은 틀로 만들었어요. 실제 조사 결과가 아니에요.</span>
          </>
        ) : kind === "demo" ? (
          <>
            <span className="font-semibold text-foreground">지금은 데모예요.</span>{" "}
            <span className="text-muted-foreground">웹 검색과 AI 없이, 직접 넣은 공개자료의 문장을 옮겨 리포트 틀을 만들어요.</span>
          </>
        ) : (
          <span className="font-medium text-foreground">{state.modeReason ?? (kind === "no-web" ? "웹 검색은 Claude 연결에서만 돼요. 직접 넣은 공개자료로 리포트를 만들 수 있어요." : "사전 리서치는 AI 연결 후 쓸 수 있어요.")}</span>
        )}{" "}
        <Link href="/settings" className="whitespace-nowrap font-medium text-primary underline-offset-4 hover:underline">
          설정 보기
        </Link>
      </p>
    </div>
  );
}
