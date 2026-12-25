import { describe, expect, it } from "vitest";
import { normalizeLanguage, normalizeSttResponse, normalizeTimedSegments, parseSubtitles, speakerLabel, splitSentences } from "@/lib/stt/normalize";
import { buildDemoSegments, DEMO_NOTICE } from "@/lib/stt/providers/demo";
import { buildPrompt, estimateWhisperTokens, GLOSSARY_TOKEN_BUDGET, isRepetitive, PROMPT_TOKEN_BUDGET, WHISPER_PROMPT_TOKEN_LIMIT } from "@/lib/stt/providers/openai";
import { countWindows } from "@/workers/whisper-protocol";

describe("STT 응답 정규화 (S12-F02)", () => {
  it("verbose_json: 초 → 밀리초, 구간 시작 시각 보정, 신뢰도, 무음 환각 제거", () => {
    const r = normalizeSttResponse(
      {
        task: "transcribe",
        language: "korean",
        duration: 12.5,
        text: "안녕하세요. 반갑습니다.",
        segments: [
          { id: 0, start: 0, end: 2.5, text: " 안녕하세요.", avg_logprob: -0.1, no_speech_prob: 0.01 },
          { id: 1, start: 2.5, end: 6, text: " 반갑습니다.", avg_logprob: -0.4, no_speech_prob: 0.02 },
          // 무음에서 흔히 나오는 환각(높은 no_speech_prob + 낮은 avg_logprob) → 제외
          { id: 2, start: 6, end: 12, text: " 시청해 주셔서 감사합니다.", avg_logprob: -1.3, no_speech_prob: 0.92 },
          { id: 3, start: 12, end: 12.4, text: "   " },
        ],
      },
      { offsetMs: 60_000, chunkDurationMs: 12_500 },
    );
    expect(r.format).toBe("verbose_json");
    expect(r.language).toBe("ko");
    expect(r.durationMs).toBe(12_500);
    expect(r.droppedSilent).toBe(1);
    expect(r.hasTimestamps).toBe(true);
    expect(r.segments).toEqual([
      { startMs: 60_000, endMs: 62_500, speaker: null, text: "안녕하세요.", confidence: 0.905 },
      { startMs: 62_500, endMs: 66_000, speaker: null, text: "반갑습니다.", confidence: 0.67 },
    ]);
  });

  it("끝 시각을 구간 길이(+1초) 안으로 제한하고, 끝이 시작보다 빠르면 맞춘다", () => {
    const r = normalizeSttResponse({ segments: [{ start: 9, end: 30, text: "a" }, { start: 5, end: 4, text: "b" }] }, { offsetMs: 1000, chunkDurationMs: 10_000 });
    expect(r.segments[0]).toMatchObject({ startMs: 10_000, endMs: 12_000 });
    expect(r.segments[1]).toMatchObject({ startMs: 6_000, endMs: 6_000 });
  });

  it("diarized_json: 화자 표시(화자 A/B)", () => {
    const r = normalizeSttResponse({
      task: "transcribe",
      duration: 8,
      text: "질문입니다. 답변입니다.",
      segments: [
        { id: "seg_0", type: "transcript.text.segment", start: 0, end: 3, speaker: "A", text: "질문입니다." },
        { id: "seg_1", type: "transcript.text.segment", start: 3, end: 8, speaker: "B", text: "답변입니다." },
      ],
    });
    expect(r.format).toBe("diarized_json");
    expect(r.segments.map((s) => s.speaker)).toEqual(["화자 A", "화자 B"]);
    expect(speakerLabel("SPEAKER_01")).toBe("화자 2");
    expect(speakerLabel("인터뷰어")).toBe("인터뷰어");
    expect(speakerLabel("")).toBeNull();
  });

  it("json/text: 시간 정보 없이 문장으로 나눈다", () => {
    const r = normalizeSttResponse({ text: "첫 번째 문장입니다. 두 번째 문장인가요? 세 번째!" });
    expect(r.format).toBe("json");
    expect(r.hasTimestamps).toBe(false);
    expect(r.segments.map((s) => s.text)).toEqual(["첫 번째 문장입니다.", "두 번째 문장인가요?", "세 번째!"]);
    expect(r.segments.every((s) => s.startMs === null && s.endMs === null)).toBe(true);

    const plain = normalizeSttResponse("그냥 텍스트 응답. 두 문장.");
    expect(plain.format).toBe("text");
    expect(plain.segments).toHaveLength(2);

    const asString = normalizeSttResponse(JSON.stringify({ text: "문자열 JSON." }));
    expect(asString.format).toBe("json");
    expect(normalizeSttResponse("").format).toBe("empty");
    expect(normalizeSttResponse({ text: "", segments: [] }).segments).toHaveLength(0);
  });

  it("너무 긴 문장은 쉼표·공백 근처에서 자른다", () => {
    const long = Array.from({ length: 80 }, (_, i) => `단어${i}`).join(" ");
    const parts = splitSentences(long, 100);
    expect(parts.length).toBeGreaterThan(3);
    expect(parts.every((p) => p.length <= 100)).toBe(true);
    expect(parts.join(" ")).toBe(long);
  });

  it("SRT·VTT 문자열을 시간 정보가 있는 문장으로 바꾼다", () => {
    const srt = "1\n00:00:01,000 --> 00:00:03,500\n첫 줄\n둘째 줄\n\n2\n00:01:02,250 --> 00:01:04,000\n다음 자막\n";
    const segs = parseSubtitles(srt, { offsetMs: 1000 });
    expect(segs).toEqual([
      { startMs: 2000, endMs: 4500, speaker: null, text: "첫 줄 둘째 줄", confidence: null },
      { startMs: 63_250, endMs: 65_000, speaker: null, text: "다음 자막", confidence: null },
    ]);
    const vtt = "WEBVTT\n\n00:00.500 --> 00:02.000\n<v 김대표>안녕하세요</v>\n";
    const r = normalizeSttResponse(vtt);
    expect(r.format).toBe("vtt");
    expect(r.segments[0]).toMatchObject({ startMs: 500, endMs: 2000, speaker: "김대표", text: "안녕하세요" });
  });

  it("단어 타임스탬프만 있으면 문장(문장부호·쉼) 단위로 묶는다", () => {
    const r = normalizeSttResponse({
      text: "hello world. next one",
      words: [
        { word: "hello", start: 0, end: 0.4 },
        { word: "world.", start: 0.5, end: 1 },
        { word: "next", start: 3, end: 3.3 },
        { word: "one", start: 3.4, end: 3.8 },
      ],
    });
    expect(r.format).toBe("words");
    expect(r.segments.map((s) => [s.text, s.startMs, s.endMs])).toEqual([
      ["hello world.", 0, 1000],
      ["next one", 3000, 3800],
    ]);
  });

  it("언어 이름·코드 정규화", () => {
    expect(normalizeLanguage("korean")).toBe("ko");
    expect(normalizeLanguage("English")).toBe("en");
    expect(normalizeLanguage("ko-KR")).toBe("ko");
    expect(normalizeLanguage("ja")).toBe("ja");
    expect(normalizeLanguage("")).toBeNull();
    expect(normalizeLanguage(42)).toBeNull();
  });

  it("브라우저 Whisper 결과: 빈 문장 제거, 끝 시각 채우기, 파일 길이로 제한", () => {
    const segs = normalizeTimedSegments(
      [
        { startMs: 0, endMs: 2000, text: " 첫 문장 " },
        { startMs: 2000, endMs: null, text: "끝 시각 없음" },
        { startMs: 5000, endMs: 999_999, text: "길이 초과" },
        { startMs: 6000, endMs: null, text: "마지막" },
        { startMs: null, endMs: null, text: "   " },
      ],
      8000,
    );
    expect(segs.map((s) => [s.text, s.startMs, s.endMs])).toEqual([
      ["첫 문장", 0, 2000],
      ["끝 시각 없음", 2000, 5000],
      ["길이 초과", 5000, 9000],
      ["마지막", 6000, 8000],
    ]);
  });
});

describe("데모 전사 (실제 인식 아님)", () => {
  it("첫 문장은 데모 안내이고, 파일 길이에 고르게 퍼진다", () => {
    const segs = buildDemoSegments(95_000);
    expect(segs[0]!.text).toBe(DEMO_NOTICE);
    expect(segs[0]!.text).toContain("데모 결과예요");
    expect(segs.length).toBe(12);
    const starts = segs.map((s) => s.startMs!);
    expect([...starts].sort((a, b) => a - b)).toEqual(starts);
    expect(segs.at(-1)!.endMs!).toBeLessThanOrEqual(95_000);
    expect(segs.at(-1)!.endMs!).toBeGreaterThan(90_000);
    expect(new Set(segs.slice(1).map((s) => s.speaker))).toEqual(new Set(["인터뷰어", "인터뷰이"]));
    expect(buildDemoSegments(null).length).toBeGreaterThanOrEqual(2);
    expect(buildDemoSegments(10 * 3600_000).length).toBe(600);
  });
});

describe("Whisper prompt (용어 힌트 + 이전 구간 문맥)", () => {
  it("용어 힌트와 직전 구간 끝부분을 합치고, diarize 모델에는 보내지 않는다", () => {
    expect(buildPrompt({ glossary: "스튜디오1216\n053meta, 김대표", model: "whisper-1", language: "ko" })).toBe("용어: 스튜디오1216, 053meta, 김대표.");
    const p = buildPrompt({ glossary: "053meta", previousText: "앞 구간의 마지막 문장입니다.", model: "whisper-1", language: "en" });
    expect(p).toBe("053meta. 앞 구간의 마지막 문장입니다.");
    expect(buildPrompt({ glossary: "x", model: "gpt-4o-transcribe-diarize" })).toBeUndefined();
    expect(buildPrompt({ model: "whisper-1" })).toBeUndefined();
    const prev = Array.from({ length: 60 }, (_, i) => `문장${i}`).join(" ");
    const long = buildPrompt({ previousText: prev, model: "whisper-1" })!;
    expect(long.length).toBeLessThanOrEqual(160);
    expect(prev.endsWith(long)).toBe(true);
  });

  it("긴 용어 힌트도 Whisper 의 224토큰 창 안에 맞춘다 — 앞쪽(먼저 적은) 용어가 남고 뒤쪽이 빠진다", () => {
    // 검수에서 쓴 40개 용어(약 320자) — 예전에는 400자 한도 안이라 전부 보냈고, 직전 구간 160자와 합쳐 ~380토큰 → Whisper 가 앞 ~157토큰(첫 용어들)을 버렸다
    const glossary =
      "스튜디오1216, 한빛공방, 김민서 대표, 이도윤 팀장, 박서준 이사, 최유진 매니저, 053메타, 유로사, 라이브커머스, 크라우드펀딩, 스마트스토어, 브랜드 리뉴얼, 와디즈, 텀블벅, 쿠팡 로켓배송, 네이버 쇼핑라이브, 해외 직구, 수출바우처, 중소벤처기업부, 소상공인시장진흥공단, 성수동 팝업스토어, 대구 동성로, 경북대 창업보육센터, 액셀러레이터, 시드 투자, 프리A 라운드, 엔젤투자자, 지역특화사업, 로컬크리에이터, 업사이클링, 친환경 포장재, 공방 클래스, 원데이 클래스, 굿즈 제작, 협업 브랜드, 인플루언서 마케팅, 숏폼 콘텐츠, 릴스, 유튜브 쇼츠, 구독 서비스";
    const previousText =
      "네 그래서 저희가 처음에는 작은 공방으로 시작을 했는데요 그게 이제 입소문이 나면서 주문이 점점 늘어나게 됐고 작년부터는 온라인 판매를 본격적으로 시작하게 됐습니다 그 과정에서 가장 어려웠던 건 아무래도 물류였어요 포장이랑 배송을 저희가 직접 다 해야 했으니까요";
    expect(estimateWhisperTokens(`용어: ${glossary}.`)).toBeGreaterThan(WHISPER_PROMPT_TOKEN_LIMIT);

    const first = buildPrompt({ glossary, model: "whisper-1", language: "ko" })!;
    const next = buildPrompt({ glossary, previousText, model: "whisper-1", language: "ko" })!;
    for (const p of [first, next]) {
      expect(estimateWhisperTokens(p)).toBeLessThanOrEqual(PROMPT_TOKEN_BUDGET);
      expect(p.startsWith("용어: 스튜디오1216, 한빛공방, 김민서 대표, 이도윤 팀장")).toBe(true);
      expect(p).not.toContain("구독 서비스");
    }
    // 용어는 예산 안에서 적은 순서 그대로, 잘린 용어 없이
    const terms = first.replace(/^용어: /, "").replace(/\.$/, "").split(", ");
    expect(terms.length).toBeGreaterThanOrEqual(15);
    expect(glossary.startsWith(terms.join(", "))).toBe(true);
    expect(estimateWhisperTokens(first)).toBeLessThanOrEqual(GLOSSARY_TOKEN_BUDGET);
    // 두 번째 구간부터: 용어 뒤에 직전 구간의 끝부분(낱말 단위)이 남는다
    const tail = next.slice(first.length + 1);
    expect(tail.length).toBeGreaterThan(20);
    expect(previousText.endsWith(tail)).toBe(true);
    expect(tail.endsWith("했으니까요")).toBe(true);
  });

  it("토큰 어림값: 한글(고유명사)은 글자당 1토큰 이상, 영문은 훨씬 적게 — 영어 용어는 더 많이 들어간다", () => {
    expect(estimateWhisperTokens("김민서")).toBeGreaterThanOrEqual(3);
    expect(estimateWhisperTokens("Studio")).toBeLessThan(3);
    const english = Array.from({ length: 60 }, (_, i) => `Term${i} Name`).join(", ");
    const p = buildPrompt({ glossary: english, previousText: "and so my fellow Americans ask not what your country can do for you", model: "whisper-1", language: "en" })!;
    expect(estimateWhisperTokens(p)).toBeLessThanOrEqual(PROMPT_TOKEN_BUDGET);
    expect(p.startsWith("Term0 Name, Term1 Name")).toBe(true);
    expect(p.endsWith("can do for you")).toBe(true);
    // 용어 하나가 예산보다 길면 앞부분만 넣는다
    const huge = buildPrompt({ glossary: "가".repeat(400), model: "whisper-1", language: "ko" })!;
    expect(huge.startsWith("용어: 가가가")).toBe(true);
    expect(estimateWhisperTokens(huge)).toBeLessThanOrEqual(GLOSSARY_TOKEN_BUDGET);
  });

  it("같은 말을 되풀이한 이전 구간(환각 루프)은 문맥으로 넘기지 않는다", () => {
    const loop = "ask what you can do for me ".repeat(12);
    expect(isRepetitive(loop)).toBe(true);
    expect(isRepetitive("오늘 인터뷰에 응해 주셔서 감사합니다 먼저 창업하게 된 계기를 말씀해 주세요 대학 때부터 생각했습니다")).toBe(false);
    expect(buildPrompt({ glossary: "053meta", previousText: loop, model: "whisper-1", language: "en" })).toBe("053meta.");
  });
});

describe("브라우저 Whisper 진행률 분모", () => {
  it("30초 창·5초 겹침 기준 창 수", () => {
    expect(countWindows(16_000 * 11)).toBe(1);
    expect(countWindows(16_000 * 30)).toBe(1);
    expect(countWindows(16_000 * 31)).toBe(2);
    expect(countWindows(16_000 * 50)).toBe(2);
    expect(countWindows(16_000 * 51)).toBe(3);
    expect(countWindows(16_000 * 3600)).toBe(180);
  });
});
