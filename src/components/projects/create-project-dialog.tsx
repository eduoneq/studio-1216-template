"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, Input, Textarea } from "@/components/ui/input";
import { api, ApiError, errorMessage } from "@/lib/client/api";
import { qk } from "@/lib/client/queries";
import type { ProjectDTO } from "@/lib/types";

export interface ProjectFormValues {
  title: string;
  interviewee: string;
  interviewer: string;
  interviewDate: string;
  description: string;
  tags: string;
  glossary: string;
}

export function toFormValues(p?: ProjectDTO | null): ProjectFormValues {
  return {
    title: p?.title ?? "",
    interviewee: p?.interviewee ?? "",
    interviewer: p?.interviewer ?? "",
    interviewDate: p?.interviewDate ?? "",
    description: p?.description ?? "",
    tags: p?.tags.join(", ") ?? "",
    glossary: p?.glossary ?? "",
  };
}

export function toPayload(v: ProjectFormValues) {
  return {
    title: v.title.trim(),
    interviewee: v.interviewee,
    interviewer: v.interviewer,
    interviewDate: v.interviewDate || null,
    description: v.description,
    tags: v.tags
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean),
    glossary: v.glossary,
  };
}

export function ProjectFields({
  values,
  onChange,
  errors,
  autoFocus = false,
}: {
  values: ProjectFormValues;
  onChange: (v: ProjectFormValues) => void;
  errors?: Partial<Record<keyof ProjectFormValues, string>>;
  /** 새 프로젝트 대화상자에서만 이름 칸에 바로 초점을 둔다(개요 탭에서는 초점을 빼앗지 않는다) */
  autoFocus?: boolean;
}) {
  const set = (k: keyof ProjectFormValues) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => onChange({ ...values, [k]: e.target.value });
  return (
    <div className="grid gap-4">
      <Field label="인터뷰 이름 *" htmlFor="pf-title" error={errors?.title}>
        <Input id="pf-title" value={values.title} onChange={set("title")} placeholder="예: 김대표 창업 인터뷰" maxLength={120} autoFocus={autoFocus} aria-invalid={Boolean(errors?.title)} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="인터뷰이" htmlFor="pf-interviewee">
          <Input id="pf-interviewee" value={values.interviewee} onChange={set("interviewee")} placeholder="이야기하는 사람" maxLength={120} />
        </Field>
        <Field label="진행자" htmlFor="pf-interviewer">
          <Input id="pf-interviewer" value={values.interviewer} onChange={set("interviewer")} placeholder="질문하는 사람" maxLength={120} />
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="인터뷰 날짜" htmlFor="pf-date">
          <Input id="pf-date" type="date" value={values.interviewDate} onChange={set("interviewDate")} />
        </Field>
        <Field label="태그" htmlFor="pf-tags" hint="쉼표로 구분">
          <Input id="pf-tags" value={values.tags} onChange={set("tags")} placeholder="창업, 로컬, 2026" />
        </Field>
      </div>
      <Field label="메모" htmlFor="pf-desc">
        <Textarea id="pf-desc" value={values.description} onChange={set("description")} rows={2} placeholder="인터뷰 목적·배경" maxLength={2000} />
      </Field>
      <Field label="용어 힌트 (선택)" htmlFor="pf-glossary" hint="고유명사·전문용어를 적어 두면 받아쓰기에 힌트로 전달돼요.">
        <Textarea id="pf-glossary" value={values.glossary} onChange={set("glossary")} rows={2} placeholder="예: 스튜디오1216, 053메타, 유로사" maxLength={2000} />
      </Field>
    </div>
  );
}

export function CreateProjectButton({ className, label = "새 인터뷰", variant = "default" }: { className?: string; label?: string; variant?: "default" | "outline" | "secondary" }) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button className={className} variant={variant} onClick={() => setOpen(true)}>
        <Plus /> {label}
      </Button>
      <CreateProjectDialog open={open} onOpenChange={setOpen} />
    </>
  );
}

export function CreateProjectDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>새 인터뷰</DialogTitle>
          <DialogDescription>이름만 정하면 바로 녹음을 올릴 수 있어요. 인터뷰이·날짜 같은 정보는 나중에 &lsquo;정보&rsquo;에서 적어요.</DialogDescription>
        </DialogHeader>
        {/* DialogContent 는 닫힐 때 언마운트되므로 열 때마다 폼 상태가 초기화된다 */}
        <CreateProjectForm onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function CreateProjectForm({ onDone }: { onDone: () => void }) {
  const router = useRouter();
  const qc = useQueryClient();
  const [values, setValues] = React.useState<ProjectFormValues>(toFormValues());
  const [errors, setErrors] = React.useState<Partial<Record<keyof ProjectFormValues, string>>>({});

  const create = useMutation({
    mutationFn: (v: ProjectFormValues) => api<{ project: ProjectDTO }>("/api/projects", { method: "POST", json: toPayload(v) }).then((r) => r.project),
    onSuccess: (p) => {
      void qc.invalidateQueries({ queryKey: qk.projectsAll });
      void qc.invalidateQueries({ queryKey: qk.dashboard });
      toast.success("인터뷰를 만들었어요.");
      onDone();
      router.push(`/projects/${p.id}?tab=files`);
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === "VALIDATION") setErrors({ title: "이름을 확인해 주세요." });
      toast.error(errorMessage(err));
    },
  });

  return (
        <form
          className="grid gap-5"
          onSubmit={(e) => {
            e.preventDefault();
            if (!values.title.trim()) {
              setErrors({ title: "인터뷰 이름을 적어 주세요." });
              return;
            }
            create.mutate(values);
          }}
        >
          <Field label="인터뷰 이름" htmlFor="new-title" error={errors.title}>
            <Input
              id="new-title"
              value={values.title}
              onChange={(e) => setValues({ ...values, title: e.target.value })}
              placeholder="예: 김대표 창업 인터뷰"
              maxLength={120}
              autoFocus
              aria-invalid={Boolean(errors.title)}
            />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onDone}>
              취소
            </Button>
            <Button type="submit" loading={create.isPending}>
              만들기
            </Button>
          </DialogFooter>
        </form>
  );
}
