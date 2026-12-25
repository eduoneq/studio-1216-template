import { describe, expect, it, vi } from "vitest";

vi.mock("next/server", () => ({ connection: async () => undefined }));

import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { guests, preInterviewRequests, projects } from "@/lib/db/schema";
import { createPreInterviewRequest, listPreInterviewRequests, setPreInterviewStatus } from "@/lib/pre/repo";
import {
  addGuestToProject,
  confirmPreRequest,
  createDirectGuest,
  getBaselines,
  getGuest,
  getGuestSummary,
  getProjectMetrics,
  listConfirmedGuests,
  setBaselines,
  setProjectMetric,
  updateGuest,
} from "@/lib/guests/repo";
import { guestForAi } from "@/lib/guests/ai";
import { buildConfirmationMail } from "@/lib/guests/mail";
import { barRatio, summarizeMetrics } from "@/lib/guests/metrics";
import { deleteProject, getProject } from "@/lib/projects/repo";
import { getChannel } from "@/lib/channels/repo";
import { PATCH as patchGuestRoute } from "@/app/api/projects/[projectId]/guest/route";
import { PUT as putMetricRoute } from "@/app/api/projects/[projectId]/metrics/[kind]/route";

const APPLY = {
  name: "김하늘",
  contact: "010-1234-5678",
  email: "sky@example.com",
  topic: "퇴사 후 동네 빵집을 연 3년",
  story: "회사를 그만두고 빵집을 열기까지의 이야기를 하고 싶어요.",
  links: "instagram.com/skybakery",
  consentPersonal: true,
  consentVoice: true,
};

describe("출연 확정", () => {
  it("한 번에 인터뷰와 출연자 정보를 만들고, 신청은 '출연 확정'이 된다", () => {
    const req = createPreInterviewRequest(APPLY, "apply");
    const result = confirmPreRequest(req.id, { channelId: "ch_seedbooktalk" });
    const project = getProject(result.projectId)!;
    expect(project).toMatchObject({ title: "김하늘 인터뷰", interviewee: "김하늘", description: APPLY.topic });
    const guest = getGuest(project.id)!;
    expect(guest).toMatchObject({
      requestId: req.id,
      name: "김하늘",
      contact: "010-1234-5678",
      email: "sky@example.com",
      topic: APPLY.topic,
      story: APPLY.story,
      links: ["https://instagram.com/skybakery"],
      channelId: "ch_seedbooktalk",
      consentBy: "applicant",
      stage: "pre_interview",
    });
    expect(guest.consentPersonalAt).toBe(req.consentPersonalAt);
    expect(guest.consentRecordingAt).toBe(req.consentVoiceAt);
    expect(listPreInterviewRequests().find((r) => r.id === req.id)?.status).toBe("confirmed");
    expect(result.channel.name).toBe("북톡");
    // 두 번 확정하지 않는다 · 확정한 신청은 보류로 바꾸지 않는다
    expect(() => confirmPreRequest(req.id, { channelId: "ch_seedhagojob" })).toThrow(/이미 출연 확정/);
    expect(() => setPreInterviewStatus(req.id, "declined")).toThrow(/이미 출연 확정/);
    expect(listConfirmedGuests().find((g) => g.guest.projectId === project.id)).toMatchObject({ projectTitle: "김하늘 인터뷰", channelName: "북톡" });
  });

  it("중간에 실패하면 인터뷰·출연자 정보가 남지 않는다(트랜잭션)", () => {
    const req = createPreInterviewRequest({ ...APPLY, name: "롤백시험" }, "form");
    const before = getDb().select().from(projects).all().length;
    expect(() => confirmPreRequest(req.id, { channelId: "ch_missingchannel" })).toThrow(/채널/);
    // 신청이 사라진 뒤 확정하면 찾지 못해 실패 → 아무것도 만들지 않는다
    getDb().delete(preInterviewRequests).where(eq(preInterviewRequests.id, req.id)).run();
    expect(() => confirmPreRequest(req.id, { channelId: "ch_seedhagojob" })).toThrow(/신청을 찾을 수 없어요/);
    expect(getDb().select().from(projects).all().length).toBe(before);
  });

  it("출연자 정보 넣기에서 실패해도 만든 인터뷰를 되돌린다", () => {
    const req = createPreInterviewRequest({ ...APPLY, name: "중간실패" }, "form");
    const before = getDb().select().from(projects).all().length;
    // 인터뷰를 만든 다음 단계(출연자 정보 넣기)에서 실패시킨다
    const db = getDb();
    const original = db.insert.bind(db);
    const insertSpy = vi.spyOn(db, "insert").mockImplementation(((table: unknown) => {
      if (table === guests) throw new Error("출연자 정보 저장 실패(시험)");
      return original(table as never);
    }) as typeof db.insert);
    expect(() => confirmPreRequest(req.id, { channelId: "ch_seedhagojob" })).toThrow(/시험/);
    insertSpy.mockRestore();
    expect(getDb().select().from(projects).all().length).toBe(before);
    expect(listPreInterviewRequests().find((r) => r.id === req.id)?.status).toBe("received");
  });

  it("보류는 되돌릴 수 있고, 확정 뒤 인터뷰를 지우면 다시 확정할 수 있다", () => {
    const req = createPreInterviewRequest({ ...APPLY, name: "보류시험" }, "staff");
    expect(setPreInterviewStatus(req.id, "declined").status).toBe("declined");
    expect(setPreInterviewStatus(req.id, "received").status).toBe("received");
    const first = confirmPreRequest(req.id, { channelId: "ch_seedhagojob" });
    expect(getGuest(first.projectId)?.consentBy).toBe("staff");
    return deleteProject(first.projectId).then(() => {
      expect(listPreInterviewRequests().find((r) => r.id === req.id)?.status).toBe("reviewed");
      const again = confirmPreRequest(req.id, { channelId: "ch_seedhagojob" });
      expect(getGuest(again.projectId)?.requestId).toBe(req.id);
    });
  });

  it("확정 출연자 바로 추가 — 신청 없이 인터뷰와 출연자 정보, 담당자가 받은 동의만 기록", () => {
    const r = createDirectGuest({ name: "박바로", email: "park@example.com", topic: "동네 서점", channelId: "ch_seedwoorijip", consentPersonal: true });
    const g = getGuest(r.projectId)!;
    expect(g).toMatchObject({ requestId: null, name: "박바로", channelId: "ch_seedwoorijip", consentBy: "staff", consentRecordingAt: null });
    expect(g.consentPersonalAt).toBeGreaterThan(0);
    expect(() => createDirectGuest({ name: "", channelId: "ch_seedhagojob" })).toThrow(/이름/);
    expect(() => createDirectGuest({ name: "메일오류", email: "x@", channelId: "ch_seedhagojob" })).toThrow(/이메일/);
  });
});

describe("출연자 정보 고치기", () => {
  it("고친 칸만 저장하고, 이름은 인터뷰이 칸과 맞추며, 동의를 지우면 '동의 전'", () => {
    const req = createPreInterviewRequest({ ...APPLY, name: "이고침" }, "form");
    const { projectId } = confirmPreRequest(req.id, { channelId: "ch_seedhagojob" });
    const g = updateGuest(projectId, { name: "이고친", topic: "새 주제", links: "a.example.com\nhttps://b.example.com/x" });
    expect(g).toMatchObject({ name: "이고친", topic: "새 주제", email: "sky@example.com", links: ["https://a.example.com/", "https://b.example.com/x"] });
    expect(getProject(projectId)?.interviewee).toBe("이고친");
    const cleared = updateGuest(projectId, { consentPersonal: false, consentRecording: false });
    expect(cleared).toMatchObject({ consentPersonalAt: null, consentRecordingAt: null, consentBy: null });
    const rechecked = updateGuest(projectId, { consentPersonal: true });
    expect(rechecked.consentBy).toBe("staff");
    expect(updateGuest(projectId, { stage: "script_shoot" }).stage).toBe("script_shoot");
    expect(() => updateGuest(projectId, { email: "bad" })).toThrow(/이메일/);
  });

  it("PATCH 라우트는 칸 오류를 issues[0].path 로 알린다", async () => {
    const { projectId } = createDirectGuest({ name: "라우트", channelId: "ch_seedhagojob" });
    const ctx = { params: Promise.resolve({ projectId }) };
    const bad = await patchGuestRoute(new Request("http://x/api", { method: "PATCH", body: JSON.stringify({ links: "그냥 글" }), headers: { "content-type": "application/json" } }), ctx as never);
    expect(bad.status).toBe(400);
    expect((await bad.json()).error.issues[0].path).toEqual(["links"]);
    const ok = await patchGuestRoute(new Request("http://x/api", { method: "PATCH", body: JSON.stringify({ story: "새 이야기" }), headers: { "content-type": "application/json" } }), ctx as never);
    expect((await ok.json()).guest.story).toBe("새 이야기");
  });

  it("신청 없이 만든 인터뷰에 출연자 정보를 붙일 수 있다(하나만)", async () => {
    const { createProject } = await import("@/lib/projects/repo");
    const p = createProject({ title: "기존 인터뷰", interviewee: "최기존" });
    expect(getGuest(p.id)).toBeNull();
    const g = addGuestToProject(p.id);
    expect(g).toMatchObject({ name: "최기존", channelId: "ch_seedhagojob", consentPersonalAt: null });
    expect(() => addGuestToProject(p.id)).toThrow(/이미/);
  });
});

describe("guestForAi", () => {
  it("연락처·이메일·동의 기록을 넣지 않는다", () => {
    const { projectId } = createDirectGuest({
      name: "정비밀",
      contact: "010-9999-8888",
      email: "secret@example.com",
      topic: "주제",
      story: "이야기",
      links: "secret.example.com",
      channelId: "ch_seedhagojob",
      consentPersonal: true,
    });
    const g = getGuest(projectId)!;
    const forAi = guestForAi(g);
    expect(Object.keys(forAi).sort()).toEqual(["links", "name", "story", "topic"]);
    const text = JSON.stringify(forAi);
    expect(text).not.toContain("010-9999-8888");
    expect(text).not.toContain("secret@example.com");
    expect(text).not.toMatch(/consent|contact|email/);
  });
});

describe("출연 확정 안내 메일 초안", () => {
  it("채널 이름이 제목·본문에, 다음 단계(사전 인터뷰 링크)를 알린다", () => {
    const mail = buildConfirmationMail({ name: "김하늘", topic: "빵집 3년", email: "sky@example.com" }, getChannel("ch_seedhagojob"));
    expect(mail.subject).toBe("[하고잡] 출연 확정 안내드립니다");
    expect(mail.to).toBe("sky@example.com");
    expect(mail.body).toContain("김하늘님");
    expect(mail.body).toContain("하고잡 인터뷰");
    expect(mail.body).toContain("사전 인터뷰 링크");
    expect(mail.body).toContain("hagojob101@gmail.com");
    const noMail = buildConfirmationMail({ name: "김하늘", topic: "", email: "" }, getChannel("ch_seedbooktalk"));
    expect(noMail.subject).toContain("[북톡]");
    expect(noMail.body).toContain("답장");
    expect(noMail.body).not.toContain("인터뷰 주제:");
  });
});

describe("성과 기록", () => {
  it("평균·% 단축을 계산하고, 기록이 없으면 null", () => {
    const empty = summarizeMetrics([], { research: 1200, pre_interview: 90 });
    expect(empty).toMatchObject({ interviews: 0, research: { count: 0, avgMinutes: null, reductionPct: null }, preInterview: { avgMinutes: null } });
    const s = summarizeMetrics(
      [
        { projectId: "a", kind: "research", minutes: 300 },
        { projectId: "b", kind: "research", minutes: 500 },
        { projectId: "a", kind: "pre_interview", minutes: 30 },
        { projectId: "c", kind: "edit", minutes: 200 },
      ],
      { research: 1200, pre_interview: 90 },
    );
    expect(s.interviews).toBe(2);
    expect(s.research).toMatchObject({ count: 2, avgMinutes: 400, reductionPct: 67 });
    expect(s.preInterview).toMatchObject({ count: 1, avgMinutes: 30, reductionPct: 67 });
    expect(barRatio(s.research)).toBeCloseTo(400 / 1200);
    const slower = summarizeMetrics([{ projectId: "a", kind: "pre_interview", minutes: 120 }], { research: 1200, pre_interview: 90 });
    expect(slower.preInterview.reductionPct).toBe(-33);
    expect(barRatio(slower.preInterview)).toBe(1);
  });

  it("저장·지우기·기준값과 대시보드 요약(진행 현황)", async () => {
    const { projectId } = createDirectGuest({ name: "성과", channelId: "ch_seedhagojob" });
    expect(setProjectMetric(projectId, "research", 240)?.minutes).toBe(240);
    setProjectMetric(projectId, "research", 300);
    setProjectMetric(projectId, "edit", 50);
    expect(getProjectMetrics(projectId)).toMatchObject({ research: { minutes: 300 }, pre_interview: null, edit: { minutes: 50 } });
    expect(setProjectMetric(projectId, "edit", null)).toBeNull();
    expect(getProjectMetrics(projectId).edit).toBeNull();
    expect(() => setProjectMetric(projectId, "research", 0)).toThrow(/1분/);
    expect(getBaselines()).toEqual({ research: 1200, pre_interview: 90 });
    expect(setBaselines({ research: 1000 })).toEqual({ research: 1000, pre_interview: 90 });
    const summary = getGuestSummary();
    expect(summary.metrics.research.baselineMinutes).toBe(1000);
    expect(summary.metrics.research.count).toBeGreaterThanOrEqual(1);
    expect(summary.progress.preInterview).toBeGreaterThanOrEqual(1);
    const reviewBefore = summary.progress.review;
    createPreInterviewRequest({ ...APPLY, name: "검토대기" }, "form");
    expect(getGuestSummary().progress.review).toBe(reviewBefore + 1);
    setBaselines({ research: 1200 });

    const ctx = { params: Promise.resolve({ projectId, kind: "pre_interview" }) };
    const res = await putMetricRoute(new Request("http://x/api", { method: "PUT", body: JSON.stringify({ minutes: 45 }), headers: { "content-type": "application/json" } }), ctx as never);
    expect((await res.json()).metric.minutes).toBe(45);
    const bad = await putMetricRoute(new Request("http://x/api", { method: "PUT", body: JSON.stringify({ minutes: 45 }), headers: { "content-type": "application/json" } }), { params: Promise.resolve({ projectId, kind: "cooking" }) } as never);
    expect(bad.status).toBe(400);
  });
});
