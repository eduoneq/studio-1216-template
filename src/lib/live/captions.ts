/**
 * 실시간 자막 (순수 로직 — 브라우저 음성 인식 결과를 줄로 모으고, 어떤 방식으로 켤지 정한다).
 *
 * 자막은 녹음 중 '지금 잘 듣고 있다'를 보여 주는 미리보기다. 전사문은 녹음을 마친 뒤 Whisper 가 녹음 파일로 만든다.
 * 브라우저 음성 인식(Web Speech API)은 두 방식이 있다.
 *  - 기기 안(processLocally): 말소리가 이 컴퓨터 밖으로 나가지 않는다. Chrome 은 언어 팩(한국어)을 한 번 내려받아야 한다.
 *  - 브라우저 서버: Chrome 은 Google, Safari 는 Apple 서버로 말소리를 보내 글자로 바꾼다.
 * 기기 안이 되면 기본으로 켜고, 서버 방식은 담당자가 켤 때만 쓴다(개인정보 처리방침: 연결하지 않은 기능은 밖으로 보내지 않는다).
 */

export type LocalAvailability = "available" | "downloadable" | "downloading" | "unavailable" | "unknown";
export type CaptionEngine = "local" | "cloud";

export interface CaptionSupport {
  /** SpeechRecognition 이 있는가 */
  api: boolean;
  /** 기기 안 인식 상태(브라우저가 알려 주지 않으면 unknown) */
  local: LocalAvailability;
  /** 브라우저 서버 인식을 쓸 수 있는가 */
  cloud: boolean;
}

export interface CaptionPlan {
  /** 녹음을 시작하면 이 방식으로 자막을 켠다(null 이면 자막 없음) */
  engine: CaptionEngine | null;
  /** 기기 안 한국어를 내려받아 쓸 수 있다 */
  canDownload: boolean;
  /** 서버 방식만 가능하고 아직 켜지 않았다 — 켜기 스위치와 안내를 보인다 */
  cloudOffer: boolean;
}

/**
 * 기기 안 > (담당자가 켠) 서버 > 없음.
 * cloudOptIn 은 담당자가 '브라우저 서버로 자막 켜기'를 고른 적이 있는지(이 브라우저에 기억).
 */
export function planCaptions(support: CaptionSupport | null, cloudOptIn: boolean): CaptionPlan {
  if (!support || !support.api) return { engine: null, canDownload: false, cloudOffer: false };
  const canDownload = support.local === "downloadable" || support.local === "downloading";
  if (support.local === "available") return { engine: "local", canDownload: false, cloudOffer: false };
  if (support.cloud && cloudOptIn) return { engine: "cloud", canDownload, cloudOffer: false };
  return { engine: null, canDownload, cloudOffer: support.cloud };
}

export interface CaptionLine {
  /** 녹음 시작부터(ms) — 그 말이 들리기 시작한 때 */
  atMs: number;
  text: string;
}

/** SpeechRecognitionResultList 의 필요한 모양만 */
export interface ResultLike {
  readonly isFinal: boolean;
  readonly length: number;
  readonly [index: number]: { readonly transcript: string } | undefined;
}

export interface ResultListLike {
  readonly length: number;
  readonly [index: number]: ResultLike | undefined;
}

/** 화면에 다 그리지 않는다 — 최근 줄만(모든 줄은 기억한다) */
export const CAPTION_VISIBLE_LINES = 200;

function clean(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/**
 * 음성 인식 결과를 줄로 모은다.
 * - 확정(isFinal) 결과는 줄이 되고, 아직 듣는 중인 결과는 interim(마지막 흐린 줄)으로 보인다.
 * - 인식 세션은 조용하거나 오래되면 브라우저가 끝낸다 → 다시 시작할 때 결과 번호가 0부터 다시 시작하므로 beginSession() 으로 번호표를 비운다.
 *   그때 아직 확정되지 않은 말은 flush() 로 줄에 넣어 잃지 않는다.
 */
export class CaptionAssembler {
  lines: CaptionLine[] = [];
  interim = "";
  interimAtMs: number | null = null;
  private committed = new Set<number>();
  private firstSeen = new Map<number, number>();

  beginSession(): void {
    this.committed.clear();
    this.firstSeen.clear();
  }

  /** onresult 한 번 — nowMs 는 녹음 시계 값 */
  handle(results: ResultListLike, resultIndex: number, nowMs: number): void {
    const interimParts: string[] = [];
    let interimAt: number | null = null;
    for (let i = Math.max(0, resultIndex); i < results.length; i++) {
      const r = results[i];
      if (!r) continue;
      if (!this.firstSeen.has(i)) this.firstSeen.set(i, nowMs);
      const text = clean(r[0]?.transcript ?? "");
      if (r.isFinal) {
        if (this.committed.has(i)) continue;
        this.committed.add(i);
        if (text) this.lines.push({ atMs: this.firstSeen.get(i) ?? nowMs, text });
      } else if (text) {
        interimParts.push(text);
        interimAt ??= this.firstSeen.get(i) ?? nowMs;
      }
    }
    this.interim = interimParts.join(" ");
    this.interimAtMs = this.interim ? interimAt : null;
  }

  /** 세션이 끝날 때 아직 확정되지 않은 말을 줄로 넣는다 */
  flush(nowMs: number): void {
    if (this.interim) this.lines.push({ atMs: this.interimAtMs ?? nowMs, text: this.interim });
    this.interim = "";
    this.interimAtMs = null;
  }
}
