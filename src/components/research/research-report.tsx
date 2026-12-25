"use client";

import * as React from "react";
import { CircleHelp } from "lucide-react";
import { Checkbox } from "@/components/ui/controls";
import { REPORT_LABEL, reportHasContent } from "@/lib/research/shared";
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { ResearchFact, ResearchReport, ResearchSource } from "@/lib/types";
import { SourceChips } from "./source-chips";

/** 승인 체크 — '출처와 대조했고 리포트를 승인합니다' · '질문지를 검토했고 승인합니다' */
export function ApprovalCheck({
  id,
  label,
  checked,
  approvedAt,
  disabled,
  hint,
  onChange,
}: {
  id: string;
  label: string;
  checked: boolean;
  approvedAt: number | null;
  disabled: boolean;
  /** 비활성 사유 또는 승인이 풀린 이유 */
  hint?: string | null;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="grid gap-1 border-t px-4 py-3 sm:px-5">
      <label htmlFor={id} className={cn("flex min-h-11 cursor-pointer items-center gap-3 text-sm font-medium", disabled && "cursor-not-allowed opacity-60")}>
        <Checkbox id={id} checked={checked} disabled={disabled} onCheckedChange={(v) => onChange(v === true)} className="size-5" data-testid={id} />
        <span className="[word-break:keep-all]">{label}</span>
      </label>
      {checked && approvedAt ? (
        <p className="pl-8 text-xs text-muted-foreground tabular" data-testid={`${id}-at`}>
          {formatDateTime(approvedAt)} 승인
        </p>
      ) : hint ? (
        <p className="pl-8 text-xs text-muted-foreground [word-break:keep-all]">{hint}</p>
      ) : null}
    </div>
  );
}

function Block({ title, children, testId }: { title: string; children: React.ReactNode; testId: string }) {
  return (
    <div className="grid gap-2" data-testid={testId}>
      <h4 className="text-sm font-semibold text-muted-foreground">{title}</h4>
      {children}
    </div>
  );
}

function FactList({ items, byNumber, testId }: { items: ResearchFact[]; byNumber: Map<number, ResearchSource>; testId: string }) {
  return (
    <ul className="grid gap-1.5">
      {items.map((f) => (
        <li key={f.id} className="grid grid-cols-[0.75rem_minmax(0,1fr)] gap-x-1.5 text-md leading-7 [word-break:keep-all]" data-testid={testId}>
          <span aria-hidden className="text-subtle-foreground">
            ·
          </span>
          <span>
            {f.text} <SourceChips nums={f.sources} byNumber={byNumber} />
          </span>
        </li>
      ))}
    </ul>
  );
}

/** 리서치 리포트 — 요약 문단 / 타임라인 / 확인된 사실 / 인터뷰 포인트 / 출연자에게 확인할 것 / 확인 필요 (읽기 전용) */
export function ReportBody({ report, byNumber, isDemo }: { report: ResearchReport; byNumber: Map<number, ResearchSource>; isDemo: boolean }) {
  if (!reportHasContent(report)) {
    return (
      <p className="text-sm text-muted-foreground" data-testid="research-report-empty">
        {isDemo ? "데모에서는 직접 넣은 공개자료가 있어야 리포트를 채워요. 질문 틀은 아래 질문지에 있어요." : "공개자료에서 확인된 내용이 없어요. 출연자 정보와 공개자료를 확인한 뒤 다시 만들 수 있어요."}
      </p>
    );
  }
  return (
    <div className="grid gap-6">
      {report.summary.length ? (
        <p className="max-w-[72ch] text-md leading-7 [word-break:keep-all]" data-testid="research-summary">
          {report.summary.map((s, i) => (
            <React.Fragment key={s.id}>
              {i ? " " : ""}
              <span data-testid="research-summary-sentence">{s.text}</span> <SourceChips nums={s.sources} byNumber={byNumber} />
            </React.Fragment>
          ))}
        </p>
      ) : null}

      {report.timeline.length ? (
        <Block title={REPORT_LABEL.timeline} testId="research-timeline">
          <div className="overflow-hidden rounded-lg border">
            <table className="w-full table-fixed border-collapse text-sm">
              <thead className="bg-muted text-left text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="w-24 px-3 py-2 font-medium sm:w-32">
                    시기
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    사건 <span className="font-normal">[출처]</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {report.timeline.map((t) => (
                  <tr key={t.id} className="border-t align-top" data-testid="research-timeline-row">
                    <td className="px-3 py-2.5 font-medium tabular [word-break:keep-all]">{t.period || "시기 모름"}</td>
                    <td className="px-3 py-2.5 leading-6 [word-break:keep-all]">
                      {t.event} <SourceChips nums={t.sources} byNumber={byNumber} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Block>
      ) : null}

      {report.facts.length ? (
        <Block title={REPORT_LABEL.facts} testId="research-facts">
          <FactList items={report.facts} byNumber={byNumber} testId="research-fact" />
        </Block>
      ) : null}

      {report.angles.length ? (
        <Block title={REPORT_LABEL.angles} testId="research-angles">
          <FactList items={report.angles} byNumber={byNumber} testId="research-angle" />
        </Block>
      ) : null}

      {report.toConfirm.length ? (
        <Block title={REPORT_LABEL.toConfirm} testId="research-to-confirm">
          <FactList items={report.toConfirm} byNumber={byNumber} testId="research-confirm-item" />
        </Block>
      ) : null}

      {report.uncertain.length ? (
        <div className="grid gap-2 rounded-lg border border-warning/35 bg-warning-soft px-3.5 py-3" data-testid="research-uncertain">
          <h4 className="flex items-center gap-1.5 text-sm font-semibold text-warning">
            <CircleHelp className="size-4" aria-hidden /> {REPORT_LABEL.uncertain}
            <span className="font-normal tabular">{report.uncertain.length}</span>
          </h4>
          <p className="text-xs text-foreground [word-break:keep-all]">출처가 없거나 출처끼리 다른 내용이에요. 인터뷰 전에 출연자에게 확인해 주세요.</p>
          <ul className="grid gap-1.5">
            {report.uncertain.map((u) => (
              <li key={u.id} className="text-sm leading-6 [word-break:keep-all]">
                {u.text}
                {u.reason ? <span className="text-muted-foreground"> — {u.reason}</span> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
