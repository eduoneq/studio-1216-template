import type { ReactNode } from "react";
import Link from "next/link";
import { Download, FileText, Link2Off } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Logo } from "@/components/layout/logo";
import { LEGAL_PATHS } from "@/lib/public-paths";
import { formatBytes } from "@/lib/format";

/**
 * 공유 링크 받기 화면(/s/[token]) — 로그인 없이 보는 사람에게 파일 이름·크기·만료일과 내려받기 하나만 보인다.
 * 음성·영상이면 그 자리에서 재생할 수 있다. 서버 컴포넌트(클라이언트 코드 없음).
 */
export function ShareFrame({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <header className="mx-auto flex w-full max-w-5xl items-center px-4 py-5 sm:px-8">
        <Logo height={20} />
      </header>
      <main className="mx-auto w-full max-w-xl flex-1 px-4 pb-16 pt-6 sm:px-8 sm:pt-12">{children}</main>
      <footer className="border-t px-4 py-6 text-xs text-muted-foreground sm:px-8">
        <nav className="mx-auto flex max-w-5xl flex-wrap items-center justify-center gap-x-5 gap-y-1" aria-label="안내">
          <Link href={LEGAL_PATHS.privacy} className="inline-flex min-h-9 items-center hover:text-foreground">
            개인정보 처리 안내
          </Link>
        </nav>
        <p className="mt-2 text-center">스튜디오1216</p>
      </footer>
    </div>
  );
}

export interface ShareFileView {
  fileName: string;
  sizeBytes: number;
  formatLabel: string;
  expiresAtLabel: string;
  downloadUrl: string;
  mediaUrl: string | null;
  mediaKind: "audio" | "video" | null;
}

export function ShareFileCard({ file }: { file: ShareFileView }) {
  return (
    <div className="grid gap-6" data-testid="share-file">
      <div className="grid gap-2">
        <h1 className="text-xl font-semibold">파일 받기</h1>
        <p className="text-md text-muted-foreground">스튜디오1216에서 보낸 파일이에요. 로그인 없이 받을 수 있어요.</p>
      </div>
      <section className="grid gap-4 rounded-xl border bg-card p-5" aria-label="받을 파일">
        <div className="flex min-w-0 items-start gap-3">
          <FileText className="mt-0.5 size-5 shrink-0 stroke-[1.75] text-muted-foreground" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="break-all text-base font-medium" data-testid="share-file-name">
              {file.fileName}
            </p>
            <p className="tabular mt-0.5 text-sm text-muted-foreground">
              {file.formatLabel} · {formatBytes(file.sizeBytes)}
            </p>
          </div>
        </div>
        {file.mediaUrl && file.mediaKind === "audio" ? (
          <audio controls preload="metadata" src={file.mediaUrl} className="w-full" aria-label={`${file.fileName} 듣기`} />
        ) : null}
        {file.mediaUrl && file.mediaKind === "video" ? (
          <video controls preload="metadata" src={file.mediaUrl} className="w-full rounded-lg bg-muted" aria-label={`${file.fileName} 보기`} />
        ) : null}
        <Button asChild size="lg" className="w-full">
          <a href={file.downloadUrl} download={file.fileName} data-testid="share-download">
            <Download aria-hidden /> 내려받기
          </a>
        </Button>
        <p className="tabular text-sm text-muted-foreground" data-testid="share-expires">
          {file.expiresAtLabel}까지 받을 수 있어요.
        </p>
      </section>
      <p className="text-sm text-muted-foreground">이 주소를 아는 사람은 누구나 파일을 받을 수 있어요. 다른 사람에게 다시 보내지 않도록 조심해 주세요.</p>
    </div>
  );
}

export function ShareGone() {
  return (
    <div className="grid gap-4" data-testid="share-gone">
      <Link2Off className="size-6 stroke-[1.75] text-muted-foreground" aria-hidden />
      <h1 className="text-xl font-semibold">링크가 만료됐거나 끊겼어요</h1>
      <p className="text-md text-muted-foreground">이 링크로는 더 이상 파일을 받을 수 없어요. 파일이 필요하면 보낸 분께 새 링크를 요청해 주세요.</p>
    </div>
  );
}
