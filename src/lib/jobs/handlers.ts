import "server-only";
import type { JobHandler } from "./types";
import { mediaProcessHandler } from "@/lib/media/process-job";
import { transcribeHandler } from "@/lib/stt/transcribe-job";
import { draftsHandler } from "@/lib/ai/drafts-job";
import { qaHandler } from "@/lib/ai/qa-job";
import { visualHandler } from "@/lib/higgsfield/visual-job";
import { researchHandler } from "@/lib/research/job";
import { cutHandler } from "@/lib/media/silence/cut-job";
import { editAiHandler } from "@/lib/media/edit/ai-job";
import { preInterviewNoteHandler } from "@/lib/pre-interview/note-job";
import { scriptHandler } from "@/lib/script/job";

/** 작업 유형별 처리기 등록부 */
export const jobHandlers: JobHandler[] = [mediaProcessHandler, transcribeHandler, draftsHandler, qaHandler, visualHandler, researchHandler, cutHandler, scriptHandler];
jobHandlers.push(preInterviewNoteHandler);
jobHandlers.push(editAiHandler);
