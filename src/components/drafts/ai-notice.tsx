"use client";

import Link from "next/link";
import { FlaskConical, Unplug } from "lucide-react";
import { useSystemStatus } from "@/lib/client/queries";
import type { DraftDTO } from "@/lib/types";
import { useDraft } from "./use-drafts";

type NoticeKind = "demo" | "demo-basis" | "missing" | "missing-demo";

/**
 * 정리 탭(정리 + 질문하기)의 AI 안내 한 줄 — 화면마다 한 자리에만 둔다.
 * - 데모: "데모 결과예요. 실제 AI 정리가 아니에요."
 * - 연결 필요: "AI 정리는 연결 후 쓸 수 있어요. [설정 보기]"
 * 환경 변수 이름이나 배포 단계는 여기에 쓰지 않는다(설정 화면에서 안내).
 */
export function AiNotice({ projectId }: { projectId: string }) {
  const status = useSystemStatus();
  const draftQ = useDraft(projectId);
  const llm = status.data?.llm.provider;
  const draft: DraftDTO | null = draftQ.data?.draft ?? null;

  const kind: NoticeKind | null = draft?.isDemo
    ? "demo"
    : draft?.basedOnDemo
      ? "demo-basis"
      : llm && !llm.configured
        ? "missing"
        : llm?.demo
          ? "missing-demo"
          : null;
  if (!kind) return null;

  const demoTone = kind !== "missing";
  return (
    <div
      role="note"
      data-testid="ai-notice"
      data-kind={kind}
      data-demo={demoTone ? "true" : undefined}
      className={
        demoTone
          ? "flex items-start gap-2.5 rounded-lg border bg-muted/50 px-3.5 py-2.5 text-sm"
          : "flex items-start gap-2.5 rounded-lg border bg-muted/50 px-3.5 py-2.5 text-sm"
      }
    >
      {demoTone ? <FlaskConical className="mt-0.5 size-4 shrink-0 text-demo" aria-hidden /> : <Unplug className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />}
      <p className="min-w-0 flex-1">
        {kind === "demo" ? (
          <>
            <span className="font-semibold text-foreground">데모 결과예요. 실제 AI 정리가 아니에요.</span>
            {draft?.basedOnDemo ? (
              <span className="text-muted-foreground" data-testid="draft-demo-basis">
                {" "}
                데모 받아쓰기를 근거로 만들었어요.
              </span>
            ) : null}
          </>
        ) : kind === "demo-basis" ? (
          <span data-testid="draft-demo-basis">
            <span className="font-semibold text-foreground">데모 받아쓰기를 근거로 만든 정리예요.</span> <span className="text-muted-foreground">실제 인터뷰 내용과 달라요.</span>
          </span>
        ) : kind === "missing" ? (
          <span className="font-medium text-foreground">AI 정리는 연결 후 쓸 수 있어요.</span>
        ) : (
          <>
            <span className="font-semibold text-foreground">AI 정리는 연결 후 쓸 수 있어요.</span> <span className="text-muted-foreground">지금은 데모 결과로 만들어요.</span>
          </>
        )}{" "}
        {kind === "demo-basis" ? null : (
          <Link href="/settings" className="whitespace-nowrap font-medium text-primary underline-offset-4 hover:underline">
            설정 보기
          </Link>
        )}
      </p>
    </div>
  );
}
