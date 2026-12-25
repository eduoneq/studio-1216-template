import "server-only";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { mailSettings, type MailSettingsRow } from "@/lib/db/schema";

/** 메일 연결 저장소 — 한 줄(id 'default') */
export const MAIL_SETTINGS_ID = "default";

export function getMailSettingsRow(): MailSettingsRow | undefined {
  return getDb().select().from(mailSettings).where(eq(mailSettings.id, MAIL_SETTINGS_ID)).get();
}

export function saveMailSettingsRow(row: Omit<MailSettingsRow, "id">): void {
  const values = { ...row, id: MAIL_SETTINGS_ID };
  const db = getDb();
  if (getMailSettingsRow()) db.update(mailSettings).set(row).where(eq(mailSettings.id, MAIL_SETTINGS_ID)).run();
  else db.insert(mailSettings).values(values).run();
}

export function updateMailSettingsRow(patch: Partial<Omit<MailSettingsRow, "id">>): void {
  getDb().update(mailSettings).set(patch).where(eq(mailSettings.id, MAIL_SETTINGS_ID)).run();
}

export function deleteMailSettingsRow(): void {
  getDb().delete(mailSettings).where(eq(mailSettings.id, MAIL_SETTINGS_ID)).run();
}
