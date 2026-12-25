"use client";

import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/input";
import { api, errorMessage } from "@/lib/client/api";
import type { MailStatusDTO } from "@/lib/mail/catalog";
import { isEmail } from "@/lib/pre-interview/shared";
import type { PreSheetDTO } from "@/lib/types";
import { preSheetKey } from "./use-pre-sheet";

/**
 * 안내 메일 보내기 — 받는 사람(출연자 정보 이메일을 미리 채움)과 보낼 글을 확인하고 보낸다.
 * 설정 › 메일 보내기에 연결한 계정으로 가고, 보내면 진행 단계 '출연자에게 보내기'가 켜진다.
 */
export function InviteMailDialog({
  open,
  onOpenChange,
  projectId,
  mail,
  sender,
  defaultTo,
  onSent,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  projectId: string;
  mail: { subject: string; body: string };
  sender: MailStatusDTO;
  defaultTo: string;
  onSent: (to: string) => void;
}) {
  const qc = useQueryClient();
  const [to, setTo] = React.useState(defaultTo);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const v = to.trim();
    if (!isEmail(v)) {
      setError(v ? "이메일 주소를 확인해 주세요." : "받는 사람 이메일을 넣어 주세요.");
      return;
    }
    setBusy(true);
    try {
      const res = await api<{ sent: { to: string }; sheet: PreSheetDTO }>(`/api/projects/${projectId}/pre-interview/link/mail`, { method: "POST", json: { to: v } });
      qc.setQueryData(preSheetKey(projectId), res.sheet);
      toast.success("안내 메일을 보냈어요", { description: res.sent.to });
      onSent(res.sent.to);
      onOpenChange(false);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg" data-testid="pre-mail-dialog">
        <DialogHeader>
          <DialogTitle>안내 메일 보내기</DialogTitle>
          <DialogDescription>설정 › 메일 보내기에 연결한 계정으로 보내요. 보내면 진행 단계가 ‘출연자에게 보내기’로 넘어가요.</DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={submit} noValidate>
          <p className="text-sm text-muted-foreground">
            보내는 주소 <span className="break-all text-foreground">{sender.fromName ? `${sender.fromName} <${sender.address}>` : sender.address}</span>
          </p>
          <Field label="받는 사람" htmlFor="pre-mail-to" error={error} hint="출연자 정보의 이메일을 미리 채웠어요. 원고 받을 이메일이 비어 있으면 이 주소로 채워요.">
            <Input
              id="pre-mail-to"
              type="email"
              value={to}
              maxLength={254}
              autoComplete="off"
              aria-invalid={error ? true : undefined}
              onChange={(e) => {
                setTo(e.target.value);
                if (error) setError(null);
              }}
              placeholder="name@example.com"
              data-testid="pre-mail-to"
            />
          </Field>
          <div className="grid gap-2 rounded-lg border bg-background px-3.5 py-3 text-sm" data-testid="pre-mail-dialog-preview">
            <p className="font-medium">제목: {mail.subject}</p>
            <p className="max-h-56 overflow-y-auto whitespace-pre-line break-words text-muted-foreground [overflow-wrap:anywhere]">{mail.body}</p>
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              닫기
            </Button>
            <Button type="submit" loading={busy} data-testid="pre-mail-submit">
              보내기
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
