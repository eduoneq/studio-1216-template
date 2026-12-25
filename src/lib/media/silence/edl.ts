/**
 * CMX3600 EDL 컷 목록 (순수 함수).
 *
 *   TITLE: 시퀀스 이름
 *   FCM: NON-DROP FRAME
 *
 *   001  AX       AA/V  C        00:00:00:00 00:00:05:12 00:00:00:00 00:00:05:12
 *   * FROM CLIP NAME: interview.mp4
 *
 * 릴 이름은 파일 기반 원본에 흔히 쓰는 AX, 원본 연결은 '* FROM CLIP NAME:' 줄의 파일 이름으로 한다.
 * 트랙은 영상이면 AA/V(영상 + 음성 1·2), 음성만이면 AA. 원본 시각은 파일 처음을 00:00:00:00 으로 센다.
 */
import { frameClips, framesToTimecode, type FrameRateInfo } from "./timecode";
import type { TimeRange } from "./plan";
import type { CutListSource } from "./xml";

export interface EdlInput {
  title: string;
  source: Pick<CutListSource, "fileName" | "durationMs" | "hasVideo">;
  frameRate: FrameRateInfo;
  keeps: readonly TimeRange[];
  /** 머리말 아래 주석 줄(* …)로 넣을 안내 */
  notes?: string[];
}

export const EDL_REEL = "AX";

/** 한 줄 값 정리: 줄바꿈·제어 문자를 지운다 */
function oneLine(text: string): string {
  return text.normalize("NFC").replace(/[\u0000-\u001F\u007F]+/g, " ").replace(/\s+/g, " ").trim();
}

export function buildEdl(input: EdlInput): string {
  const fr = input.frameRate;
  const clips = frameClips(input.keeps, fr, input.source.durationMs);
  const track = input.source.hasVideo ? "AA/V" : "AA";
  const clipName = oneLine(input.source.fileName);
  const lines: string[] = [`TITLE: ${oneLine(input.title)}`, "FCM: NON-DROP FRAME", ""];
  clips.forEach((c, i) => {
    const num = String(i + 1).padStart(3, "0");
    const tc = [c.srcIn, c.srcOut, c.recIn, c.recOut].map((f) => framesToTimecode(f, fr)).join(" ");
    lines.push(`${num}  ${EDL_REEL.padEnd(8)} ${track.padEnd(5)} C        ${tc}`);
    lines.push(`* FROM CLIP NAME: ${clipName}`);
    if (i === 0) for (const note of input.notes ?? []) lines.push(`* ${oneLine(note)}`);
    lines.push("");
  });
  return lines.join("\r\n");
}
