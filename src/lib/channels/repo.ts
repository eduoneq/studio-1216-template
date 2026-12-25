import "server-only";
import { asc, eq } from "drizzle-orm";
import { getDb, getSqlite } from "@/lib/db/client";
import { channels, type ChannelRow } from "@/lib/db/schema";
import { AppError } from "@/lib/server/errors";
import { newId } from "@/lib/server/ids";
import { isValidEmail } from "@/lib/pre/validate";
import type { ChannelDTO } from "@/lib/types";

/** 처음 넣는 채널(마이그레이션 0007 과 같은 값). 북톡·우리집인테리어의 slug·메일은 확정 시 교체 */
export const SEED_CHANNELS = [
  { id: "ch_seedhagojob", name: "하고잡", slug: "hagojob", email: "hagojob101@gmail.com", position: 0, isDefault: true },
  { id: "ch_seedbooktalk", name: "북톡", slug: "booktalk", email: "", position: 1, isDefault: false },
  { id: "ch_seedwoorijip", name: "우리집인테리어", slug: "woorijip", email: "", position: 2, isDefault: false },
] as const;

const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/;

export function toChannelDTO(row: ChannelRow): ChannelDTO {
  return { id: row.id, name: row.name, slug: row.slug, email: row.email, position: row.position, isDefault: row.isDefault };
}

/** 순서대로 모든 채널 */
export function listChannels(): ChannelDTO[] {
  return getDb().select().from(channels).orderBy(asc(channels.position), asc(channels.createdAt)).all().map(toChannelDTO);
}

export function getChannel(id: string): ChannelDTO | null {
  const row = getDb().select().from(channels).where(eq(channels.id, id)).get();
  return row ? toChannelDTO(row) : null;
}

export function getChannelBySlug(slug: string): ChannelDTO | null {
  const row = getDb().select().from(channels).where(eq(channels.slug, slug.trim().toLowerCase())).get();
  return row ? toChannelDTO(row) : null;
}

/** 기본 채널(없으면 첫 채널, 채널이 없으면 null) */
export function getDefaultChannel(): ChannelDTO | null {
  const all = listChannels();
  return all.find((c) => c.isDefault) ?? all[0] ?? null;
}

export function requireChannel(id: string): ChannelDTO {
  const c = getChannel(id);
  if (!c) throw new AppError("NOT_FOUND", "채널을 찾을 수 없어요.", { status: 404 });
  return c;
}

function cleanName(name: string): string {
  const v = name.trim().slice(0, 40);
  if (!v) throw new AppError("VALIDATION", "채널 이름을 적어 주세요.", { status: 400 });
  return v;
}

function cleanEmail(email: string): string {
  const v = email.trim().slice(0, 120);
  if (v && !isValidEmail(v)) throw new AppError("VALIDATION", "문의 메일 주소를 확인해 주세요.", { status: 400 });
  return v;
}

export function createChannel(input: { name: string; slug: string; email?: string }): ChannelDTO {
  const name = cleanName(input.name);
  const slug = input.slug.trim().toLowerCase();
  if (!SLUG_RE.test(slug)) throw new AppError("VALIDATION", "주소용 이름은 영문 소문자·숫자·하이픈으로 2~32자 적어 주세요.", { status: 400 });
  if (getChannelBySlug(slug)) throw new AppError("CONFLICT", "같은 주소용 이름의 채널이 이미 있어요.", { status: 409 });
  const email = cleanEmail(input.email ?? "");
  const now = Date.now();
  const all = listChannels();
  const row: ChannelRow = {
    id: newId("ch"),
    name,
    slug,
    email,
    position: all.length ? Math.max(...all.map((c) => c.position)) + 1 : 0,
    isDefault: all.length === 0,
    createdAt: now,
    updatedAt: now,
  };
  getDb().insert(channels).values(row).run();
  return toChannelDTO(row);
}

/** 이름·문의 메일 고치기, 기본 채널 정하기, 순서 옮기기(위·아래로 한 칸) */
export function updateChannel(id: string, patch: { name?: string; email?: string; makeDefault?: boolean; move?: "up" | "down" }): ChannelDTO {
  const cur = requireChannel(id);
  const now = Date.now();
  getSqlite().transaction(() => {
    const next: Partial<ChannelRow> = { updatedAt: now };
    if (patch.name !== undefined) next.name = cleanName(patch.name);
    if (patch.email !== undefined) next.email = cleanEmail(patch.email);
    getDb().update(channels).set(next).where(eq(channels.id, id)).run();
    if (patch.makeDefault) {
      getDb().update(channels).set({ isDefault: false, updatedAt: now }).run();
      getDb().update(channels).set({ isDefault: true, updatedAt: now }).where(eq(channels.id, id)).run();
    }
    if (patch.move) {
      const ordered = listChannels();
      const i = ordered.findIndex((c) => c.id === id);
      const j = patch.move === "up" ? i - 1 : i + 1;
      if (i >= 0 && j >= 0 && j < ordered.length) {
        [ordered[i], ordered[j]] = [ordered[j]!, ordered[i]!];
        // 순서 값이 겹쳐 있어도 0부터 다시 매긴다
        ordered.forEach((c, k) => {
          getDb().update(channels).set({ position: k, updatedAt: now }).where(eq(channels.id, c.id)).run();
        });
      }
    }
  })();
  return getChannel(cur.id)!;
}
