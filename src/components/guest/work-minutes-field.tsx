"use client";

import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Field, Input } from "@/components/ui/input";
import { api, errorMessage } from "@/lib/client/api";
import { METRIC_KINDS } from "@/lib/guests/stages";
import { MAX_METRIC_MINUTES } from "@/lib/guests/metrics";
import type { MetricKind } from "@/lib/types";
import { guestKeys, useProjectMetrics, type ProjectMetrics } from "./queries";
import { useAutosave } from "./use-autosave";
import { SaveStatus } from "./save-status";

/**
 * 성과 기록 한 칸 — '이번 인터뷰 자료조사에 걸린 시간 (분)'. 적으면 자동으로 저장하고, 비우면 기록을 지운다.
 * kind 를 받아 어느 단계 아래에나 둘 수 있다.
 */
export function WorkMinutesField({ projectId, kind, label }: { projectId: string; kind: MetricKind; label?: string }) {
  const query = useProjectMetrics(projectId);
  const meta = METRIC_KINDS.find((k) => k.id === kind)!;
  if (query.isLoading) return <Field label={label ?? meta.field}>{<Input disabled value="" readOnly aria-label={label ?? meta.field} />}</Field>;
  return <WorkMinutesInput key={`${projectId}:${kind}`} projectId={projectId} kind={kind} label={label ?? meta.field} initial={query.data?.[kind]?.minutes ?? null} />;
}

function WorkMinutesInput({ projectId, kind, label, initial }: { projectId: string; kind: MetricKind; label: string; initial: number | null }) {
  const qc = useQueryClient();
  const [value, setValue] = React.useState(initial === null ? "" : String(initial));
  const [error, setError] = React.useState<string | null>(null);
  const id = `minutes-${kind}`;

  const send = React.useCallback(
    async (patch: { minutes: number | null }) => {
      try {
        const r = await api<{ metric: { minutes: number; updatedAt: number } | null }>(`/api/projects/${projectId}/metrics/${kind}`, { method: "PUT", json: patch });
        qc.setQueryData<ProjectMetrics>(guestKeys.metrics(projectId), (cur) => (cur ? { ...cur, [kind]: r.metric } : cur));
        void qc.invalidateQueries({ queryKey: guestKeys.summary });
      } catch (err) {
        setError(errorMessage(err));
        throw err;
      }
    },
    [projectId, kind, qc],
  );
  const autosave = useAutosave<{ minutes: number | null }>(send);

  const onChange = (raw: string) => {
    const v = raw.replace(/[^\d]/g, "").slice(0, 6);
    setValue(v);
    if (v === "") {
      setError(null);
      autosave.queue({ minutes: null });
      return;
    }
    const n = Number(v);
    if (n < 1 || n > MAX_METRIC_MINUTES) {
      setError(`1분부터 ${MAX_METRIC_MINUTES.toLocaleString("ko-KR")}분 사이로 적어 주세요.`);
      return;
    }
    setError(null);
    autosave.queue({ minutes: n });
  };

  return (
    <div className="grid gap-1" data-testid={`work-minutes-${kind}`}>
      <Field label={label} htmlFor={id} error={error}>
        <div className="flex items-center gap-2">
          <Input
            id={id}
            inputMode="numeric"
            pattern="[0-9]*"
            className="tabular w-32"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onBlur={() => void autosave.flush()}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-error` : undefined}
            data-testid={`work-minutes-${kind}-input`}
          />
          <span className="text-sm text-muted-foreground">분</span>
          <span className="ml-auto">
            <SaveStatus state={autosave.state} onRetry={() => void autosave.flush()} testId={`work-minutes-${kind}-state`} idleText="" />
          </span>
        </div>
      </Field>
    </div>
  );
}
