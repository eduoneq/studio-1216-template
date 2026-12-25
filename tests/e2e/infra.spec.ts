import { test, expect } from "@playwright/test";
import { seed, SAMPLE_SEGMENTS, MOCK_URL } from "./helpers";

test("테스트 인프라: 시드 API 와 목 서버", async ({ request }) => {
  const s = await seed(request, { title: "시드 확인", audioFixture: "jfk-speech.mp3", segments: SAMPLE_SEGMENTS });
  expect(s.media?.originalName).toBe("jfk-speech.mp3");
  expect(s.transcript?.segments).toHaveLength(SAMPLE_SEGMENTS.length);
  const t = await request.get(`/api/media/${s.media!.id}/transcript`);
  expect((await t.json()).transcript.version).toBe(1);
  const peaks = await request.get(`/api/media/${s.media!.id}/peaks`);
  expect(((await peaks.json()).peaks as number[]).length).toBeGreaterThan(50);
  const health = await request.get(`${MOCK_URL}/health`);
  expect(health.ok()).toBeTruthy();
});
