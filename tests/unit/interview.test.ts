import { afterEach, describe, expect, it } from "vitest";
import { createProject } from "@/lib/projects/repo";
import { createInvite, inviteState, joinInvite, saveSession } from "@/lib/interview/repo";
import { followupReady, ttsReady } from "@/lib/interview/live";
import { resetConfigForTests } from "@/lib/server/config";

describe("가상 인터뷰", () => {
  afterEach(() => {
    delete process.env.TTS_API_KEY;
    delete process.env.OPENAI_API_KEY;
    delete process.env.STT_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    resetConfigForTests();
  });

  it("질문 순서와 제한 시간을 저장하고, 만료·1회 초대를 거절한다", () => {
    const project = createProject({ title: "가상" });
    const session = saveSession(project.id, {
      title: "1차",
      intro: "안내",
      followupEnabled: true,
      followupMax: 2,
      questions: [
        { prompt: "첫 질문", limitSec: 30 },
        { prompt: "둘째 질문", limitSec: 45 },
      ],
    });
    const invite = createInvite(session.id, { days: 1, once: true });
    expect(inviteState(invite)).toBe("open");
    const joined = joinInvite(invite.token, "김응답", true);
    expect(joined.questions.map((q) => q.prompt)).toEqual(["첫 질문", "둘째 질문"]);
    expect(joined.questions[1]!.limitSec).toBe(45);
    expect(() => joinInvite(invite.token, "다른 사람", true)).toThrow(/사용/);
    const expired = createInvite(session.id, { days: 1, once: false });
    expect(inviteState({ ...expired, expiresAt: Date.now() - 1 })).toBe("expired");
    expect(() => joinInvite(expired.token, "늦음", false)).toThrow(/동의/);
  });

  it("키가 없으면 꼬리질문과 OpenAI 음성은 꺼져 있다", () => {
    resetConfigForTests();
    expect(followupReady()).toBe(false);
    expect(ttsReady()).toBe(false);
  });
});
