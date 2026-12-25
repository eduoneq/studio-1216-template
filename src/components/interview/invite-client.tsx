"use client";

import * as React from "react";
import { useParams } from "next/navigation";
import { api } from "@/lib/client/api";
import { httpAdapter } from "@/components/pre-interview/adapter";
import { PreInterviewFlow, PreShellSkeleton } from "@/components/pre-interview/respondent-flow";
import type { InterviewMode } from "@/lib/types";
import { RespondentFlow } from "./respondent";

/** 초대 링크 — 방식(mode)을 먼저 읽어 화상 답변 또는 사전 인터뷰 화면을 연다. 읽지 못하면 화상 답변 화면이 안내를 맡는다 */
export function InviteClient() {
  const token = useParams<{ token: string }>().token;
  const [mode, setMode] = React.useState<InterviewMode | null>(null);
  React.useEffect(() => {
    if (!token) return;
    let alive = true;
    void api<{ mode?: InterviewMode }>(`/api/i/${encodeURIComponent(token)}`, { cache: "no-store" })
      .then((res) => alive && setMode(res.mode === "pre" ? "pre" : "video"))
      .catch(() => alive && setMode("video"));
    return () => {
      alive = false;
    };
  }, [token]);
  const adapter = React.useMemo(() => (token ? httpAdapter(token) : null), [token]);
  if (!token || !adapter) return null;
  if (mode === null) return <PreShellSkeleton />;
  if (mode === "pre") return <PreInterviewFlow adapter={adapter} />;
  return <RespondentFlow token={token} />;
}
