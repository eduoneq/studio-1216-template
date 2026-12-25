import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { startMockSmtp, type MockSmtp } from "../mocks/smtp";

vi.mock("next/server", () => ({ connection: async () => undefined }));

/**
 * 사전 인터뷰를 실제 Postgres 에서 확인한다 — drizzle-pg 0000~0011 을 빈 DB 에 모두 적용한 뒤
 * 채널 고정 링크·출연자 답(자동 저장·보내기)·데모 노트·승인·검수 저장·질문지 가져오기·넣기(리서치 표)·안내 메일(sharedAt)·성과 기록(pre_interview).
 * 로컬 Postgres 가 STUDIO_PG_URL 로 열려 있을 때만 실행한다(`npm test` 는 건너뜀).
 */
const url = process.env.STUDIO_PG_URL;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "studio-pg-pre-"));
const ENV_USER = "env-user@example.com";
const ENV_PASS = "env-pass-pg-5678";
let smtp: MockSmtp | null = null;

describe.skipIf(!url)("Postgres — 사전 인터뷰", () => {
  afterAll(async () => {
    const { closeDbForTests } = await import("@/lib/db/client");
    closeDbForTests();
    await smtp?.close();
    for (const k of ["SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASS", "SMTP_FROM", "STUDIO_MAIL_TEST_SMTP"]) delete process.env[k];
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("마이그레이션 0000~0011 이 모두 적용되고, 링크·답·노트·승인·검수·질문지·안내 메일·성과 기록이 Postgres 에서 그대로 돈다", async () => {
    process.env.DATABASE_URL = url;
    process.env.DATA_DIR = dir;
    process.env.JOB_WORKER_ENABLED = "false";
    process.env.LLM_PROVIDER = "demo";
    delete process.env.ANTHROPIC_API_KEY;
    const { resetConfigForTests } = await import("@/lib/server/config");
    resetConfigForTests();
    const { closeDbForTests, getSqlite } = await import("@/lib/db/client");
    closeDbForTests();
    getSqlite().exec("TRUNCATE projects CASCADE");

    // 마이그레이션 표 — 0000~0011(0009 자리는 비어 있음)이 모두 적용됐는지
    const tables = getSqlite()
      .prepare("SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'")
      .all()
      .map((r) => String((r as { table_name: string }).table_name));
    for (const t of ["interview_sessions", "interview_invites", "interview_runs", "interview_answers", "pre_interview_notes", "research", "guests", "channels", "project_metrics", "mail_settings", "share_links", "scripts", "delivery_logs", "google_accounts"]) {
      expect(tables).toContain(t);
    }

    const { createProject } = await import("@/lib/projects/repo");
    const { claimNextJob } = await import("@/lib/jobs/queue");
    const pre = await import("@/lib/pre-interview/repo");
    const note = await import("@/lib/pre-interview/note");
    const { preInterviewNoteHandler } = await import("@/lib/pre-interview/note-job");
    const { exportPreInterviewNote } = await import("@/lib/pre-interview/note-export");
    const { buildSheet } = await import("@/lib/pre-interview/sheet");
    const { appendQuestionToQuestionnaire } = await import("@/lib/pre-interview/questionnaire-bridge");
    const { sendInviteMail } = await import("@/lib/pre-interview/invite-mail");
    const { saveResearchEdits, getResearchDTO } = await import("@/lib/research/repo");
    const { emptyContent, newManualQuestion } = await import("@/lib/research/shared");
    const { addGuestToProject, updateGuest, setProjectMetric, getProjectMetrics } = await import("@/lib/guests/repo");
    const review = await import("@/lib/review");
    const { PUT: importRoute } = await import("@/app/api/projects/[projectId]/pre-interview/questionnaire/route");

    const project = createProject({ title: "PG 사전 인터뷰", interviewee: "김하늘" });
    addGuestToProject(project.id, { name: "김하늘" });
    updateGuest(project.id, { email: "haneul@example.com" });
    expect(buildSheet(project.id).guest).toEqual({ name: "김하늘", email: "haneul@example.com" });
    // 채널은 channels 표(시드 하고잡이 기본)에서 읽는다
    expect(buildSheet(project.id).channels[0]).toMatchObject({ slug: "hagojob", name: "하고잡" });

    // 준비 탭 질문지(채택 2 + 채택 안 함 1) → 가져오기
    const draft = saveResearchEdits(project.id, {
      baseVersion: 0,
      content: {
        ...emptyContent(),
        questions: [
          { ...newManualQuestion("intro"), question: "처음 가게 문을 연 날을 기억하세요?", origin: "ai" },
          { ...newManualQuestion("crisis"), question: "가장 힘들었던 해는 언제였나요?", origin: "ai" },
          { ...newManualQuestion("present"), question: "채택하지 않은 질문", origin: "ai", adopted: false },
        ],
      },
    });
    const imported = (await (await importRoute(new Request("http://127.0.0.1/api", { method: "PUT" }), { params: Promise.resolve({ projectId: project.id }) })).json()) as {
      added: number;
      approved: boolean;
    };
    expect(imported).toMatchObject({ added: 2, approved: false });

    // 검수 → 링크(채널 고정) → 출연자 시작·답·보내기
    pre.setReviewed(project.id, true);
    const invite = pre.createPreLink(project.id, { channelSlug: "hagojob", respondentName: "김하늘" });
    expect(() => pre.createPreLink(project.id, { channelSlug: "booktalk" })).toThrow(/채널을 바꿀 수 없어요/);
    pre.joinPre(invite.token, { consent: true });
    const keys = pre.publicPreState(invite.token).items.map((i) => i.key);
    const LONG = "회사를 그만두던 날 버스 창밖으로 빵집 불빛이 보였어요. 그날 처음으로 내 가게를 열어야겠다고 마음먹었어요.";
    pre.saveRespondentAnswer(invite.token, { key: keys[0], text: LONG, step: keys[1] });
    pre.saveRespondentAnswer(invite.token, { key: keys[1], text: "첫 겨울이요. 손님이 하루 세 명이었어요.", step: "confirm" });
    expect(pre.publicPreState(invite.token).run).toMatchObject({ lastStep: "confirm", consented: true });

    // 안내 메일 — 시험 SMTP 로 보내고 sharedAt·원고 받을 이메일이 Postgres 에 남는다
    smtp = await startMockSmtp({ users: { [ENV_USER]: ENV_PASS } });
    process.env.STUDIO_ENABLE_TEST_ROUTES = "1";
    process.env.STUDIO_MAIL_TEST_SMTP = `127.0.0.1:${smtp.port}`;
    Object.assign(process.env, { SMTP_HOST: "smtp.example.com", SMTP_PORT: "587", SMTP_USER: ENV_USER, SMTP_PASS: ENV_PASS, SMTP_FROM: `스튜디오1216 <${ENV_USER}>` });
    await sendInviteMail(project.id, { to: "haneul@example.com", origin: "https://studio.example.com" });
    const [mail] = await smtp.waitFor(1);
    expect(mail!.parsed.text).toContain(`https://studio.example.com/i/${invite.token}?ch=hagojob`);
    let sheet = buildSheet(project.id);
    expect(sheet.invite).toMatchObject({ respondentEmail: "haneul@example.com", sharedAt: expect.any(Number) });
    expect(sheet.invite!.sharedAt!).toBeGreaterThan(1_700_000_000_000);
    expect(sheet.stages.find((s) => s.key === "send")!.done).toBe(true);

    pre.submitPre(invite.token, "haneul@example.com");
    sheet = buildSheet(project.id);
    expect(sheet.run).toMatchObject({ status: "completed", manuscriptEmail: "haneul@example.com" });
    expect(sheet.progress).toMatchObject({ answered: 2, total: 2 });

    // 데모 노트 → 승인 → 검수 저장 → 내보내기
    note.startNoteGeneration(project.id);
    const job = claimNextJob("pre_interview_note")!;
    await preInterviewNoteHandler.run({ job, signal: new AbortController().signal, progress: () => undefined, setExternalId: () => undefined });
    let dto = note.getNoteDTO(project.id);
    expect(dto).toMatchObject({ status: "ready", isDemo: true });
    expect(dto.content!.quotes.length).toBeGreaterThan(0);
    await expect(review.saveReviewItem(project.id, "preInterview.notes")).rejects.toMatchObject({ status: 409 });
    dto = note.approveNote(project.id, true);
    expect(dto.approvedAt).toBeGreaterThan(1_700_000_000_000);
    const saved = await review.saveReviewItem(project.id, "preInterview.notes");
    expect(saved).toMatchObject({ scope: "review", format: "md" });
    const md = await exportPreInterviewNote(project.id, "md");
    expect(md.fileName).toContain("사전인터뷰노트");

    // 노트의 추가 질문 → 준비 탭 질문지 끝에 넣기(직접 추가, 질문지 승인 풀림)
    const approved = saveResearchEdits(project.id, { baseVersion: draft.version, approval: { questions: true } });
    expect(approved.approval.questions).toEqual(expect.any(Number));
    const appended = appendQuestionToQuestionnaire(project.id, "첫 겨울 손님 세 명이던 날 무엇을 했나요?", "손님이 하루 세 명이었어요.");
    expect(appended).toMatchObject({ linked: true, value: { added: true, approvalReleased: true } });
    const research = getResearchDTO(project.id)!;
    expect(research.approval.questions).toBeNull();
    expect(research.content.questions.at(-1)).toMatchObject({ origin: "manual", question: "첫 겨울 손님 세 명이던 날 무엇을 했나요?" });
    expect(appendQuestionToQuestionnaire(project.id, "첫 겨울 손님 세 명이던 날 무엇을 했나요", "")).toMatchObject({ value: { added: false } });

    // 성과 기록 — 노트 카드의 '사전 인터뷰 정리에 걸린 시간 (분)'
    setProjectMetric(project.id, "pre_interview", 35);
    expect(getProjectMetrics(project.id).pre_interview).toMatchObject({ minutes: 35 });
  });
});
