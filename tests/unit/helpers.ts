import { createProject } from "@/lib/projects/repo";
import { createMediaSlot, updateMedia } from "@/lib/media/repo";
import { writeTranscriptFromStt, type NormalizedSegment } from "@/lib/transcripts/repo";
import { resetConfigForTests } from "@/lib/server/config";

/** 테스트용 프로젝트 + 준비된(ready) 파일 + (선택) 전사본 */
export function seedProject(opts: { title?: string; segments?: NormalizedSegment[]; durationMs?: number } = {}) {
  resetConfigForTests();
  const project = createProject({ title: opts.title ?? "테스트 인터뷰", interviewee: "김인터뷰" });
  const slot = createMediaSlot({ projectId: project.id, originalName: "interview-1.m4a", sizeBytes: 1000, mimeType: "audio/mp4" });
  const media = updateMedia(slot.id, { status: "ready", durationMs: opts.durationMs ?? 120_000, audioPath: `media/${project.id}/${slot.id}/audio.mp3`, kind: "audio" });
  const transcript = opts.segments
    ? writeTranscriptFromStt({
        projectId: project.id,
        mediaId: media.id,
        source: "stt",
        provider: "test",
        model: "test-model",
        language: "ko",
        isDemo: false,
        durationMs: media.durationMs,
        segments: opts.segments,
      })
    : null;
  return { project, media, transcript };
}

export const SAMPLE_SEGMENTS: NormalizedSegment[] = [
  { startMs: 0, endMs: 4200, speaker: "인터뷰어", text: "오늘 인터뷰에 응해 주셔서 감사합니다. 먼저 창업하게 된 계기를 말씀해 주세요." },
  { startMs: 4200, endMs: 11800, speaker: "김대표", text: "대학 때부터 지역 공방들이 온라인 판로가 없어 문을 닫는 걸 보고 플랫폼을 만들고 싶었습니다." },
  { startMs: 11800, endMs: 17500, speaker: "인터뷰어", text: "처음 1년 동안 가장 어려웠던 점은 무엇이었나요?" },
  { startMs: 17500, endMs: 26000, speaker: "김대표", text: "자금보다 사람을 구하는 게 더 어려웠어요. 결국 공방 사장님들이 직접 추천해 준 분들과 함께 시작했습니다." },
  { startMs: 26000, endMs: 33000, speaker: "김대표", text: "지금은 입점 공방이 120곳이고, 재구매율이 40퍼센트 정도 됩니다." },
];
