import http from "node:http";
import { test, expect, type Page } from "@playwright/test";
import { MOCK_URL, createProjectViaApi, createProjectViaUi, mediaRow, resetMocks, uploadFiles } from "./helpers";

/** 녹음 탭 '고급 설정'을 펼쳐 '올리면 바로 받아쓰기'를 켜거나 끈다 */
async function setAutoTranscribe(page: Page, on: boolean) {
  const advanced = page.getByTestId("upload-advanced");
  await advanced.getByRole("button", { name: "고급 설정" }).click();
  const auto = advanced.getByRole("switch", { name: "올리면 바로 받아쓰기" });
  if (((await auto.getAttribute("aria-checked")) === "true") !== on) await auto.click();
  await expect(auto).toHaveAttribute("aria-checked", on ? "true" : "false");
}

/**
 * G1 보안 — 업로드 원본 처리(SEC-1), 원본 응답 형식(SEC-2), 요청 본문 한도(SEC-4), 대기열 취소(upload-queued-cancel-ignored).
 * (로그인 시도 제한 SEC-3 은 비밀번호가 켜진 서버가 필요해 tests/unit/g1-auth.test.ts 에서 라우트로 검증한다)
 */

const PORT = Number(process.env.E2E_PORT ?? 3216);

const dashManifest = (baseUrl: string) => `<?xml version="1.0" encoding="UTF-8"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="PT11S" minBufferTime="PT1S" profiles="urn:mpeg:dash:profile:isoff-on-demand:2011">
  <Period>
    <AdaptationSet mimeType="audio/mp4">
      <Representation id="a" bandwidth="64000" codecs="mp4a.40.2">
        <BaseURL>${baseUrl}</BaseURL>
      </Representation>
    </AdaptationSet>
  </Period>
</MPD>
`;

/** 길이를 알리지 않는(chunked) 큰 본문을 보낸다. 서버가 중간에 답하면 그 답을 돌려준다 */
function postChunked(path: string, totalBytes: number): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    let answered = false;
    const req = http.request(
      { hostname: "127.0.0.1", port: PORT, path, method: "POST", headers: { "Content-Type": "application/json", "Transfer-Encoding": "chunked" } },
      (res) => {
        answered = true;
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (c: string) => (body += c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
        res.on("error", () => resolve({ status: res.statusCode ?? 0, body }));
      },
    );
    req.on("error", (err) => {
      if (!answered) reject(err);
    });
    const chunk = Buffer.alloc(64 * 1024, "a");
    let sent = 0;
    req.write('{"title":"');
    const pump = () => {
      while (sent < totalBytes && !answered) {
        sent += chunk.length;
        if (!req.write(chunk)) {
          req.once("drain", pump);
          return;
        }
      }
      req.end('"}');
    };
    pump();
  });
}

test.describe("G1 보안", () => {
  test.beforeEach(async ({ request }) => {
    await resetMocks(request);
  });

  test("SEC-1 MP4 로 위장한 DASH 매니페스트는 사유와 함께 실패하고, 매니페스트가 가리킨 주소로 요청하지 않는다", async ({ page, request }) => {
    await createProjectViaUi(page, "G1 매니페스트 차단");
    await setAutoTranscribe(page, false);
    await page.getByTestId("upload-input").setInputFiles({
      name: "interview.mp4",
      mimeType: "video/mp4",
      buffer: Buffer.from(dashManifest(`${MOCK_URL}/ssrf-probe/internal-secret.mp4?from=studio-ffmpeg`)),
    });
    const row = mediaRow(page, "interview.mp4");
    await expect(row).toHaveAttribute("data-status", "failed", { timeout: 60_000 });
    const alert = row.getByRole("alert");
    await expect(alert).toHaveAttribute("data-error-code", "UNSUPPORTED_FORMAT");
    await expect(alert).toContainText("지원하지 않는 파일 형식이에요");
    await expect(alert).toContainText("재생 목록");
    // 감지된 형식과 허용 범위는 접힌 기술 상세에 남고, 서버 절대 경로는 보이지 않는다
    const id = (await row.getAttribute("data-media-id"))!;
    const media = (await (await request.get(`/api/media/${id}`)).json()).media as { error: { detail?: string | null }; hasAudio: boolean };
    expect(media.hasAudio).toBe(false);
    expect(media.error.detail ?? "").toContain("감지된 형식: dash");
    expect(media.error.detail ?? "").toContain("재생 목록·매니페스트");
    expect(media.error.detail ?? "").not.toMatch(/\/(tmp|home|data)\//);
    expect((await request.get(`/api/media/${id}/audio`)).status()).toBe(409);
    // 매니페스트의 BaseURL(목 서버)로 간 요청이 없다 (SSRF 없음)
    const log = (await (await request.get(`${MOCK_URL}/__mock/log?service=ssrf-probe`)).json()) as { requests: unknown[] };
    expect(log.requests).toEqual([]);
  });

  test("SEC-1 .m3u8 은 MIME 을 audio/mpeg 로 보내도 업로드할 수 없고, 슬롯에 직접 PUT 해도 거절된다", async ({ request }) => {
    const projectId = await createProjectViaApi(request, "G1 재생 목록 거절");
    const res = await request.post(`/api/projects/${projectId}/media`, { data: { name: "pwn.m3u8", size: 151, type: "audio/mpeg" } });
    expect(res.status()).toBe(201);
    const { media, uploadUrl } = (await res.json()) as { media: { id: string; status: string; error: { code: string } }; uploadUrl: string | null };
    expect(uploadUrl).toBeNull();
    expect([media.status, media.error.code]).toEqual(["failed", "UNSUPPORTED_TYPE"]);
    const put = await request.put(`/api/media/${media.id}/upload`, { data: "#EXTM3U\n#EXTINF:3.4,\n/etc/secret.mp3\n#EXT-X-ENDLIST\n", headers: { "Content-Type": "application/octet-stream" } });
    expect(put.status()).toBe(409);
  });

  test("SEC-2 text/html 로 신고하고 HTML 을 올려도 원본은 text/html 로 응답되지 않는다 (CSP sandbox)", async ({ request }) => {
    const projectId = await createProjectViaApi(request, "G1 원본 응답 형식");
    const html = "<!doctype html><script>document.title='PWNED';fetch('/api/projects')</script>";
    const created = await request.post(`/api/projects/${projectId}/media`, { data: { name: "x.mp4", size: Buffer.byteLength(html), type: "text/html" } });
    const { media, uploadUrl } = (await created.json()) as { media: { id: string; mimeType: string }; uploadUrl: string };
    expect(media.mimeType).toBe("video/mp4");
    expect((await request.put(uploadUrl, { data: Buffer.from(html), headers: { "Content-Type": "application/octet-stream" } })).ok()).toBeTruthy();
    const res = await request.get(`/api/media/${media.id}/file`);
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toBe("video/mp4");
    expect(res.headers()["x-content-type-options"]).toBe("nosniff");
    expect(res.headers()["content-security-policy"]).toMatch(/^sandbox\b/);
    expect(res.headers()["content-security-policy"]).toContain("default-src 'none'");
    expect(res.headers()["content-security-policy"]).not.toContain("allow-scripts");
    // 분석에 실패한(재생할 수 없는) 원본은 inline 으로 열리지 않는다
    expect(res.headers()["content-disposition"]).toMatch(/^attachment;/);
  });

  test("SEC-4 1MB 를 넘는 JSON 본문은 Content-Length·chunked 모두 413 이고, 서버는 계속 응답한다", async ({ request }) => {
    const big = await request.post("/api/projects", { data: { title: "큰 본문", description: "x".repeat(3 * 1024 * 1024) } });
    expect(big.status()).toBe(413);
    expect(((await big.json()) as { error: { code: string } }).error.code).toBe("PAYLOAD_TOO_LARGE");

    const chunked = await postChunked("/api/projects", 8 * 1024 * 1024);
    expect(chunked.status).toBe(413);
    expect(chunked.body).toContain("PAYLOAD_TOO_LARGE");

    // 공개 로그인 라우트도 본문을 끝없이 받지 않는다 (비밀번호가 꺼진 환경에서는 본문을 읽지 않고 바로 답한다)
    const login = await postChunked("/api/auth/login", 4 * 1024 * 1024);
    expect([200, 413]).toContain(login.status);

    expect((await request.get("/api/health")).ok()).toBeTruthy();
    const ok = await request.post("/api/projects", { data: { title: "보통 본문" } });
    expect(ok.status()).toBe(201);

    // 긴 녹음의 브라우저 Whisper 결과(전사본 전체)는 편집 저장과 같은 큰 한도 — 3MB 본문도 413 이 아니라 본문을 읽고 판단한다
    const segments = Array.from({ length: 120 }, (_, i) => ({ startMs: i * 1000, endMs: i * 1000 + 900, text: "가".repeat(9000) }));
    const imported = await request.post("/api/media/md_missing12345678/transcript/import", { data: { jobId: "jb_missing12345678", model: "Xenova/whisper-tiny", segments } });
    expect(imported.status()).toBe(404);
  });

  test("대기 중인 업로드를 취소하면 앞선 업로드가 끝난 뒤에도 올라가지 않는다", async ({ page }) => {
    await createProjectViaUi(page, "G1 대기열 취소");
    await setAutoTranscribe(page, false);

    // 앞선 두 업로드(동시 2개)를 붙잡아 세 번째가 대기열에 머물게 한다
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const puts: string[] = [];
    await page.route("**/api/media/*/upload**", async (route) => {
      puts.push(new URL(route.request().url()).pathname);
      await gate;
      await route.continue();
    });

    await uploadFiles(page, ["jfk-speech.mp3", "video-with-audio.mp4", "tone-3s.wav"]);
    const queued = mediaRow(page, "tone-3s.wav");
    await expect(queued).toContainText("대기 중이에요");
    await expect.poll(() => puts.length).toBe(2);
    const queuedId = (await queued.getAttribute("data-media-id"))!;

    await queued.getByRole("button", { name: "취소" }).click();
    await expect(queued).toHaveAttribute("data-status", "failed");
    await expect(queued.getByRole("alert")).toContainText("올리기를 취소했어요");

    release();
    await expect(mediaRow(page, "jfk-speech.mp3")).toHaveAttribute("data-status", "ready", { timeout: 60_000 });
    await expect(mediaRow(page, "video-with-audio.mp4")).toHaveAttribute("data-status", "ready", { timeout: 60_000 });
    await page.waitForTimeout(1500);

    expect(puts).toHaveLength(2);
    expect(puts.some((p) => p.includes(queuedId))).toBe(false);
    await expect(queued).toHaveAttribute("data-status", "failed");
    await expect(queued.getByRole("alert")).toHaveAttribute("data-error-code", "UPLOAD_CANCELED");
    const m = (await (await page.request.get(`/api/media/${queuedId}`)).json()).media as { status: string; uploadedBytes: number; transcription: { status: string } };
    expect([m.status, m.uploadedBytes, m.transcription.status]).toEqual(["failed", 0, "none"]);
  });
});
