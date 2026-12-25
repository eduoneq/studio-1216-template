import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from "next/server";
import { Skeleton } from "@/components/ui/controls";
import { ShareFileCard, ShareFrame, ShareGone } from "@/components/share/share-page";
import { EXPORT_FORMAT_INFO } from "@/lib/exports/catalog";
import { formatDocDateTime, resolveTimeZone } from "@/lib/exports/time";
import { SHARE_API_PREFIX } from "@/lib/share/catalog";
import { resolveShareToken, shareMediaKind } from "@/lib/share/service";

export const metadata: Metadata = {
  title: "파일 받기",
  robots: { index: false, follow: false, nocache: true },
  referrer: "no-referrer",
};

/** 공유 링크 받기 (로그인 없음) — 없는·만료된·끊긴 링크는 모두 같은 안내 */
async function ShareContent({ params }: { params: Promise<{ token: string }> }) {
  await connection();
  const { token } = await params;
  const found = resolveShareToken(token);
  if (!found) return <ShareGone />;
  const { link, exp } = found;
  const kind = shareMediaKind(exp.mimeType);
  const base = `${SHARE_API_PREFIX}${token}`;
  return (
    <ShareFileCard
      file={{
        fileName: exp.fileName,
        sizeBytes: exp.sizeBytes,
        formatLabel: EXPORT_FORMAT_INFO[exp.format]?.label ?? exp.format.toUpperCase(),
        expiresAtLabel: formatDocDateTime(link.expiresAt, resolveTimeZone(process.env.STUDIO_TIMEZONE)),
        downloadUrl: base,
        mediaUrl: kind ? `${base}?inline=1` : null,
        mediaKind: kind,
      }}
    />
  );
}

export default function SharePage({ params }: PageProps<"/s/[token]">) {
  return (
    <ShareFrame>
      <Suspense
        fallback={
          <div className="grid gap-4" aria-busy="true" aria-label="파일 정보를 불러오는 중">
            <Skeleton className="h-7 w-32" />
            <Skeleton className="h-48 rounded-xl" />
          </div>
        }
      >
        <ShareContent params={params} />
      </Suspense>
    </ShareFrame>
  );
}
