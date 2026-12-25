import { describe, expect, it } from "vitest";
import { buildDemoResearch, periodOf } from "@/lib/research/demo";
import { mapModelResearch, mergeQuestions, type ModelResearchOutput } from "@/lib/research/organize";
import { buildCollectMessage, buildOrganizeMessage, renderInput } from "@/lib/research/prompts";
import {
  ResearchInputDraftSchema,
  ResearchInputSchema,
  ResearchSourcesSchema,
  addManualSource,
  adoptedQuestions,
  basisText,
  emptyContent,
  emptyResearchInput,
  newManualQuestion,
  normalizeResearchContent,
  normalizeSources,
  parseLinks,
  redactContacts,
  removeSource,
} from "@/lib/research/shared";
import { collectSources, MAX_SOURCES, renderSourcesForPrompt } from "@/lib/research/sources";
import { checkResearchUrl, isNonPublicHost, sourceKey } from "@/lib/research/url";
import type { ResearchContent, ResearchInput, ResearchQuestion, ResearchSource } from "@/lib/types";

/**
 * 사전 리서치 순수 모듈 — 주소 검사(사설 IP 거절), 연락처 가림, 공개자료 번호(직접 넣은 자료 + 웹 결과, 지우면 당김),
 * 출처 번호 검증과 '확인 필요' 이동, 질문 근거·채택, 데모(자료 문장 그대로 옮김 + 질문 틀).
 */

const input = (patch: Partial<ResearchInput> = {}): ResearchInput => ({ ...emptyResearchInput(), name: "김민지", topic: "동네 빵집 15년 이야기", ...patch });

const manual = (n: number, title: string, body: string, url = ""): ResearchSource => ({
  id: `rs_m${n}`,
  n,
  kind: "manual",
  title,
  url,
  domain: url ? new URL(url).hostname : "",
  pageAge: null,
  body,
  provided: false,
});

describe("공개 링크 검사", () => {
  it("http/https 공개 주소만 받고 프로토콜이 없으면 https 로 본다", () => {
    expect(checkResearchUrl("https://example.com/about")).toEqual({ ok: true, url: "https://example.com/about" });
    expect(checkResearchUrl("www.example.com")).toEqual({ ok: true, url: "https://www.example.com/" });
    expect(checkResearchUrl("ftp://example.com/a")).toMatchObject({ ok: false, code: "PROTOCOL" });
    expect(checkResearchUrl("javascript:alert(1)")).toMatchObject({ ok: false, code: "PROTOCOL" });
    expect(checkResearchUrl("https://user:pw@example.com/")).toMatchObject({ ok: false, code: "CREDENTIALS" });
    expect(checkResearchUrl("   ")).toMatchObject({ ok: false, code: "EMPTY" });
    expect(checkResearchUrl(`https://example.com/${"a".repeat(600)}`)).toMatchObject({ ok: false, code: "TOO_LONG" });
  });

  it("사설 IP·localhost·내부 이름을 거절한다", () => {
    for (const u of [
      "http://localhost:3000/",
      "http://127.0.0.1/",
      "http://10.1.2.3/",
      "http://172.16.0.1/",
      "http://172.31.255.255/",
      "http://192.168.0.10/admin",
      "http://169.254.169.254/latest/meta-data",
      "http://100.64.0.1/",
      "http://0.0.0.0/",
      "http://[::1]/",
      "http://[fd00::1]/",
      "http://[fe80::1]/",
      "http://[::ffff:127.0.0.1]/",
      "http://printer.local/",
      "http://intranet/",
      "http://2130706433/",
    ]) {
      expect(checkResearchUrl(u), u).toMatchObject({ ok: false, code: "PRIVATE" });
    }
    expect(checkResearchUrl("http://172.32.0.1/").ok).toBe(true);
    expect(isNonPublicHost("example.co.kr")).toBe(false);
  });

  it("공개 링크 칸(여러 줄)을 줄바꿈·쉼표·공백으로 나눈다", () => {
    expect(parseLinks("https://a.example.com\n\n  https://b.example.com, https://c.example.com  ")).toEqual(["https://a.example.com", "https://b.example.com", "https://c.example.com"]);
    expect(parseLinks("   \n ")).toEqual([]);
  });

  it("만들기 입력: 이름이나 소속 하나는 필수, 주제 필수, 거절한 주소는 그 줄 번호로 알려 준다", () => {
    const bad = ResearchInputSchema.safeParse({ name: "", organization: "", topic: "", urls: ["https://example.com", "http://192.168.0.1/"] });
    expect(bad.success).toBe(false);
    const issues = bad.error!.issues.map((i) => [i.path.join("."), i.message]);
    expect(issues).toEqual(
      expect.arrayContaining([
        ["name", "출연자 이름이나 소속 중 하나는 넣어 주세요."],
        ["topic", "인터뷰 주제를 적어 주세요."],
      ]),
    );
    expect(bad.error!.issues.find((i) => i.path.join(".") === "urls.1")!.message).toContain("공개");

    const ok = ResearchInputSchema.parse({ organization: "  동네   빵집 ", topic: "  주제  ", story: " 퇴사 후 창업\r\n했어요 ", urls: ["example.com", "https://example.com/", " "], questionCount: 8 });
    expect(ok).toMatchObject({ name: "", organization: "동네 빵집", topic: "주제", story: "퇴사 후 창업\n했어요", questionCount: 8, webSearch: true });
    expect(ok.urls).toEqual(["https://example.com/"]);
    expect(ResearchInputSchema.safeParse({ name: "a", topic: "b", questionCount: 10 }).success).toBe(false);
    expect(ResearchInputSchema.safeParse({ name: "a", topic: "b", urls: Array(6).fill("https://example.com") }).success).toBe(false);
  });

  it("자동 저장 입력은 비어 있어도 되고 주소 형식만 본다", () => {
    expect(ResearchInputDraftSchema.parse({ name: "", topic: "" })).toMatchObject({ name: "", topic: "", urls: [] });
    expect(ResearchInputDraftSchema.safeParse({ urls: ["http://localhost/"] }).success).toBe(false);
  });

  it("출처 열쇠: www.·끝 /·#조각·추적용 매개변수·http 차이는 같은 출처", () => {
    const k = sourceKey("https://www.Example.com/a/?utm_source=x&b=2&a=1#top");
    expect(k).toBe(sourceKey("http://example.com/a?a=1&b=2"));
    expect(sourceKey("https://example.com/a")).not.toBe(sourceKey("https://example.com/b"));
    expect(sourceKey("not a url")).toBeNull();
  });
});

describe("연락처는 AI에 보내지 않는다", () => {
  it("이메일·휴대폰·지역번호·대표번호·국제 표기를 가리고, 연도·금액은 그대로 둔다", () => {
    const text = "문의 hagojob101@gmail.com, 010-1234-5678 / 02-123-4567 / +82 10 9876 5432 / 1588-1234 / 01055556666. 2025년 4월 개업, 빵 1개 3,500원.";
    const out = redactContacts(text);
    expect(out).not.toMatch(/@|1234-5678|123-4567|9876|1588|5555/);
    expect(out.match(/\(이메일 가림\)/g)).toHaveLength(1);
    expect(out.match(/\(연락처 가림\)/g)).toHaveLength(5);
    expect(out).toContain("2025년 4월 개업, 빵 1개 3,500원.");
  });

  it("신청서·직접 넣은 자료·공개자료가 프롬프트에 들어갈 때 연락처를 가린다", () => {
    const v = input({ story: "연락은 010-2222-3333 으로 주세요", curious: "메일 owner@shop.example.com" });
    const src = [manual(1, "지역 신문 소개 기사", "사장님 연락처 031-555-1234. 2011년에 문을 열었다.")];
    for (const msg of [renderInput(v, "빵집 인터뷰"), buildCollectMessage(v, "빵집 인터뷰", src), buildOrganizeMessage(v, "빵집 인터뷰", "", renderSourcesForPrompt(src))]) {
      expect(msg).not.toMatch(/2222-3333|owner@|555-1234/);
      expect(msg).toContain("(연락처 가림)");
    }
    expect(renderInput(v, "빵집 인터뷰")).toContain("출연자 이름: 김민지");
  });
});

describe("공개자료 번호", () => {
  it("직접 넣은 자료는 끝에 붙어 이미 매긴 번호가 바뀌지 않는다", () => {
    let list: ResearchSource[] = [];
    list = addManualSource(list, { title: " 지역 신문   소개 기사 ", url: "", body: "2011년에 문을 열었다.\r\n15년째 같은 자리다." });
    list = addManualSource(list, { title: "가게 인스타그램 소개", url: "instagram.com/shop", body: "" });
    expect(list.map((s) => [s.n, s.kind, s.title, s.url])).toEqual([
      [1, "manual", "지역 신문 소개 기사", ""],
      [2, "manual", "가게 인스타그램 소개", "https://instagram.com/shop"],
    ]);
    expect(list[0]!.body).toBe("2011년에 문을 열었다.\n15년째 같은 자리다.");
  });

  it("자료를 지우면 뒤 번호를 당기고 리포트·질문 근거 번호를 맞춘다 (지운 번호만 남은 근거는 번호 없는 근거로)", () => {
    const sources = [manual(1, "A", "가"), manual(2, "B", "나"), manual(3, "C", "다")];
    const content: ResearchContent = {
      report: {
        ...emptyContent().report,
        summary: [{ id: "rf_1", text: "요약", sources: [1, 2, 3] }],
        timeline: [{ id: "rf_2", period: "2011", event: "개업", sources: [3] }],
        facts: [{ id: "rf_3", text: "사실", sources: [2] }],
      },
      questions: [
        { id: "rq_1", stage: "intro", question: "질문 1", basis: "근거", basisKind: "source", sources: [2], adopted: true, origin: "ai" },
        { id: "rq_2", stage: "present", question: "질문 2", basis: "근거", basisKind: "source", sources: [2, 3], adopted: true, origin: "ai" },
      ],
    };
    const next = removeSource(sources, content, "rs_m2");
    expect(next.sources.map((s) => [s.id, s.n])).toEqual([
      ["rs_m1", 1],
      ["rs_m3", 2],
    ]);
    expect(next.content.report.summary[0]!.sources).toEqual([1, 2]);
    expect(next.content.report.timeline[0]!.sources).toEqual([2]);
    expect(next.content.report.facts[0]!.sources).toEqual([]);
    expect(next.content.questions[0]).toMatchObject({ sources: [], basisKind: "none" });
    expect(next.content.questions[1]).toMatchObject({ sources: [2], basisKind: "source" });
  });

  it("빈 자료는 버리고, 형식이 틀린 주소는 비우고, 번호를 1..N 으로 다시 매긴다", () => {
    const { sources, remap } = normalizeSources([
      manual(4, "", "", ""),
      { ...manual(5, "B", "본문"), url: "http://10.0.0.1/" },
      { ...manual(7, "", "", "https://news.example.com/a"), kind: "web" },
    ]);
    expect(sources.map((s) => [s.n, s.title, s.url])).toEqual([
      [1, "B", ""],
      [2, "news.example.com", "https://news.example.com/a"],
    ]);
    expect([...remap.entries()]).toEqual([
      [5, 1],
      [7, 2],
    ]);
  });

  it("저장 검사: 직접 넣는 자료는 20개까지, 사설 주소는 거절", () => {
    const many = Array.from({ length: 21 }, (_, i) => manual(i + 1, `자료 ${i + 1}`, "본문"));
    expect(ResearchSourcesSchema.safeParse(many).success).toBe(false);
    expect(ResearchSourcesSchema.safeParse([{ ...manual(1, "A", "가"), url: "http://localhost/" }]).success).toBe(false);
    expect(ResearchSourcesSchema.safeParse([manual(1, "A", "가")]).success).toBe(true);
  });
});

describe("웹 결과 모으기", () => {
  const searchResult = (url: string, title: string, page_age: string | null = null) => ({ type: "web_search_result", url, title, page_age, encrypted_content: "x" });

  it("검색 결과·읽은 페이지·인용을 모아 직접 넣은 자료 다음 번호부터 붙이고, 오류 블록은 건너뛴다", () => {
    const blocks = [
      { type: "thinking", thinking: "", signature: "s" },
      { type: "server_tool_use", id: "t1", name: "web_search", input: { query: "q" } },
      {
        type: "web_search_tool_result",
        tool_use_id: "t1",
        content: [searchResult("https://news.example.com/a/1", "기사 1", "2025년 3월"), searchResult("https://www.example.org/p?utm_source=z", "소개"), searchResult("https://paper.example.com/x", "직접 넣은 기사와 같은 주소")],
      },
      { type: "server_tool_use", id: "t2", name: "web_search", input: { query: "q2" } },
      { type: "web_search_tool_result", tool_use_id: "t2", content: { type: "web_search_tool_result_error", error_code: "max_uses_exceeded" } },
      { type: "server_tool_use", id: "t3", name: "web_fetch", input: { url: "https://shop.example.net/" } },
      {
        type: "web_fetch_tool_result",
        tool_use_id: "t3",
        content: { type: "web_fetch_result", url: "https://shop.example.net/", content: { type: "document", title: "가게 홈페이지", source: { type: "text", data: "본문" } } },
      },
      { type: "web_fetch_tool_result", tool_use_id: "t4", content: { type: "web_fetch_tool_result_error", error_code: "url_not_accessible" } },
      { type: "text", text: "메모: 15년째 운영.", citations: [{ type: "web_search_result_location", url: "https://news.example.com/a/1/", title: "기사 1", cited_text: "15년째 같은 자리" }] },
      { type: "text", text: " 인용 없는 줄.", citations: null },
    ];
    const r = collectSources(blocks, ["https://shop.example.net"], { offset: 2, skipKeys: new Set([sourceKey("https://paper.example.com/x")!]) });
    expect(r.sources.map((s) => [s.n, s.kind, s.domain, s.title])).toEqual([
      [3, "web", "news.example.com", "기사 1"],
      [4, "web", "example.org", "소개"],
      [5, "web", "shop.example.net", "가게 홈페이지"],
    ]);
    expect(r.sources[0]!.pageAge).toBe("2025년 3월");
    expect(r.sources[0]!.body).toBe("15년째 같은 자리");
    expect(r.sources[2]!.provided).toBe(true);
    expect(r.sources[0]!.provided).toBe(false);
    expect(r.searchErrors).toEqual(["max_uses_exceeded"]);
    expect(r.fetchErrors).toEqual(["url_not_accessible"]);
    expect(r.searchCalls).toBe(2);
    expect(r.pagesRead).toBe(1);
    expect(r.notes).toBe("메모: 15년째 운영. [3] 인용 없는 줄.");
    const text = renderSourcesForPrompt([manual(1, "지역 신문 소개 기사", "2011년 개업"), ...r.sources]);
    expect(text).toContain("[1] 지역 신문 소개 기사 (담당자가 직접 넣은 자료)\n    내용: 2011년 개업");
    expect(text).toContain("[3] 기사 1 — https://news.example.com/a/1 (웹 검색 결과 · 날짜: 2025년 3월)\n    발췌: 15년째 같은 자리");
    expect(text).toContain("(웹 · 출연자 공개 링크)");
  });

  it("동적 필터링(code_execution 호출) 안에 들어간 결과 블록도 찾는다", () => {
    const nested = [
      { type: "server_tool_use", id: "c1", name: "code_execution", input: { code: "..." } },
      {
        type: "code_execution_tool_result",
        tool_use_id: "c1",
        content: {
          type: "code_execution_result",
          content: [
            { type: "server_tool_use", id: "w1", name: "web_search", input: { query: "q" }, caller: { type: "code_execution_20260120", tool_id: "c1" } },
            { type: "web_search_tool_result", tool_use_id: "w1", caller: { type: "code_execution_20260120", tool_id: "c1" }, content: [searchResult("https://deep.example.com/x", "깊은 결과")] },
          ],
        },
      },
    ];
    const r = collectSources(nested);
    expect(r.sources.map((s) => s.url)).toEqual(["https://deep.example.com/x"]);
    expect(r.searchCalls).toBe(1);
  });

  it("웹 결과가 한도를 넘으면 인용·읽은 페이지·공개 링크를 먼저 남긴다", () => {
    const many = Array.from({ length: MAX_SOURCES + 5 }, (_, i) => searchResult(`https://s${i}.example.com/`, `결과 ${i}`));
    const blocks = [
      { type: "web_search_tool_result", tool_use_id: "t", content: many },
      { type: "text", text: "인용", citations: [{ type: "web_search_result_location", url: `https://s${MAX_SOURCES + 4}.example.com/`, title: "끝", cited_text: "c" }] },
    ];
    const r = collectSources(blocks, [`https://s${MAX_SOURCES + 3}.example.com/`], { limit: 10 });
    expect(r.sources).toHaveLength(10);
    const urls = r.sources.map((s) => s.url);
    expect(urls).toContain(`https://s${MAX_SOURCES + 4}.example.com/`);
    expect(urls).toContain(`https://s${MAX_SOURCES + 3}.example.com/`);
    expect(r.sources.map((s) => s.n)).toEqual(Array.from({ length: 10 }, (_, i) => i + 1));
  });
});

describe("모델 출력 → 리포트·질문지", () => {
  const out: ModelResearchOutput = {
    report: {
      summary: [
        { text: " 15년째 같은 자리에서 가게를 꾸려 왔어요. ", sources: [1, 1] },
        { text: "최근 시식회를 열었어요.", sources: [99] },
      ],
      timeline: [
        { period: "2011", event: "개업", sources: [1] },
        { period: "2020", event: "확장 이전", sources: [] },
      ],
      facts: [{ text: "가족이 함께 운영", sources: [2] }],
      angles: [{ text: "15년을 버틴 비결", sources: [] }],
      toConfirm: [{ text: "가게 이름 노출 동의", sources: [] }],
      uncertain: [{ text: "동명이인", reason: "" }],
    },
    questions: [
      { stage: "advice", question: "돌아보면 어떤 말을 해 주고 싶나요?", basis: "퇴사 후 창업", basisFrom: "application", sources: [1] },
      { stage: "intro", question: "처음 가게를 떠올린 날은 어떤 날이었나요?", basis: "2011년 개업 [1]", basisFrom: "source", sources: [1, 99] },
      { stage: "crisis", question: "가장 힘들었을 때는 언제였나요?", basis: "확장 이전", basisFrom: "source", sources: [] },
      { stage: "present", question: "   ", basis: "", basisFrom: "source", sources: [] },
    ],
  };

  it("출처가 없는 요약·타임라인·사실은 '확인 필요'로 옮기고, 범위 밖 번호는 버린다", () => {
    const { content, stats } = mapModelResearch(out, 2, 8);
    const r = content.report;
    expect(r.summary.map((s) => [s.text, s.sources])).toEqual([["15년째 같은 자리에서 가게를 꾸려 왔어요.", [1]]]);
    expect(r.timeline.map((t) => t.period)).toEqual(["2011"]);
    expect(r.facts[0]!.sources).toEqual([2]);
    // 인터뷰 포인트·출연자에게 확인할 것은 제안이라 출처가 없어도 남는다
    expect(r.angles.map((a) => a.text)).toEqual(["15년을 버틴 비결"]);
    expect(r.toConfirm.map((a) => a.text)).toEqual(["가게 이름 노출 동의"]);
    expect(r.uncertain.map((u) => [u.text, u.reason])).toEqual([
      ["동명이인", "확인이 필요해요"],
      ["최근 시식회를 열었어요.", "출처를 찾지 못했어요"],
      ["2020 확장 이전", "출처를 찾지 못했어요"],
    ]);
    expect(stats.movedToUncertain).toBe(2);
    expect(stats.droppedSourceNumbers).toBeGreaterThanOrEqual(2);
  });

  it("질문: 모두 채택(origin ai), 단계 순서로, 근거의 [n] 표기는 지우고 신청서 근거에는 번호를 붙이지 않는다", () => {
    const { content } = mapModelResearch(out, 2, 8);
    const qs = content.questions;
    expect(qs.map((q) => q.stage)).toEqual(["intro", "crisis", "advice"]);
    expect(qs.every((q) => q.adopted && q.origin === "ai")).toBe(true);
    expect(qs[0]).toMatchObject({ basis: "2011년 개업", basisKind: "source", sources: [1] });
    expect(qs[1]).toMatchObject({ basis: "확장 이전", basisKind: "none", sources: [] });
    expect(qs[2]).toMatchObject({ basis: "퇴사 후 창업", basisKind: "application", sources: [] });
    expect(basisText(qs[2]!)).toBe("신청서: 퇴사 후 창업");
    expect(mapModelResearch(out, 2, 2).content.questions).toHaveLength(2);
  });

  it("다시 만들 때 직접 추가한 질문은 남긴다", () => {
    const mine = { ...newManualQuestion("growth"), question: "직접 쓴 질문이에요?" };
    const old: ResearchQuestion = { id: "rq_old", stage: "intro", question: "예전 AI 질문", basis: "", basisKind: "none", sources: [], adopted: false, origin: "ai" };
    const fresh = mapModelResearch(out, 2, 8).content.questions;
    const merged = mergeQuestions([old, mine], fresh);
    expect(merged.map((q) => q.question)).toContain("직접 쓴 질문이에요?");
    expect(merged.map((q) => q.question)).not.toContain("예전 AI 질문");
    expect(merged).toHaveLength(fresh.length + 1);
  });

  it("저장 전 정리: 빈 질문을 지우고, 공개자료 범위 밖 번호를 자르고, 번호가 남지 않은 자료 근거는 번호 없는 근거로", () => {
    const q = (patch: Partial<ResearchQuestion>): ResearchQuestion => ({ id: "rq_x", stage: "present", question: "질문", basis: "", basisKind: "none", sources: [], adopted: true, origin: "manual", ...patch });
    const c = normalizeResearchContent(
      {
        report: { ...emptyContent().report, facts: [{ id: "rf_1", text: "  사실  ", sources: [3, 1, 1] }] },
        questions: [q({ id: "a", basisKind: "source", sources: [5], basis: "근거" }), q({ id: "x", question: "  " }), q({ id: "b", basisKind: "application", sources: [1], basis: "창업" })],
      },
      2,
    );
    expect(c.report.facts[0]).toMatchObject({ text: "사실", sources: [1] });
    expect(c.questions.map((x) => [x.id, x.basisKind, x.sources])).toEqual([
      ["a", "none", []],
      ["b", "application", []],
    ]);
  });

  it("다른 기능에는 채택한 질문만 단계 순서로 넘긴다", () => {
    const q = (id: string, stage: ResearchQuestion["stage"], adopted: boolean): ResearchQuestion => ({ id, stage, question: `질문 ${id}`, basis: "", basisKind: "none", sources: [], adopted, origin: "ai" });
    expect(adoptedQuestions([q("a", "advice", true), q("b", "intro", false), q("c", "intro", true), { ...q("d", "present", true), question: " " }]).map((x) => x.id)).toEqual(["c", "a"]);
  });
});

describe("데모 (AI·웹 검색 없음)", () => {
  it("직접 넣은 자료의 문장을 그대로 옮기고 그 자료 번호를 붙인다 — 연도가 든 문장은 타임라인으로", () => {
    const src = [
      manual(1, "지역 신문 소개 기사", "김민지 대표는 식품회사 마케팅팀에서 7년 동안 일했다. 2023년 12평 가게를 열었다. 지금은 단골이 많다고 한다."),
      manual(2, "지역 라디오 출연 요약", "2025년 가을 라디오에 출연해 창업 이야기를 들려줬다."),
    ];
    const c = buildDemoResearch(input({ questionCount: 12 }), src);
    const r = c.report;
    expect(r.summary.map((s) => [s.text, s.sources])).toEqual([
      ["김민지 대표는 식품회사 마케팅팀에서 7년 동안 일했다.", [1]],
      ["2025년 가을 라디오에 출연해 창업 이야기를 들려줬다.", [2]],
    ]);
    expect(r.timeline.map((t) => [t.period, t.sources])).toEqual(expect.arrayContaining([["2023", [1]]]));
    // 모든 리포트 문장은 자료 본문에 그대로 있는 문장이다(지어내지 않는다)
    const bodies = src.map((s) => s.body).join(" ");
    for (const f of [...r.summary, ...r.facts]) expect(bodies).toContain(f.text);
    for (const t of r.timeline) expect(bodies).toContain(t.event);
    expect(c.questions).toHaveLength(12);
    expect(c.questions.some((q) => q.basisKind === "source" && q.sources.length > 0)).toBe(true);
  });

  it("직접 넣은 자료가 없으면 리포트는 비우고 질문 틀만 — 질문 수와 단계 배분, 해요체 한 문장", () => {
    for (const n of [8, 12, 15] as const) {
      const c = buildDemoResearch(input({ questionCount: n, story: "퇴사 후 창업" }));
      expect(c.report.summary.length + c.report.timeline.length + c.report.facts.length).toBe(0);
      expect(c.questions).toHaveLength(n);
      expect(new Set(c.questions.map((q) => q.stage))).toEqual(new Set(["intro", "growth", "crisis", "present", "advice"]));
      for (const q of c.questions) {
        expect(q.question, q.question).toMatch(/요\?$/);
        expect(q.question.split("?").length, q.question).toBe(2);
      }
    }
    expect(buildDemoResearch(input({ questionCount: 12, story: "퇴사 후 창업" })).questions.some((q) => basisText(q) === "신청서: 퇴사 후 창업")).toBe(true);
  });

  it("시기 표기", () => {
    expect(periodOf("2025년 4월 이전했다")).toEqual({ period: "2025.4", year: 2025 });
    expect(periodOf("2023.12 개업")).toEqual({ period: "2023.12", year: 2023 });
    expect(periodOf("~2022년까지 회사원")).toMatchObject({ period: "~2022" });
    expect(periodOf("시기 없음")).toBeNull();
  });
});
