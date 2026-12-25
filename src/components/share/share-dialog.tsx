"use client";

import * as React from "react";
import { Copy, Link2, Link2Off } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/input";
import { Select, Skeleton } from "@/components/ui/controls";
import { ErrorNotice } from "@/components/common/status";
import { errorMessage } from "@/lib/client/api";
import { formatDateTime } from "@/lib/format";
import { SHARE_DEFAULT_DAYS, SHARE_DURATION_DAYS, type ShareDurationDays } from "@/lib/share/catalog";
import type { ExportDTO, ProjectDTO } from "@/lib/types";
import { copyText, knownShareUrl, useCreateShareLink, useRevokeShareLink, useShareLinks } from "./use-share";

/**
 * 공유 링크 대화상자 (결정 A7) — 기간(1·7·30일) 고르기 · 만들기 · 복사 · 끊기, 이 파일의 살아 있는 링크 목록.
 * 서버는 링크 주소(토큰)를 저장하지 않는다. 주소는 만든 브라우저만 기억해 다시 복사할 수 있다.
 * `autoCopy` — 더보기 메뉴의 '공유 링크 복사'로 열면 이 브라우저가 아는 살아 있는 링크를, 없으면 새 7일 링크를 만들어 복사한다.
 */
export function ShareDialog({ project, exp, open, onOpenChange, autoCopy }: { project: ProjectDTO; exp: ExportDTO | null; open: boolean; onOpenChange: (open: boolean) => void; autoCopy?: boolean }) {
  const exportId = open ? (exp?.id ?? null) : null;
  const links = useShareLinks(project.id, exportId);
  const create = useCreateShareLink(project.id, exportId);
  const revoke = useRevokeShareLink(project.id, exportId);
  const [days, setDays] = React.useState<ShareDurationDays>(SHARE_DEFAULT_DAYS);
  const autoDone = React.useRef<string | null>(null);

  const live = React.useMemo(() => links.data ?? [], [links.data]);
  const known = React.useMemo(() => (open ? live.map((l) => ({ link: l, url: knownShareUrl(l.id) })) : []), [live, open]);
  const latest = known.find((k) => k.url) ?? null;

  const copy = React.useCallback(async (url: string, created: boolean) => {
    const ok = await copyText(url);
    if (ok) toast.success(created ? "공유 링크를 만들어 복사했어요." : "공유 링크를 복사했어요.", { description: "카카오톡·메일 등에 붙여 넣어 보낼 수 있어요." });
    else toast.message(created ? "공유 링크를 만들었어요." : "공유 링크", { description: "복사 버튼을 눌러 주소를 복사해 주세요." });
  }, []);

  const makeLink = React.useCallback(
    (d: ShareDurationDays, thenCopy: boolean) =>
      create.mutate(d, {
        onSuccess: (link) => {
          // 화면에 보이는 주소와 같게: 지금 연 앱 주소 기준(서버가 본 주소는 프록시에 따라 다를 수 있다)
          if (thenCopy) void copy(knownShareUrl(link.id) ?? link.url, true);
        },
        onError: (e) => toast.error(errorMessage(e)),
      }),
    [create, copy],
  );

  // 메뉴의 '공유 링크 복사'로 열었을 때 한 번만
  React.useEffect(() => {
    if (!open || !autoCopy || !exp || !links.isSuccess) return;
    if (autoDone.current === exp.id) return;
    autoDone.current = exp.id;
    if (latest?.url) void copy(latest.url, false);
    else makeLink(SHARE_DEFAULT_DAYS, true);
  }, [open, autoCopy, exp, links.isSuccess, latest, copy, makeLink]);

  React.useEffect(() => {
    if (!open) autoDone.current = null;
  }, [open]);

  const durationLabel = (d: number) => `${d}일`;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl" data-testid="share-dialog">
        <DialogHeader>
          <DialogTitle>공유 링크</DialogTitle>
          <DialogDescription className="break-all">{exp?.fileName}</DialogDescription>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">로그인 없이 이 파일을 받을 수 있는 주소예요. 주소를 아는 사람은 누구나 받을 수 있으니, 필요 없어지면 끊어 주세요.</p>

        <div className="grid gap-2">
          <Label htmlFor="share-days">기간</Label>
          <div className="flex flex-wrap items-center gap-2">
            <Select
              id="share-days"
              className="w-28"
              value={String(days)}
              onValueChange={(v) => setDays(Number(v) as ShareDurationDays)}
              options={SHARE_DURATION_DAYS.map((d) => ({ value: String(d), label: durationLabel(d) }))}
            />
            <Button onClick={() => makeLink(days, true)} loading={create.isPending} data-testid="share-create">
              <Link2 aria-hidden /> 링크 만들기
            </Button>
          </div>
        </div>

        {latest?.url ? (
          <div className="grid gap-1.5" data-testid="share-latest">
            <Label htmlFor="share-url">링크 주소</Label>
            <div className="flex min-w-0 items-center gap-2">
              <input
                id="share-url"
                readOnly
                value={latest.url}
                onFocus={(e) => e.currentTarget.select()}
                className="h-9 min-w-0 flex-1 rounded-lg border border-input bg-muted px-3 font-mono text-xs text-foreground focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/15"
                data-testid="share-url"
              />
              <Button variant="outline" onClick={() => void copy(latest.url!, false)} data-testid="share-copy">
                <Copy aria-hidden /> 복사
              </Button>
            </div>
            <p className="tabular text-xs text-muted-foreground">{formatDateTime(latest.link.expiresAt)}까지 열려요.</p>
          </div>
        ) : null}

        <section className="grid gap-2" aria-labelledby="share-live-title">
          <h3 id="share-live-title" className="flex items-baseline gap-2 text-sm font-semibold">
            살아 있는 링크
            {live.length ? <span className="tabular font-normal text-muted-foreground">{live.length}개</span> : null}
          </h3>
          {links.isLoading ? (
            <Skeleton className="h-14 rounded-lg" />
          ) : links.error ? (
            <ErrorNotice title="링크 목록을 불러오지 못했어요" error={{ code: "SHARE_LOAD_FAILED", message: errorMessage(links.error) }} />
          ) : live.length ? (
            <ul className="divide-y rounded-lg border" data-testid="share-links">
              {known.map(({ link, url }) => (
                <li key={link.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2" data-testid="share-link" data-link-id={link.id}>
                  <div className="min-w-0 flex-1 text-sm">
                    <p className="tabular">{formatDateTime(link.expiresAt)}까지</p>
                    <p className="tabular text-xs text-muted-foreground">
                      만든 때 {formatDateTime(link.createdAt)} · 내려받기 {link.downloadCount}번{url ? "" : " · 이 브라우저에서 만든 링크가 아니라 주소를 다시 볼 수 없어요"}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {url ? (
                      <Button size="sm" variant="ghost" className="h-9 sm:h-8" onClick={() => void copy(url, false)} aria-label="이 링크 복사">
                        <Copy aria-hidden /> <span className="hidden sm:inline">복사</span>
                      </Button>
                    ) : null}
                    <Button
                      size="sm"
                      variant="destructive-outline"
                      className="h-9 sm:h-8"
                      loading={revoke.isPending && revoke.variables === link.id}
                      onClick={() =>
                        revoke.mutate(link.id, {
                          onSuccess: () => toast.success("링크를 끊었어요.", { description: "이 주소로는 더 이상 받을 수 없어요." }),
                          onError: (e) => toast.error(errorMessage(e)),
                        })
                      }
                      data-testid="share-revoke"
                    >
                      <Link2Off aria-hidden /> 끊기
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground" data-testid="share-empty">
              아직 살아 있는 링크가 없어요.
            </p>
          )}
        </section>
      </DialogContent>
    </Dialog>
  );
}
