"use client";

import * as React from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, Clock3, Info, Save, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { ProjectFields, toFormValues, toPayload, type ProjectFormValues } from "@/components/projects/create-project-dialog";
import { BRAND_COVERS, brandCoverUrl, canonicalCoverKey } from "@/lib/brand";
import { api, errorMessage } from "@/lib/client/api";
import { invalidateProject, qk, useProjectEvents } from "@/lib/client/queries";
import { formatRelative } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { ProjectDTO } from "@/lib/types";

export function OverviewTab({ project }: { project: ProjectDTO }) {
  // 다른 프로젝트로 바뀔 때만 폼을 새로 만든다. 같은 프로젝트가 갱신(커버 변경·작업 완료·새로고침)되어도
  // 저장하지 않은 입력은 그대로 둔다 (overview-unsaved-edits-lost)
  return <OverviewContent key={project.id} project={project} />;
}

type FormEdits = Partial<ProjectFormValues>;

/** 서버 값 위에 사용자가 고친 칸만 덮어쓴다 — 서버 값이 바뀌어도 고치지 않은 칸만 새 값으로 바뀐다 */
function applyEdits(server: ProjectFormValues, edits: FormEdits): ProjectFormValues {
  return { ...server, ...edits };
}

/** 서버 값과 다른 칸만 남긴다 */
function diffEdits(next: ProjectFormValues, server: ProjectFormValues): FormEdits {
  const out: FormEdits = {};
  for (const k of Object.keys(next) as Array<keyof ProjectFormValues>) {
    if (next[k] !== server[k]) out[k] = next[k];
  }
  return out;
}

function OverviewContent({ project }: { project: ProjectDTO }) {
  const qc = useQueryClient();
  const router = useRouter();
  const server = toFormValues(project);
  const [edits, setEdits] = React.useState<FormEdits>({});
  const values = applyEdits(server, edits);
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const { data: events } = useProjectEvents(project.id);
  const dirty = Object.keys(diffEdits(values, server)).length > 0;

  const save = useMutation({
    mutationFn: (v: ProjectFormValues) => api<{ project: ProjectDTO }>(`/api/projects/${project.id}`, { method: "PATCH", json: toPayload(v) }).then((r) => ({ saved: v, project: r.project })),
    onSuccess: ({ saved, project: updated }) => {
      toast.success("저장했어요.");
      // 저장된 값을 바로 캐시에 반영한 뒤, 저장한 그대로인 칸만 '고친 칸'에서 뺀다(저장 중에 더 고친 칸은 남는다)
      qc.setQueryData(qk.project(project.id), updated);
      setEdits((cur) => {
        const next: FormEdits = {};
        for (const k of Object.keys(cur) as Array<keyof ProjectFormValues>) {
          if (cur[k] !== saved[k]) next[k] = cur[k];
        }
        return next;
      });
      invalidateProject(qc, project.id);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  // 커버 선택은 폼과 따로 저장한다 — 입력 중인 칸·저장 버튼 상태에 영향을 주지 않는다
  const cover = useMutation({
    mutationFn: (coverPreset: string) => api<{ project: ProjectDTO }>(`/api/projects/${project.id}`, { method: "PATCH", json: { coverPreset } }),
    onSuccess: (r) => {
      toast.success("커버를 바꿨어요.");
      qc.setQueryData(qk.project(project.id), r.project);
      invalidateProject(qc, project.id);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: () => api(`/api/projects/${project.id}`, { method: "DELETE" }),
    onSuccess: () => {
      toast.success("인터뷰를 삭제했어요.");
      void qc.invalidateQueries({ queryKey: qk.projectsAll });
      void qc.invalidateQueries({ queryKey: qk.dashboard });
      router.replace("/projects");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  return (
    <div className="grid gap-8">
      <section className="grid gap-4" aria-labelledby="info-fields">
        <h3 id="info-fields" className="sr-only">
          인터뷰 정보
        </h3>
        <form
          className="grid gap-5"
          onSubmit={(e) => {
            e.preventDefault();
            if (!values.title.trim()) {
              toast.error("인터뷰 이름을 적어 주세요.");
              return;
            }
            save.mutate(values);
          }}
        >
          <ProjectFields values={values} onChange={(v) => setEdits(diffEdits(v, server))} />
          <div className="flex justify-end">
            <Button type="submit" disabled={!dirty} loading={save.isPending}>
              <Save /> 저장
            </Button>
          </div>
        </form>
      </section>

      <section className="grid gap-3 border-t pt-6" aria-labelledby="info-cover">
        <h3 id="info-cover" className="text-base font-semibold">
          커버
        </h3>
        <div className="grid grid-cols-4 gap-2" role="radiogroup" aria-label="커버 선택">
          {BRAND_COVERS.map((c) => {
            // 담당자가 고른 커버만 '선택됨'(기본으로 배정된 커버는 고른 것이 아니다)
                const selected = !project.coverVisualId && project.coverPreset !== null && canonicalCoverKey(project.coverPreset) === c.key;
            return (
              <button
                key={c.key}
                type="button"
                role="radio"
                aria-checked={selected}
                aria-label={c.label}
                title={c.label}
                disabled={cover.isPending}
                onClick={() => cover.mutate(c.key)}
                className={cn(
                  "press relative aspect-[4/3] overflow-hidden rounded-lg bg-muted outline-offset-2 transition-opacity hover:opacity-90",
                  selected && "outline-2 outline-primary",
                )}
              >
                <Image src={brandCoverUrl(c.key)} alt="" fill sizes="120px" className="object-cover" />
              </button>
            );
          })}
        </div>
      </section>

      <section className="grid gap-3 border-t pt-6" aria-labelledby="info-activity">
        <h3 id="info-activity" className="text-base font-semibold">
          최근 활동
        </h3>
        {events?.length ? (
          <ul className="grid gap-3">
            {events.slice(0, 12).map((e) => (
              <li key={e.id} className="flex gap-2.5 text-sm">
                <span className="mt-0.5">
                  {e.level === "error" ? (
                    <AlertTriangle className="size-3.5 text-destructive" />
                  ) : e.level === "success" ? (
                    <CheckCircle2 className="size-3.5 text-success" />
                  ) : e.level === "warning" ? (
                    <Clock3 className="size-3.5 text-warning" />
                  ) : (
                    <Info className="size-3.5 text-muted-foreground" />
                  )}
                </span>
                <div className="min-w-0">
                  <p>{e.message}</p>
                  <p className="text-xs text-subtle-foreground">{formatRelative(e.createdAt)}</p>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">활동 기록이 없어요.</p>
        )}
      </section>

      <section className="flex flex-wrap items-center justify-between gap-3 border-t pt-6">
        <p className="text-sm text-muted-foreground">녹음·전사문·정리·내보낸 파일이 모두 지워져요.</p>
        <Button type="button" variant="destructive-outline" size="sm" onClick={() => setConfirmDelete(true)}>
          <Trash2 /> 인터뷰 삭제
        </Button>
      </section>

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="인터뷰를 삭제할까요?"
        description="녹음·전사문·정리·질문 기록·내보낸 파일·비주얼이 모두 지워져요. 되돌릴 수 없어요."
        confirmLabel="영구 삭제"
        destructive
        loading={remove.isPending}
        onConfirm={() => remove.mutate()}
      />
    </div>
  );
}
