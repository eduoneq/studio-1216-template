import { describe, expect, it } from "vitest";
import { createPreInterviewRequest, listPreInterviewRequests, setPreInterviewStatus } from "@/lib/pre/repo";

const base = {
  name: "김인터뷰",
  contact: "kim@example.com",
  organization: "스튜디오",
  role: "대표",
  topic: "첫 매장 이야기",
  story: "오픈 첫해에 있었던 일을 중심으로 말하고 싶습니다.",
  scheduleNote: "다음 주 오후",
  consentPersonal: true,
  consentVoice: true,
};

describe("사전 인터뷰 신청", () => {
  it("동의 없이 저장하지 않고, 동의하면 목록에 남긴다", () => {
    expect(() => createPreInterviewRequest({ ...base, consentPersonal: false })).toThrow(/개인정보/);
    expect(() => createPreInterviewRequest({ ...base, consentVoice: false })).toThrow(/음성/);
    expect(() => createPreInterviewRequest({ ...base, contact: "이름만" })).toThrow(/이메일|전화/);
    const row = createPreInterviewRequest(base);
    expect(row.status).toBe("received");
    expect(listPreInterviewRequests().some((item) => item.id === row.id)).toBe(true);
    expect(setPreInterviewStatus(row.id, "reviewed").status).toBe("reviewed");
  });
});
