/**
 * Final Cut Pro 7 XML (xmeml version 5) 컷 목록 — Premiere Pro·DaVinci Resolve 의 '가져오기'가 여는 표준 형식 (순수 함수).
 *
 *  sequence(이름·길이·rate·timecode)
 *   └ media
 *      ├ video: format + track 1개 (clipitem 마다 start·end = 타임라인 프레임, in·out = 원본 프레임) — 영상일 때만
 *      └ audio: 채널 수만큼 track (clipitem 의 sourcetrack 이 원본 채널을 가리킴)
 *  file 요소는 첫 clipitem 에 한 번 적고, 나머지는 <file id="file-1"/> 로 가리킨다.
 *  pathurl 은 file://localhost/<원본 이름> — 편집 프로그램에서 '미디어 다시 연결'로 원본 파일을 고른다.
 */
import { frameClips, framesToTimecode, msToFrames, timelineFrames, type FrameClip, type FrameRateInfo } from "./timecode";
import type { TimeRange } from "./plan";

export interface CutListSource {
  /** 원본 파일 이름 (편집 프로그램이 다시 연결할 이름) */
  fileName: string;
  durationMs: number;
  hasVideo: boolean;
  width: number | null;
  height: number | null;
  /** 오디오 채널 수 (없으면 2) */
  channels: number | null;
  sampleRate: number | null;
}

export interface FcpXmlInput {
  /** 시퀀스 이름 */
  sequenceName: string;
  source: CutListSource;
  frameRate: FrameRateInfo;
  keeps: readonly TimeRange[];
  /** 파일 맨 위 주석으로 넣을 안내 (예: 30fps 가정) */
  notes?: string[];
}

// XML 1.0 에 넣을 수 없는 제어 문자
const XML_INVALID = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g;

export function xmlEscape(text: string): string {
  return text.replace(XML_INVALID, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

/** 주석 안에는 '--' 를 쓸 수 없다 */
function xmlComment(text: string): string {
  return `<!-- ${text.replace(XML_INVALID, "").replace(/-{2,}/g, "-").replace(/-$/, "- ")} -->`;
}

/** pathurl: file://localhost/ + 파일 이름을 조각별 URL 인코딩 */
export function filePathUrl(fileName: string): string {
  const name = fileName.normalize("NFC").replace(/[\\/]/g, "_");
  return `file://localhost/${encodeURIComponent(name)}`;
}

function rateXml(fr: FrameRateInfo, indent: string): string {
  return `${indent}<rate>\n${indent}  <timebase>${fr.timebase}</timebase>\n${indent}  <ntsc>${fr.ntsc ? "TRUE" : "FALSE"}</ntsc>\n${indent}</rate>`;
}

function timecodeXml(fr: FrameRateInfo, indent: string): string {
  return [
    `${indent}<timecode>`,
    rateXml(fr, `${indent}  `),
    `${indent}  <string>${framesToTimecode(0, fr)}</string>`,
    `${indent}  <frame>0</frame>`,
    `${indent}  <displayformat>NDF</displayformat>`,
    `${indent}</timecode>`,
  ].join("\n");
}

export function audioChannelCount(channels: number | null): number {
  return Math.max(1, Math.min(8, Math.round(channels ?? 2) || 2));
}

interface Ctx {
  fr: FrameRateInfo;
  source: CutListSource;
  sourceFrames: number;
  clips: FrameClip[];
  channels: number;
  sampleRate: number;
}

function videoClipId(i: number): string {
  return `clipitem-v1-${i + 1}`;
}

function audioClipId(track: number, i: number): string {
  return `clipitem-a${track}-${i + 1}`;
}

function linksXml(ctx: Ctx, i: number, indent: string): string {
  const links: string[] = [];
  if (ctx.source.hasVideo) {
    links.push(
      [`${indent}<link>`, `${indent}  <linkclipref>${videoClipId(i)}</linkclipref>`, `${indent}  <mediatype>video</mediatype>`, `${indent}  <trackindex>1</trackindex>`, `${indent}  <clipindex>${i + 1}</clipindex>`, `${indent}</link>`].join("\n"),
    );
  }
  for (let t = 1; t <= ctx.channels; t += 1) {
    links.push(
      [
        `${indent}<link>`,
        `${indent}  <linkclipref>${audioClipId(t, i)}</linkclipref>`,
        `${indent}  <mediatype>audio</mediatype>`,
        `${indent}  <trackindex>${t}</trackindex>`,
        `${indent}  <clipindex>${i + 1}</clipindex>`,
        `${indent}  <groupindex>1</groupindex>`,
        `${indent}</link>`,
      ].join("\n"),
    );
  }
  return links.join("\n");
}

function fileXml(ctx: Ctx, first: boolean, indent: string): string {
  if (!first) return `${indent}<file id="file-1"/>`;
  const { fr, source } = ctx;
  const lines = [
    `${indent}<file id="file-1">`,
    `${indent}  <name>${xmlEscape(source.fileName)}</name>`,
    `${indent}  <pathurl>${xmlEscape(filePathUrl(source.fileName))}</pathurl>`,
    rateXml(fr, `${indent}  `),
    `${indent}  <duration>${ctx.sourceFrames}</duration>`,
    timecodeXml(fr, `${indent}  `),
    `${indent}  <media>`,
  ];
  if (source.hasVideo) {
    lines.push(
      `${indent}    <video>`,
      `${indent}      <samplecharacteristics>`,
      rateXml(fr, `${indent}        `),
      `${indent}        <width>${source.width ?? 1920}</width>`,
      `${indent}        <height>${source.height ?? 1080}</height>`,
      `${indent}        <anamorphic>FALSE</anamorphic>`,
      `${indent}        <pixelaspectratio>square</pixelaspectratio>`,
      `${indent}        <fielddominance>none</fielddominance>`,
      `${indent}      </samplecharacteristics>`,
      `${indent}    </video>`,
    );
  }
  lines.push(
    `${indent}    <audio>`,
    `${indent}      <samplecharacteristics>`,
    `${indent}        <depth>16</depth>`,
    `${indent}        <samplerate>${ctx.sampleRate}</samplerate>`,
    `${indent}      </samplecharacteristics>`,
    `${indent}      <channelcount>${ctx.channels}</channelcount>`,
    `${indent}    </audio>`,
    `${indent}  </media>`,
    `${indent}</file>`,
  );
  return lines.join("\n");
}

function clipXml(ctx: Ctx, i: number, kind: "video" | "audio", track: number, firstFile: boolean, indent: string): string {
  const c = ctx.clips[i]!;
  const id = kind === "video" ? videoClipId(i) : audioClipId(track, i);
  const lines = [
    `${indent}<clipitem id="${id}">`,
    `${indent}  <name>${xmlEscape(ctx.source.fileName)}</name>`,
    `${indent}  <enabled>TRUE</enabled>`,
    `${indent}  <duration>${ctx.sourceFrames}</duration>`,
    rateXml(ctx.fr, `${indent}  `),
    `${indent}  <start>${c.recIn}</start>`,
    `${indent}  <end>${c.recOut}</end>`,
    `${indent}  <in>${c.srcIn}</in>`,
    `${indent}  <out>${c.srcOut}</out>`,
    fileXml(ctx, firstFile, `${indent}  `),
  ];
  if (kind === "audio") {
    lines.push(`${indent}  <sourcetrack>`, `${indent}    <mediatype>audio</mediatype>`, `${indent}    <trackindex>${track}</trackindex>`, `${indent}  </sourcetrack>`);
  }
  lines.push(linksXml(ctx, i, `${indent}  `), `${indent}</clipitem>`);
  return lines.join("\n");
}

export function buildFcpXml(input: FcpXmlInput): string {
  const fr = input.frameRate;
  const clips = frameClips(input.keeps, fr, input.source.durationMs);
  const ctx: Ctx = {
    fr,
    source: input.source,
    sourceFrames: Math.max(1, msToFrames(input.source.durationMs, fr)),
    clips,
    channels: audioChannelCount(input.source.channels),
    sampleRate: input.source.sampleRate && input.source.sampleRate > 0 ? Math.round(input.source.sampleRate) : 48_000,
  };
  const total = timelineFrames(clips);
  const width = input.source.width ?? 1920;
  const height = input.source.height ?? 1080;
  let fileWritten = false;
  const takeFirst = () => {
    if (fileWritten) return false;
    fileWritten = true;
    return true;
  };

  const out: string[] = ['<?xml version="1.0" encoding="UTF-8"?>', "<!DOCTYPE xmeml>"];
  for (const note of input.notes ?? []) out.push(xmlComment(note));
  out.push(
    '<xmeml version="5">',
    '  <sequence id="sequence-1">',
    `    <name>${xmlEscape(input.sequenceName)}</name>`,
    `    <duration>${total}</duration>`,
    rateXml(fr, "    "),
    timecodeXml(fr, "    "),
    "    <media>",
    "      <video>",
    "        <format>",
    "          <samplecharacteristics>",
    rateXml(fr, "            "),
    `            <width>${width}</width>`,
    `            <height>${height}</height>`,
    "            <anamorphic>FALSE</anamorphic>",
    "            <pixelaspectratio>square</pixelaspectratio>",
    "            <fielddominance>none</fielddominance>",
    "          </samplecharacteristics>",
    "        </format>",
  );
  if (input.source.hasVideo) {
    out.push("        <track>");
    clips.forEach((_, i) => out.push(clipXml(ctx, i, "video", 1, takeFirst(), "          ")));
    out.push("          <enabled>TRUE</enabled>", "          <locked>FALSE</locked>", "        </track>");
  }
  out.push(
    "      </video>",
    "      <audio>",
    `        <numOutputChannels>${Math.min(2, ctx.channels)}</numOutputChannels>`,
    "        <format>",
    "          <samplecharacteristics>",
    "            <depth>16</depth>",
    `            <samplerate>${ctx.sampleRate}</samplerate>`,
    "          </samplecharacteristics>",
    "        </format>",
  );
  for (let t = 1; t <= ctx.channels; t += 1) {
    out.push("        <track>");
    clips.forEach((_, i) => out.push(clipXml(ctx, i, "audio", t, takeFirst(), "          ")));
    out.push("          <enabled>TRUE</enabled>", "          <locked>FALSE</locked>", "        </track>");
  }
  out.push("      </audio>", "    </media>", "  </sequence>", "</xmeml>", "");
  return out.join("\n");
}
