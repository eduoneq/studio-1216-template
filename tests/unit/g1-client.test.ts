import { describe, expect, it } from "vitest";
import { JOB_TAB, jobHref } from "@/lib/client/job-links";
import { safeNextPath } from "@/lib/client/safe-next";
import type { JobType } from "@/lib/types";

const ORIGIN = "http://127.0.0.1:3216";

describe("login-open-redirect safeNextPath", () => {
  it("같은 출처의 경로는 그대로 (검색어·해시 포함)", () => {
    expect(safeNextPath("/projects?tab=qa#x", ORIGIN)).toBe("/projects?tab=qa#x");
    expect(safeNextPath("/projects/pj_abc?tab=editor&media=md_1&seg=sg_2&t=1200", ORIGIN)).toBe("/projects/pj_abc?tab=editor&media=md_1&seg=sg_2&t=1200");
    expect(safeNextPath("/settings", ORIGIN)).toBe("/settings");
    expect(safeNextPath("/projects?q=%EA%B9%80%EB%8C%80%ED%91%9C", ORIGIN)).toBe("/projects?q=%EA%B9%80%EB%8C%80%ED%91%9C");
  });

  it("역슬래시·제어 문자·프로토콜 상대 주소·절대 주소는 '/'", () => {
    for (const bad of [
      "/\\example.org",
      "/\\example.org/x",
      "/\\/example.org",
      "\\\\example.org",
      "/\t/example.org",
      "/\n/example.org",
      "/\r\n/example.org/y",
      "/\u0000/example.org",
      "/\u007f/example.org",
      "//example.org",
      "//example.org/x",
      "///example.org",
      "https://example.org",
      "http://127.0.0.1:3216/projects",
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "projects",
      " /projects",
      "/ /example.org",
      "",
      null,
      undefined,
    ]) {
      expect(safeNextPath(bad, ORIGIN), JSON.stringify(bad)).toBe("/");
    }
  });

  it("로그인 화면으로 다시 돌아가지 않는다", () => {
    expect(safeNextPath("/login", ORIGIN)).toBe("/");
    expect(safeNextPath("/login?next=%2Fprojects", ORIGIN)).toBe("/");
  });

  it("점 경로는 정규화된 같은 출처 경로로", () => {
    expect(safeNextPath("/projects/../settings", ORIGIN)).toBe("/settings");
    expect(safeNextPath("/%2F%2Fexample.org", ORIGIN)).toBe("/%2F%2Fexample.org");
  });
});

describe("dashboard-job-link-wrong-tab jobHref", () => {
  it("작업 종류마다 진행 상황이 보이는 탭으로 연다", () => {
    const expected: Record<JobType, string> = { media_process: "files", transcribe: "files", ai_drafts: "drafts", qa: "qa", visual: "visuals", research: "prep", media_cut: "archive", pre_interview_note: "files", script: "drafts", edit_ai: "archive" };
    expect(JOB_TAB).toEqual(expected);
    for (const [type, tab] of Object.entries(expected)) {
      expect(jobHref({ type: type as JobType, projectId: "pj_1" })).toBe(`/projects/pj_1?tab=${tab}`);
    }
    expect(jobHref({ type: "ai_drafts", projectId: null })).toBe("/projects");
  });
});
