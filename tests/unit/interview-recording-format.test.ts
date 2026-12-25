import { describe, expect, it } from "vitest";
import {
  answerFormatForMime,
  isAnswerFormat,
  mimeForAnswerFormat,
  openRecorder,
  pickRecordingMime,
  recordedAnswerFormat,
  RECORDING_MIME_CANDIDATES,
  RecordingUnsupportedError,
  supportedRecordingMimes,
} from "@/lib/interview/recording-format";

/** 브라우저별 MediaRecorder.isTypeSupported 흉내 */
const chromeLike = (type: string) => type.startsWith("video/webm") || type.startsWith("video/mp4");
const noWebm = (type: string) => !/webm/i.test(type) && type.startsWith("video/mp4");
const bareMp4Only = (type: string) => type === "video/mp4";

describe("화상 답변 녹화 형식 고르기", () => {
  it("후보를 WebM(vp8·opus) → WebM → MP4(avc1·mp4a) → MP4 순서로 묻는다(오디오 코덱이 빠진 후보는 없다)", () => {
    expect(RECORDING_MIME_CANDIDATES).toEqual([
      "video/webm;codecs=vp8,opus",
      "video/webm",
      "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
      "video/mp4",
    ]);
  });

  it("WebM 을 녹화하는 브라우저는 WebM(vp8·opus)을 고른다", () => {
    expect(pickRecordingMime(chromeLike)).toBe("video/webm;codecs=vp8,opus");
  });

  it("WebM 을 못 하는 브라우저(iOS 18.4 미만 Safari 등)는 MP4 를 고른다", () => {
    expect(pickRecordingMime(noWebm)).toBe("video/mp4;codecs=avc1.42E01E,mp4a.40.2");
    expect(pickRecordingMime(bareMp4Only)).toBe("video/mp4");
    expect(supportedRecordingMimes(noWebm)).toEqual(["video/mp4;codecs=avc1.42E01E,mp4a.40.2", "video/mp4"]);
  });

  it("되는 후보가 없거나 isTypeSupported 가 없으면 null — 참여 전에 안내한다", () => {
    expect(pickRecordingMime(() => false)).toBeNull();
    expect(pickRecordingMime(undefined)).toBeNull();
    expect(pickRecordingMime(null)).toBeNull();
  });

  it("isTypeSupported 가 예외를 던지는 후보는 건너뛴다", () => {
    const throwsOnWebm = (type: string) => {
      if (type.includes("webm")) throw new Error("boom");
      return true;
    };
    expect(pickRecordingMime(throwsOnWebm)).toBe("video/mp4;codecs=avc1.42E01E,mp4a.40.2");
  });
});

describe("녹화기 만들기 (생성자·시작 예외, 형식 확인, 건너뛰기)", () => {
  it("isTypeSupported 가 된다고 해도 생성자가 거절하면 다음 후보로 넘어간다", () => {
    const tried: string[] = [];
    const { recorder, mime } = openRecorder(chromeLike, (type) => {
      tried.push(type);
      if (type.includes("webm")) throw new DOMException("mimeType is not supported", "NotSupportedError");
      return { type };
    });
    expect(mime).toBe("video/mp4;codecs=avc1.42E01E,mp4a.40.2");
    expect(recorder).toEqual({ type: mime });
    expect(tried).toEqual(["video/webm;codecs=vp8,opus", "video/webm", "video/mp4;codecs=avc1.42E01E,mp4a.40.2"]);
  });

  it("모든 후보가 실패하면 RecordingUnsupportedError 로 알린다(마지막 예외를 담는다)", () => {
    const last = new DOMException("nope", "NotSupportedError");
    let caught: unknown = null;
    try {
      openRecorder(chromeLike, () => {
        throw last;
      });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(RecordingUnsupportedError);
    expect((caught as RecordingUnsupportedError).reason).toBe(last);
    expect(() => openRecorder(() => false, () => ({}))).toThrow(RecordingUnsupportedError);
    expect(() => openRecorder(undefined, () => ({}))).toThrow(RecordingUnsupportedError);
  });

  it("start() 가 거절하면 그 녹화기를 정리하고 다음 후보로 넘어간다", () => {
    const discarded: string[] = [];
    const { mime, failed } = openRecorder(chromeLike, (type) => ({ type }), {
      start: (rec) => {
        if (rec.type.includes("webm")) throw new DOMException("start failed", "NotSupportedError");
      },
      discard: (rec) => discarded.push(rec.type),
    });
    expect(mime).toBe("video/mp4;codecs=avc1.42E01E,mp4a.40.2");
    expect(failed).toEqual(["video/webm;codecs=vp8,opus", "video/webm"]);
    expect(discarded).toEqual(["video/webm;codecs=vp8,opus", "video/webm"]);
  });

  it("시작한 녹화기의 실제 형식이 허용 목록 밖이면 다음 후보로 넘어가고, 비어 있으면 그대로 쓴다", () => {
    const actual: Record<string, string> = { "video/webm;codecs=vp8,opus": "video/x-matroska;codecs=avc1", "video/webm": "" };
    const { mime, failed } = openRecorder(chromeLike, (type) => ({ type }), { actualMime: (rec) => actual[rec.type] });
    expect(mime).toBe("video/webm");
    expect(failed).toEqual(["video/webm;codecs=vp8,opus"]);
  });

  it("앞서 실패한 후보는 건너뛰고, 실패했던 후보뿐이면 처음부터 다시 묻는다", () => {
    expect(openRecorder(chromeLike, (type) => ({ type }), { skip: new Set(["video/webm;codecs=vp8,opus", "video/webm"]) }).mime).toBe(
      "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
    );
    expect(openRecorder(noWebm, (type) => ({ type }), { skip: new Set(["video/mp4;codecs=avc1.42E01E,mp4a.40.2", "video/mp4"]) }).mime).toBe(
      "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
    );
  });
});

describe("실제 녹화 형식 → 확장자", () => {
  it("MIME 에서 확장자를 정한다(매개변수·대소문자·공백 무시)", () => {
    expect(answerFormatForMime("video/webm;codecs=vp8,opus")).toBe("webm");
    expect(answerFormatForMime("audio/webm")).toBe("webm");
    expect(answerFormatForMime("video/mp4;codecs=avc1.42001f,mp4a.40.2")).toBe("mp4");
    expect(answerFormatForMime(" VIDEO/MP4 ; codecs=\"avc1.42E01E, mp4a.40.2\"")).toBe("mp4");
    expect(answerFormatForMime("video/x-matroska;codecs=avc1")).toBeNull();
    expect(answerFormatForMime("video/quicktime")).toBeNull();
    expect(answerFormatForMime("")).toBeNull();
    expect(answerFormatForMime(null)).toBeNull();
  });

  it("녹화기가 알려 준 mimeType 이 기준이고, 비어 있으면 고른 후보를 쓴다", () => {
    expect(recordedAnswerFormat("video/mp4;codecs=avc1.42001f,mp4a.40.2", "video/mp4;codecs=avc1.42E01E,mp4a.40.2")).toEqual({
      mime: "video/mp4;codecs=avc1.42001f,mp4a.40.2",
      format: "mp4",
    });
    // 후보와 달라도 실제 녹화 형식을 따른다
    expect(recordedAnswerFormat("video/mp4", "video/webm")).toEqual({ mime: "video/mp4", format: "mp4" });
    expect(recordedAnswerFormat("", "video/mp4")).toEqual({ mime: "video/mp4", format: "mp4" });
    expect(recordedAnswerFormat(undefined, "video/webm;codecs=vp8,opus")).toEqual({ mime: "video/webm;codecs=vp8,opus", format: "webm" });
    // 서버가 받지 않는 형식이면 null (후보로 덮어쓰지 않는다)
    expect(recordedAnswerFormat("video/x-matroska;codecs=avc1", "video/webm")).toBeNull();
    expect(recordedAnswerFormat("", null)).toBeNull();
  });

  it("허용 목록은 webm·mp4 뿐이고, 업로드 Content-Type 은 형식의 기본 MIME 이다", () => {
    expect(isAnswerFormat("webm")).toBe(true);
    expect(isAnswerFormat("mp4")).toBe(true);
    for (const bad of ["mov", "mkv", "MP4", "", null, undefined, 4]) expect(isAnswerFormat(bad)).toBe(false);
    expect(mimeForAnswerFormat("webm")).toBe("video/webm");
    expect(mimeForAnswerFormat("mp4")).toBe("video/mp4");
  });
});
