import { describe, expect, it } from "vitest";
import { countHumanEdits, findHumanEdits, preserveHumanEdits } from "@/lib/script/edits";
import { buildQuoteCorpus, isQuoteInCorpus, listQuotes, verifyQuotesInText } from "@/lib/script/quotes";
import { pickGuest, pickQuestions } from "@/lib/script/bridges";
import { assignStages } from "@/lib/script/demo";
import { parseScriptText, renderArticle, renderShootingScript } from "@/lib/script/format";
import { buildScriptFileName } from "@/lib/script/export";
import {
  buildScriptMail,
  deliveryLogMessage,
  maskEmail,
  maskEmailsInText,
  NEEDS_CHECK,
  redactContacts,
  scriptMailClipboardText,
  shootingScriptTitle,
} from "@/lib/script/shared";

/** ④ 원고·전달 — 순수 함수 (DB 없음) */

describe("메일 주소 가리기·연락처 지우기", () => {
  it("masks an address as first letter + *** + domain", () => {
    expect(maskEmail("hong@example.com")).toBe("h***@example.com");
    expect(maskEmail("a@b.kr")).toBe("a***@b.kr");
    expect(maskEmailsInText("받는 사람 hong@example.com, team@hagojob.kr")).toBe("받는 사람 h***@example.com, t***@hagojob.kr");
  });

  it("removes emails and phone numbers before text goes to the AI", () => {
    const out = redactContacts("연락은 010-1234-5678 또는 kim.dae@shop.co.kr 로 주세요. 매장 053-123-4567");
    expect(out).not.toMatch(/010-1234-5678|053-123-4567|kim\.dae@shop\.co\.kr/);
    expect(out).toContain("[이메일]");
    expect(out).toContain("[연락처]");
  });

  it("pickGuest keeps only name, topic and story (no contact, email or consent fields)", () => {
    const g = pickGuest({ name: " 김하늘 대표 ", topic: "동네 빵집", story: "새벽 4시의 이야기", email: "sky@example.com", phone: "010-0000-0000", consent: true });
    expect(g).toEqual({ name: "김하늘 대표", topic: "동네 빵집", story: "새벽 4시의 이야기" });
    expect(JSON.stringify(g)).not.toMatch(/example\.com|010-/);
  });

  it("pickQuestions keeps known stage tags and drops empty questions", () => {
    expect(pickQuestions([{ stage: "도입", question: " 처음 시작은? " }, { stage: "모름", question: "지금은?" }, { stage: "성장", question: "  " }])).toEqual([
      { stage: "도입", question: "처음 시작은?" },
      { stage: null, question: "지금은?" },
    ]);
  });
});

describe("원고 메일 문구 (buildScriptMail)", () => {
  it("uses the guest mail preview subject and the channel contact line", () => {
    const mail = buildScriptMail({ channel: "하고잡", guestName: "김하늘 대표", note: "촬영 전에 한 번 읽어 주세요.", docUrl: "https://docs.google.com/document/d/abc", channelEmail: "hello@hagojob.kr" });
    expect(mail.subject).toBe("[하고잡] 인터뷰 원고 전달드립니다");
    expect(mail.body).toContain("김하늘 대표님, 안녕하세요.");
    expect(mail.body).toContain("촬영 전에 한 번 읽어 주세요.");
    expect(mail.body).toContain("원고 문서: https://docs.google.com/document/d/abc");
    expect(mail.body).toContain("궁금한 점은 hello@hagojob.kr으로 편하게 물어봐 주세요.");
    expect(mail.body.trim().split("\n").at(-1)).toBe("하고잡 드림");
  });

  it("works without channel, note, doc or contact", () => {
    const mail = buildScriptMail({ channel: null, guestName: null, note: "  ", docUrl: null });
    expect(mail.subject).toBe("인터뷰 원고 전달드립니다");
    expect(mail.body.startsWith("안녕하세요.")).toBe(true);
    expect(mail.body).not.toContain("원고 문서:");
    expect(mail.body).not.toContain("[");
    expect(scriptMailClipboardText(mail)).toBe(`제목: ${mail.subject}\n\n${mail.body}`);
  });

  it("builds the shooting script title with an em dash", () => {
    expect(shootingScriptTitle("하고잡", "김하늘 대표")).toBe("하고잡 촬영 대본 — 김하늘 대표");
  });

  it("formats delivery log lines", () => {
    expect(deliveryLogMessage("feedback", "도입 질문을 가볍게")).toBe("피드백 반영: 도입 질문을 가볍게");
    expect(deliveryLogMessage("approved", "")).toBe("원고 승인");
  });
});

describe("인용 원문 대조", () => {
  const corpus = buildQuoteCorpus({
    answers: ["처음에는 동네 손님 열 명이 전부였어요. 그래도 매일 문을 열었어요."],
    transcriptDocs: [["대학 때부터 지역 공방들이 온라인 판로가 없어 문을 닫는 걸 보고", "플랫폼을 만들고 싶었습니다."]],
  });

  it("finds quotes in answers and across neighbouring transcript sentences", () => {
    expect(isQuoteInCorpus(corpus, "처음에는 동네 손님 열 명이 전부였어요.")).toBe(true);
    expect(isQuoteInCorpus(corpus, "지역 공방들이 온라인 판로가 없어 문을 닫는 걸 보고 플랫폼을 만들고 싶었습니다")).toBe(true);
    expect(isQuoteInCorpus(corpus, "매출이 세 배로 올랐어요")).toBe(false);
  });

  it("drops the quote marks of an unmatched quote and adds '(확인 필요)'", () => {
    const text = "그는 “처음에는 동네 손님 열 명이 전부였어요”라고 말했다.\n그는 “매출이 세 배로 올랐어요”라고 덧붙였다.\n“좋아요” 한마디.";
    const r = verifyQuotesInText(text, corpus);
    expect(r.unverified).toEqual(["매출이 세 배로 올랐어요"]);
    expect(r.text).toContain("“처음에는 동네 손님 열 명이 전부였어요”");
    expect(r.text).toContain(`매출이 세 배로 올랐어요 ${NEEDS_CHECK}`);
    expect(r.text).not.toContain("“매출이 세 배로 올랐어요”");
    // 6자 미만은 강조로 보고 건드리지 않는다
    expect(r.text).toContain("“좋아요”");
    expect(listQuotes(r.text)).toEqual(["처음에는 동네 손님 열 명이 전부였어요"]);
  });
});

describe("사람이 고친 줄 찾기·지키기", () => {
  const ai = ["제목", "", "[도입]", "Q. 처음 시작한 계기는요?", "- 예상 흐름: 손님 열 명", "- 놓치지 말 것: 개업 연도"].join("\n");

  it("finds added and removed lines against the last AI result", () => {
    const mine = ai.replace("- 놓치지 말 것: 개업 연도", "- 놓치지 말 것: 개업 연도와 첫 메뉴").replace("- 예상 흐름: 손님 열 명\n", "");
    const e = findHumanEdits(ai, mine);
    expect(e.added).toEqual([{ line: "- 놓치지 말 것: 개업 연도와 첫 메뉴", anchor: "Q. 처음 시작한 계기는요?" }]);
    expect(e.removed).toEqual(["- 예상 흐름: 손님 열 명", "- 놓치지 말 것: 개업 연도"]);
    // 한 줄 고침(1곳) + 한 줄 지움(1곳)
    expect(countHumanEdits(ai, mine)).toBe(2);
    expect(countHumanEdits(ai, ai.replace("- 놓치지 말 것: 개업 연도", "- 놓치지 말 것: 개업 연도와 첫 메뉴"))).toBe(1);
    expect(countHumanEdits(ai, ai)).toBe(0);
    expect(countHumanEdits(null, "")).toBe(0);
  });

  it("does not count a moved line as removed", () => {
    const moved = ["제목", "", "[도입]", "- 예상 흐름: 손님 열 명", "Q. 처음 시작한 계기는요?", "- 놓치지 말 것: 개업 연도"].join("\n");
    expect(findHumanEdits(ai, moved).removed).toEqual([]);
  });

  it("restores a human line the AI changed, re-inserts a dropped one and keeps removed lines out", () => {
    const mine = ai.replace("- 놓치지 말 것: 개업 연도", "- 놓치지 말 것: 개업 연도와 첫 메뉴").replace("- 예상 흐름: 손님 열 명\n", "");
    const edits = findHumanEdits(ai, mine);
    // AI 가 사람이 고친 줄을 살짝 바꾸고, 사람이 지운 줄을 다시 넣었다
    const next = ["제목", "", "[도입]", "Q. 요즘 하루는 어떻게 시작하세요?", "- 예상 흐름: 손님 열 명", "- 놓치지 말 것: 개업 연도와 첫 메뉴 (목 수정)"].join("\n");
    const r = preserveHumanEdits(next, edits);
    expect(r.text.split("\n")).toContain("- 놓치지 말 것: 개업 연도와 첫 메뉴");
    expect(r.text).not.toContain("(목 수정)");
    expect(r.text).not.toContain("- 예상 흐름: 손님 열 명");
    expect(r.text).toContain("Q. 요즘 하루는 어떻게 시작하세요?");
    // 되돌린 줄: AI 가 바꾼 사람 줄 + 사람이 지웠는데 다시 들어온 줄
    expect(r.restored).toEqual(["- 놓치지 말 것: 개업 연도와 첫 메뉴", "- 예상 흐름: 손님 열 명"]);
    expect(r.unrestored).toEqual([]);
  });

  it("re-inserts a human line after its anchor when the AI dropped it, and reports lines with no anchor", () => {
    const mine = `${ai}\n- 메모: 사장님 웃음 포인트`;
    const edits = findHumanEdits(ai, mine);
    const next = ai.replace("Q. 처음 시작한 계기는요?", "Q. 처음 가게 문을 연 날은요?");
    const r = preserveHumanEdits(next, edits);
    expect(r.text.split("\n").at(-1)).toBe("- 메모: 사장님 웃음 포인트");
    const lost = preserveHumanEdits("완전히 다른 글", findHumanEdits("가\n나", "가\n나\n다른 줄을 사람이 씀"));
    expect(lost.unrestored).toEqual(["다른 줄을 사람이 씀"]);
  });
});

describe("원고 형식", () => {
  it("renders the shooting script in the agreed shape and parses it back", () => {
    const text = renderShootingScript({
      title: shootingScriptTitle("하고잡", "김하늘 대표"),
      opening: "오늘은 김하늘 대표님과 이야기해요.",
      stages: [
        { stage: "도입", questions: [{ question: "처음 빵을 구운 날은요?", expectedFlow: "새벽 4시 이야기", mustNotMiss: "개업 연도" }] },
        { stage: "조언", questions: [{ question: "시작하려는 분께 한마디는요?", expectedFlow: "", mustNotMiss: "" }] },
      ],
      closing: "고맙습니다.",
    });
    expect(text.split("\n").slice(0, 3)).toEqual(["하고잡 촬영 대본 — 김하늘 대표", "", "[오프닝]"]);
    expect(text).toContain("[도입]\nQ. 처음 빵을 구운 날은요?\n- 예상 흐름: 새벽 4시 이야기\n- 놓치지 말 것: 개업 연도");
    expect(text).toContain("[조언]");
    expect(text).not.toContain("[성장]");
    expect(text.trim().endsWith("[클로징]\n고맙습니다.")).toBe(true);
    const kinds = parseScriptText(text, "shooting").map((l) => l.kind);
    expect(kinds[0]).toBe("title");
    expect(kinds).toContain("section");
    expect(kinds).toContain("question");
    expect(kinds).toContain("bullet");
  });

  it("renders the article with a quoted title, subtitle and ■ headings", () => {
    const text = renderArticle({ titleQuote: "새벽 4시가 제일 좋아요", subtitle: "동네 빵집 10년", sections: [{ heading: "첫 손님", paragraphs: ["그는 웃었다."] }] });
    expect(text.split("\n").slice(0, 4)).toEqual(["“새벽 4시가 제일 좋아요”", "동네 빵집 10년", "", "■ 첫 손님"]);
  });

  it("spreads untagged questions evenly over the five stages in order", () => {
    const staged = assignStages(Array.from({ length: 7 }, (_, i) => ({ stage: null, question: `질문 ${i + 1}` })));
    expect(staged.map((q) => q.stage)).toEqual(["도입", "도입", "성장", "위기", "위기", "현재", "조언"]);
    expect(assignStages(Array.from({ length: 5 }, (_, i) => ({ stage: null, question: `질문 ${i + 1}` }))).map((q) => q.stage)).toEqual(["도입", "성장", "위기", "현재", "조언"]);
    expect(assignStages([{ stage: "위기", question: "힘들 때는요?" }])).toEqual([{ stage: "위기", question: "힘들 때는요?" }]);
  });

  it("names exported files after the interview, part and demo flag", () => {
    expect(buildScriptFileName({ projectTitle: "김하늘 대표 인터뷰", part: "both", format: "docx", demo: false })).toBe("김하늘 대표 인터뷰_원고.docx");
    expect(buildScriptFileName({ projectTitle: "김하늘 대표 인터뷰", part: "shooting", format: "docx", demo: true })).toBe("김하늘 대표 인터뷰_원고_촬영대본_데모.docx");
    expect(buildScriptFileName({ projectTitle: "a/b", part: "article", format: "md", demo: false })).toMatch(/_원고_기사초안\.md$/);
  });
});
