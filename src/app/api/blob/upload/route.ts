import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { connection } from "next/server";
import { readSessionFromCookieHeader, verifySessionValue } from "@/lib/server/auth";
import { getConfig } from "@/lib/server/config";
import { getMedia } from "@/lib/media/repo";
import { mediaBelongsToInvite } from "@/lib/interview/repo";
import { blobKey, mediaDir, sanitizeExt } from "@/lib/server/storage";

// 응답 뒤 after() 로 대기 작업을 이어 처리하므로 다른 API 와 같은 300초로 둔다(짧으면 이어 받은 작업이 중간에 잘린다)
export const maxDuration = 300;

/**
 * 브라우저가 Vercel Blob 으로 원본을 직접 올릴 때 토큰을 발급한다.
 * 완료 웹훅은 세션 쿠키가 없으므로, 레코드 반영은 클라이언트의 /complete 가 맡는다.
 */
export async function POST(req: Request): Promise<Response> {
  await connection();
  const body = (await req.json()) as HandleUploadBody;
  try {
    const jsonResponse = await handleUpload({
      body,
      request: req,
      onBeforeGenerateToken: async (pathname, clientPayload) => {
        let mediaId = "";
        let inviteToken = "";
        try {
          const payload = JSON.parse(clientPayload || "{}") as { mediaId?: string; inviteToken?: string };
          mediaId = String(payload.mediaId ?? "");
          inviteToken = String(payload.inviteToken ?? "");
        } catch {
          throw new Error("올리기 정보가 올바르지 않아요.");
        }
        const session = readSessionFromCookieHeader(req.headers.get("cookie"));
        const loggedIn = verifySessionValue(session);
        if (!loggedIn && !mediaBelongsToInvite(inviteToken, mediaId)) {
          throw new Error("로그인이 필요해요.");
        }
        const media = getMedia(mediaId);
        if (!media || (media.status !== "pending" && media.status !== "uploading")) {
          throw new Error("올릴 수 있는 녹음이 아니에요. 이미 올렸거나 취소한 녹음일 수 있어요.");
        }
        const expected = blobKey(`${mediaDir(media.projectId, media.id)}/original.${sanitizeExt(media.ext)}`);
        if (pathname !== expected) {
          throw new Error("올릴 위치가 맞지 않아요.");
        }
        return {
          addRandomSuffix: false,
          allowOverwrite: true,
          maximumSizeInBytes: getConfig().maxUploadBytes,
          tokenPayload: clientPayload,
        };
      },
    });
    return Response.json(jsonResponse);
  } catch (err) {
    const message = err instanceof Error ? err.message : "올리기를 시작하지 못했어요.";
    const status = message.includes("로그인") ? 401 : 400;
    return Response.json({ error: { code: "BLOB_UPLOAD", message } }, { status });
  }
}
