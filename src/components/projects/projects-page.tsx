"use client";

import * as React from "react";
import { Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/controls";
import { PageHeader } from "@/components/common/page-header";
import { EmptyState } from "@/components/common/empty-state";
import { ErrorNotice } from "@/components/common/status";
import { ProjectCard } from "./project-card";
import { CreateProjectButton } from "./create-project-dialog";
import { EMPTY_ART } from "@/lib/brand";
import { useProjects } from "@/lib/client/queries";
import { errorMessage } from "@/lib/client/api";

const LIST = "grid divide-y overflow-hidden rounded-xl border bg-card";

export function ProjectsPage() {
  const [q, setQ] = React.useState("");
  const [debounced, setDebounced] = React.useState("");
  React.useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);
  const { data, isLoading, error, refetch, isRefetching } = useProjects(debounced || undefined);
  const isEmpty = Boolean(data && data.length === 0 && !debounced && !q);

  return (
    <div className="grid gap-6">
      {/* 목록이 비었으면 빈 화면의 '새 인터뷰' 하나만 둔다 (채운 보라 버튼은 화면에 하나) */}
      <PageHeader title="인터뷰" actions={isEmpty ? undefined : <CreateProjectButton />} />

      <div className={isEmpty ? "hidden" : "flex flex-wrap items-center gap-x-4 gap-y-2"}>
        <div className="relative w-full sm:max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 stroke-[1.75] text-subtle-foreground" aria-hidden />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="인터뷰 이름·인터뷰이·메모 검색" className="pl-9 pr-9" aria-label="인터뷰 검색" />
          {q ? (
            <Button variant="ghost" size="icon-xs" className="absolute right-1 top-1/2 -translate-y-1/2 text-muted-foreground" aria-label="검색어 지우기" onClick={() => setQ("")}>
              <X />
            </Button>
          ) : null}
        </div>
        {data ? (
          <p className="tabular text-sm text-muted-foreground" role="status">
            {data.length}건 · 최근 수정순
          </p>
        ) : null}
      </div>

      {error ? (
        <ErrorNotice
          title="인터뷰 목록을 불러오지 못했어요"
          error={{ code: "LOAD_FAILED", message: errorMessage(error) }}
          action={
            <Button size="xs" variant="outline" loading={isRefetching} onClick={() => void refetch()}>
              다시 시도
            </Button>
          }
        />
      ) : null}

      {isLoading ? (
        <div className="grid gap-2" aria-busy="true" aria-label="인터뷰 목록을 불러오는 중">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-20 rounded-lg" />
          ))}
        </div>
      ) : data && data.length ? (
        <div className={`${LIST} enter-stagger`}>
          {data.map((p, i) => (
            <ProjectCard key={p.id} project={p} style={{ "--i": i } as React.CSSProperties} />
          ))}
        </div>
      ) : debounced ? (
        <EmptyState
          compact
          title="검색 결과가 없어요"
          description={`"${debounced}"와 맞는 인터뷰가 없어요.`}
          action={
            <Button variant="outline" size="sm" onClick={() => setQ("")}>
              검색어 지우기
            </Button>
          }
        />
      ) : data ? (
        <EmptyState image={EMPTY_ART.interviews} title="아직 인터뷰가 없어요" description="인터뷰를 만들고 녹음을 올리면 받아쓰기를 시작할 수 있어요." action={<CreateProjectButton />} />
      ) : null}
    </div>
  );
}
