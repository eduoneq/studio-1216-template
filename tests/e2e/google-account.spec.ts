import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { MOCK_URL, resetMocks, setMock } from "./helpers";
import { parseMail } from "../mocks/mime-parse";

/**
 * 설정 > 구글 계정 연결 (가짜 구글 서버 tests/mocks/google.ts — 실제 구글은 부르지 않는다)
 * 연결 → 연결됨 → 문서 만들기·편집 권한 공유·PDF·임시보관함·바로 보내기 → 연결 끊기 → 토큰 만료 시 '다시 연결 필요'.
 */

const SHOTS = process.env.E2E_SHOT_DIR;

async function shot(page: Page, name: string) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false });
}

interface Inspect {
  docs: Array<{ id: string; name: string; mimeType: string; html: string }>;
  permissions: Array<{ email: string; role: string; notify: boolean }>;
  sent: Array<{ raw: string }>;
  drafts: Array<{ raw: string }>;
  revoked: string[];
  authRequests: Array<Record<string, string>>;
}

async function inspect(request: APIRequestContext): Promise<Inspect> {
  return (await request.get(`${MOCK_URL}/google/__inspect`)).json();
}

async function disconnectIfConnected(request: APIRequestContext) {
  await request.delete("/api/settings/google");
}

test.beforeEach(async ({ request }) => {
  await resetMocks(request);
  await disconnectIfConnected(request);
  await request.post(`${MOCK_URL}/google/__reset`);
});

async function connectViaUi(page: Page) {
  await page.goto("/settings?connect=google");
  const group = page.getByTestId("google-settings");
  await expect(group.getByTestId("google-state")).toHaveText("연결 필요");
  await expect(group.getByTestId("google-connect")).toBeFocused();
  await group.getByTestId("google-connect").click();
  // 가짜 구글 동의 화면
  await expect(page.getByTestId("mock-google-account")).toHaveText("hagojob101@gmail.com");
  await page.getByTestId("mock-google-allow").click();
  await expect(page).toHaveURL(/\/settings#google$/);
  await expect(group.getByTestId("google-state")).toHaveText("연결됨");
}

test("구글 계정: 연결 → 연결됨(계정 주소) → 원고 전달(문서·편집 권한·PDF·임시보관함·보내기) → 연결 끊기", async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto("/settings?connect=google");
  const group = page.getByTestId("google-settings");
  await expect(group.getByTestId("google-state")).toHaveText("연결 필요");
  await expect(group.getByTestId("google-status-detail")).toContainText("연결 전에는 구글로 아무것도 보내지 않아요");
  await shot(page, "google-needs-connect");

  // 연결 안내 복사 — 3단계 + 설정 바로가기
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await group.getByTestId("google-copy-guide").click();
  const guide = await page.evaluate(() => navigator.clipboard.readText());
  expect(guide).toContain("/settings?connect=google");
  expect(guide).toContain("1. 설정 화면을 열어요");
  expect(guide).toContain("3. 원고를 보낼 구글 계정을 고르고 '허용'을 눌러요.");

  await connectViaUi(page);
  await expect(group.getByTestId("google-status-email")).toHaveText("hagojob101@gmail.com");
  await expect(group.getByTestId("google-status-detail")).toContainText("구글 문서 만들기·공유 · Gmail 임시보관함·보내기");
  await expect(page.getByText("구글 계정을 연결했어요.")).toBeVisible();
  await shot(page, "google-connected");

  // 구글에 보낸 연결 요청: PKCE S256 · offline · 범위
  const auth = (await inspect(request)).authRequests.at(-1)!;
  expect(auth.code_challenge_method).toBe("S256");
  expect(auth.access_type).toBe("offline");
  expect(auth.scope).toBe("openid email https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/gmail.compose");
  expect(auth.redirect_uri).toMatch(/\/api\/settings\/google\/callback$/);

  // 원고 전달(원고 화면이 부를 어댑터를 시험 라우트로) — 임시보관함
  const caps = await (await request.get("/api/dev/google")).json();
  expect(caps.capabilities).toMatchObject({ googleDocs: true, gmailDraft: true, gmailSend: true, account: "hagojob101@gmail.com" });
  const draftRes = await request.post("/api/dev/google", {
    data: {
      title: "[하고잡] 김하늘 대표 인터뷰 원고",
      html: "<h1>하고잡 촬영 대본 — 김하늘 대표</h1><p>[오프닝] 안녕하세요.</p>",
      shareTo: ["guest@example.com", "hagojob101@gmail.com"],
      mail: { to: ["guest@example.com", "hagojob101@gmail.com"], subject: "[하고잡] 인터뷰 원고 전달드립니다", text: "원고를 보내 드려요.", attachPdf: true, mode: "draft", fromName: "하고잡" },
    },
  });
  expect(draftRes.ok(), await draftRes.text()).toBeTruthy();
  const draft = await draftRes.json();
  expect(draft.log.map((l: { step: string }) => l.step)).toEqual(["doc", "share", "pdf", "draft"]);
  expect(draft.log[1].message).toBe("편집 권한 공유: guest@example.com, hagojob101@gmail.com");
  expect(draft.log[3].message).toBe("Gmail 임시보관함에 넣음: guest@example.com, hagojob101@gmail.com (PDF 첨부)");
  expect(draft.pdfBytes).toBeGreaterThan(100);

  // 바로 보내기
  const sendRes = await request.post("/api/dev/google", {
    data: { title: "[하고잡] 원고 2", html: "<p>본문</p>", shareTo: [], mail: { to: ["guest@example.com"], subject: "[하고잡] 인터뷰 원고 전달드립니다", text: "원고예요.", attachPdf: true, mode: "send" } },
  });
  expect(sendRes.ok(), await sendRes.text()).toBeTruthy();
  const sent = await sendRes.json();
  expect(sent.messageId).toMatch(/^msg-/);

  const st = await inspect(request);
  expect(st.docs.map((d) => d.mimeType)).toEqual(["application/vnd.google-apps.document", "application/vnd.google-apps.document"]);
  expect(st.permissions.map((p) => [p.email, p.role])).toEqual([
    ["guest@example.com", "writer"],
    ["hagojob101@gmail.com", "writer"],
  ]);
  expect(st.drafts).toHaveLength(1);
  expect(st.sent).toHaveLength(1);
  const mail = parseMail(st.sent[0]!.raw);
  expect(mail.subject).toBe("[하고잡] 인터뷰 원고 전달드립니다");
  expect(mail.text).toContain(`문서 링크: ${sent.docUrl}`);
  expect(mail.attachments[0]!.filename).toBe("[하고잡] 원고 2.pdf");
  expect(mail.attachments[0]!.data.subarray(0, 5).toString("latin1")).toBe("%PDF-");

  // 새로 고치면 마지막 사용 시각이 보인다
  await page.reload();
  await expect(group.getByTestId("google-status-detail")).toContainText("마지막 사용");

  // 연결 끊기 — 확인 후 구글에 폐기 요청
  await group.getByTestId("google-disconnect").click();
  await page.getByRole("button", { name: "연결 끊기" }).last().click();
  await expect(page.getByText("구글 계정 연결을 끊었어요.")).toBeVisible();
  await expect(group.getByTestId("google-state")).toHaveText("연결 필요");
  expect((await inspect(request)).revoked.length).toBeGreaterThanOrEqual(1);
  const after = await (await request.get("/api/dev/google")).json();
  expect(after.capabilities).toMatchObject({ googleDocs: false, gmailSend: false });
});

test("구글 계정: 토큰이 만료·취소되면 '다시 연결 필요'로 바뀌고, 다시 연결하면 돌아온다 · 동의 화면에서 취소하면 사유를 보인다", async ({ page, request }) => {
  await connectViaUi(page);
  const group = page.getByTestId("google-settings");

  await setMock(request, { service: "google", refresh: "invalid_grant" });
  const res = await request.post("/api/dev/google", { data: { title: "원고", html: "<p>x</p>", shareTo: [], mail: null } });
  expect(res.status()).toBe(401);
  expect((await res.json()).error).toMatchObject({ code: "GOOGLE_RECONNECT", message: expect.stringContaining("다시 연결") });

  await page.reload();
  await expect(group.getByTestId("google-state")).toHaveText("다시 연결 필요");
  await expect(group.getByTestId("google-status-detail")).toContainText("만료되었거나 취소되었어요");
  await shot(page, "google-reconnect");

  // 다시 연결
  await setMock(request, { service: "google", refresh: "ok" });
  await group.getByTestId("google-connect").click();
  await page.getByTestId("mock-google-allow").click();
  await expect(group.getByTestId("google-state")).toHaveText("연결됨");

  // 동의 화면에서 취소
  await group.getByTestId("google-connect").click();
  await page.getByTestId("mock-google-deny").click();
  await expect(group.getByRole("alert")).toContainText("구글 화면에서 허용하지 않아 연결하지 않았어요");
  await expect(group.getByTestId("google-state")).toHaveText("연결됨");
  await expect(page).not.toHaveURL(/reason=/);
});

test("구글 계정: 개발자 설정 전에는 연결 버튼 대신 필요한 환경 변수와 리디렉션 URI 를 보인다 · 휴대폰 폭", async ({ page }) => {
  await page.route("**/api/settings/google", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    await route.fulfill({
      json: {
        google: {
          state: "unconfigured",
          configured: false,
          missingEnv: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"],
          redirectUri: "https://studio-1216.vercel.app/api/settings/google/callback",
          canSave: true,
          saveBlockedReason: null,
          email: null,
          connectedAt: null,
          lastUsedAt: null,
          scopes: [],
          capabilities: { googleDocs: false, gmailDraft: false, gmailSend: false },
          missingPermissions: [],
          problem: null,
          gmailMode: "compose",
        },
      },
    });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/settings#google");
  const group = page.getByTestId("google-settings");
  await expect(group.getByTestId("google-state")).toHaveText("개발자 설정 필요");
  await expect(group.getByTestId("google-status-detail")).toContainText("개발자 설정이 필요해요");
  await expect(group.getByText("GOOGLE_CLIENT_ID", { exact: true })).toBeVisible();
  await expect(group.getByTestId("google-redirect-uri")).toHaveText("https://studio-1216.vercel.app/api/settings/google/callback");
  await expect(group.getByTestId("google-connect")).toHaveCount(0);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await group.scrollIntoViewIfNeeded();
  await shot(page, "google-unconfigured-mobile");
});
