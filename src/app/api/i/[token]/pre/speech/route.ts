import { apiRoute, json } from "@/lib/server/http";
import { AppError } from "@/lib/server/errors";
import { markSpeech, publicPreState } from "@/lib/pre-interview/repo";
import { readSpeechBody, transcribeSpeech } from "@/lib/pre-interview/speech";

type Ctx = RouteContext<"/api/i/[token]/pre/speech">;

// 응답 뒤 after() 로 대기 작업을 이어 처리하므로 다른 API 와 같은 300초로 둔다(짧으면 이어 받은 작업이 중간에 잘린다)
export const maxDuration = 300;

/**
 * '말로 답하기' — 본문은 녹음(audio/webm·audio/mp4 등), ?key=q:<질문 id> 또는 f:<꼬리 질문 id>.
 * 녹음은 메모리에서 받아쓰기 서버로만 넘기고 저장하지 않는다. 결과 글을 돌려주면 화면이 답 칸에 넣는다(자동 저장은 화면이 한다).
 */
export const POST = apiRoute<Ctx>(async (req, ctx) => {
  const token = (await ctx.params).token;
  const key = new URL(req.url).searchParams.get("key") ?? "";
  const state = publicPreState(token);
  if (state.state !== "open" || !state.run?.consented || state.run.status !== "in_progress") {
    await req.body?.cancel().catch(() => undefined);
    throw new AppError("NOT_STARTED", "동의하고 시작한 뒤 말로 답할 수 있어요.", { status: 409 });
  }
  if (!state.items.some((i) => i.key === key)) {
    await req.body?.cancel().catch(() => undefined);
    throw new AppError("NOT_FOUND", "질문을 찾을 수 없어요.", { status: 404 });
  }
  // 녹음은 이 요청의 메모리에만 있다 — 파일·Blob·녹음 목록에 쓰지 않는다
  const buffer = await readSpeechBody(req);
  try {
    const text = await transcribeSpeech(buffer, req.headers.get("content-type"), req.signal);
    markSpeech(token, key, "done");
    return json({ text });
  } catch (err) {
    try {
      markSpeech(token, key, "failed");
    } catch {
      /* 답변지가 그 사이 닫혔다 */
    }
    throw err;
  }
}, { public: true });
