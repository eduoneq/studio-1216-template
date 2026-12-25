"use client";

import type { LiveMarker } from "@/lib/types";

/**
 * 바로 녹음 조각 보관 — 이 브라우저의 IndexedDB.
 * 녹음 중 2초마다 조각을 적어 두어, 탭이 닫히거나 새로 고침돼도 그때까지의 녹음을 되살린다.
 * 올리기가 끝나면 지운다. 서버로 보내지 않는 담당자 컴퓨터 안의 임시 보관이다.
 * IndexedDB 를 쓸 수 없는 브라우저(일부 사생활 보호 창)에서는 모든 함수가 조용히 실패하고, 녹음은 메모리에만 있다.
 */

export type StoredState = "recording" | "stopped" | "uploading" | "upload-failed";

export interface StoredSession {
  id: string;
  projectId: string;
  startedAt: number;
  mime: string;
  ext: string;
  name: string;
  elapsedMs: number;
  markers: LiveMarker[];
  state: StoredState;
  chunkCount: number;
  bytes: number;
  updatedAt: number;
}

const DB_NAME = "studio1216-live";
const VERSION = 1;
const SESSIONS = "sessions";
const CHUNKS = "chunks";

let opening: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (opening) return opening;
  opening = new Promise((resolve) => {
    try {
      if (typeof indexedDB === "undefined") return resolve(null);
      const req = indexedDB.open(DB_NAME, VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(SESSIONS)) db.createObjectStore(SESSIONS, { keyPath: "id" });
        if (!db.objectStoreNames.contains(CHUNKS)) db.createObjectStore(CHUNKS, { keyPath: ["sessionId", "seq"] });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return opening;
}

function done(tx: IDBTransaction): Promise<boolean> {
  return new Promise((resolve) => {
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => resolve(false);
    tx.onabort = () => resolve(false);
  });
}

export async function storageAvailable(): Promise<boolean> {
  return (await openDb()) !== null;
}

export async function putSession(session: StoredSession): Promise<boolean> {
  const db = await openDb();
  if (!db) return false;
  try {
    const tx = db.transaction(SESSIONS, "readwrite");
    tx.objectStore(SESSIONS).put(session);
    return await done(tx);
  } catch {
    return false;
  }
}

export async function patchSession(id: string, patch: Partial<Omit<StoredSession, "id">>): Promise<boolean> {
  const db = await openDb();
  if (!db) return false;
  try {
    const tx = db.transaction(SESSIONS, "readwrite");
    const store = tx.objectStore(SESSIONS);
    const req = store.get(id);
    req.onsuccess = () => {
      const cur = req.result as StoredSession | undefined;
      if (cur) store.put({ ...cur, ...patch, updatedAt: Date.now() });
    };
    return await done(tx);
  } catch {
    return false;
  }
}

/** 조각 하나와 세션 요약(조각 수·크기)을 한 번에 적는다 */
export async function appendChunk(id: string, seq: number, blob: Blob, summary: { elapsedMs: number; bytes: number }): Promise<boolean> {
  const db = await openDb();
  if (!db) return false;
  try {
    const tx = db.transaction([SESSIONS, CHUNKS], "readwrite");
    tx.objectStore(CHUNKS).put({ sessionId: id, seq, blob });
    const store = tx.objectStore(SESSIONS);
    const req = store.get(id);
    req.onsuccess = () => {
      const cur = req.result as StoredSession | undefined;
      if (cur) store.put({ ...cur, chunkCount: Math.max(cur.chunkCount, seq + 1), bytes: summary.bytes, elapsedMs: summary.elapsedMs, updatedAt: Date.now() });
    };
    return await done(tx);
  } catch {
    return false;
  }
}

export async function listSessions(): Promise<StoredSession[]> {
  const db = await openDb();
  if (!db) return [];
  try {
    const tx = db.transaction(SESSIONS, "readonly");
    const req = tx.objectStore(SESSIONS).getAll();
    const ok = await done(tx);
    if (!ok) return [];
    return ((req.result as StoredSession[]) ?? []).sort((a, b) => b.startedAt - a.startedAt);
  } catch {
    return [];
  }
}

/** 적어 둔 조각을 순서대로 이어 붙인 녹음 파일 */
export async function readSessionBlob(id: string, type: string): Promise<Blob | null> {
  const db = await openDb();
  if (!db) return null;
  try {
    const tx = db.transaction(CHUNKS, "readonly");
    const req = tx.objectStore(CHUNKS).getAll(IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER]));
    const ok = await done(tx);
    if (!ok) return null;
    const rows = ((req.result as Array<{ seq: number; blob: Blob }>) ?? []).sort((a, b) => a.seq - b.seq);
    if (!rows.length) return null;
    return new Blob(
      rows.map((r) => r.blob),
      { type },
    );
  } catch {
    return null;
  }
}

export async function deleteSession(id: string): Promise<boolean> {
  const db = await openDb();
  if (!db) return false;
  try {
    const tx = db.transaction([SESSIONS, CHUNKS], "readwrite");
    tx.objectStore(SESSIONS).delete(id);
    tx.objectStore(CHUNKS).delete(IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER]));
    return await done(tx);
  } catch {
    return false;
  }
}

// ───────────────────────── 쓰는 중 표시 (Web Locks) ─────────────────────────
// 녹음 중이거나 올리는 중인 세션은 그 탭이 잠금을 쥔다. 되살리기 목록은 잠금이 없는(주인이 없는) 세션만 보여 준다 —
// 같은 컴퓨터의 다른 탭에서 녹음 중인 것을 '되살리기'로 잘못 올리거나 지우지 않게.

const LOCK_PREFIX = "studio1216-live:";
interface LockHold {
  release: (() => void) | null;
  wanted: boolean;
}
const holds = new Map<string, LockHold>();
/** Web Locks 가 없는 브라우저 — 이 탭이 쥔 것만 안다 */
const localHeld = new Set<string>();

interface LockManagerLike {
  request(name: string, cb: () => Promise<void>): Promise<unknown>;
  query(): Promise<{ held?: Array<{ name?: string }> }>;
}

function lockManager(): LockManagerLike | null {
  const locks = (typeof navigator !== "undefined" ? (navigator as unknown as { locks?: LockManagerLike }).locks : undefined) ?? null;
  return locks && typeof locks.request === "function" ? locks : null;
}

export function lockSession(id: string): void {
  localHeld.add(id);
  const locks = lockManager();
  if (!locks || holds.has(id)) return;
  const hold: LockHold = { release: null, wanted: true };
  holds.set(id, hold);
  void locks
    .request(
      LOCK_PREFIX + id,
      () =>
        new Promise<void>((resolve) => {
          // 잠금을 받기 전에 이미 놓으라고 했다면 바로 놓는다
          if (!hold.wanted) resolve();
          else hold.release = resolve;
        }),
    )
    .catch(() => undefined);
}

export function unlockSession(id: string): void {
  localHeld.delete(id);
  const hold = holds.get(id);
  if (!hold) return;
  holds.delete(id);
  hold.wanted = false;
  hold.release?.();
}

/** 지금 어느 탭이든 쓰고 있는 세션 id */
export async function lockedSessionIds(): Promise<Set<string>> {
  const out = new Set(localHeld);
  const locks = lockManager();
  if (!locks) return out;
  try {
    const q = await locks.query();
    for (const l of q.held ?? []) if (l.name?.startsWith(LOCK_PREFIX)) out.add(l.name.slice(LOCK_PREFIX.length));
  } catch {
    /* 조회 실패 — 이 탭 것만 */
  }
  return out;
}
