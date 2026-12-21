"use client";

// Keeps the Add product form's pictures (and other parts the form boxes don't hold) in this browser while
// the seller moves around with Back and Next. Files cannot go in localStorage, so they are kept in
// IndexedDB. Everything kept before the last product was sent (made) is ignored, so a new product
// never starts with the last one's pictures.

const SENT_AT = "lf.sentAt";
const DB = "listflow-drafts";
const STORE = "files";

/** Called when the Add product form is sent: everything kept until now belongs to that product. */
export const stampSent = () => {
  try {
    localStorage.setItem(SENT_AT, String(Date.now()));
  } catch {}
};
const sentAt = () => {
  try {
    return Number(localStorage.getItem(SENT_AT) || 0);
  } catch {
    return 0;
  }
};

/** Small things (the AI's price suggestions...) kept with the time they were kept. */
export function keepJson(key: string, v: unknown) {
  try {
    if (v == null) localStorage.removeItem(`lf.keep:${key}`);
    else localStorage.setItem(`lf.keep:${key}`, JSON.stringify({ at: Date.now(), v }));
  } catch {}
}
export function readJson<T>(key: string): T | null {
  try {
    const s = JSON.parse(localStorage.getItem(`lf.keep:${key}`) || "null") as { at: number; v: T } | null;
    return s && s.at > sentAt() ? s.v : null;
  } catch {
    return null;
  }
}

const open = () =>
  new Promise<IDBDatabase>((ok, bad) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => ok(r.result);
    r.onerror = () => bad(r.error);
  });

type Kept = { at: number; files: { name: string; type: string; lastModified: number; blob: Blob }[]; meta?: unknown };

/** Keeps these files (and anything else about them) under `key`, replacing what was kept. */
export async function keepFiles(key: string, files: File[], meta?: unknown) {
  try {
    const db = await open();
    const v: Kept = { at: Date.now(), files: files.map((f) => ({ name: f.name, type: f.type, lastModified: f.lastModified, blob: f })), meta };
    await new Promise<void>((ok) => {
      const t = db.transaction(STORE, "readwrite");
      t.objectStore(STORE).put(v, key);
      t.oncomplete = () => ok();
      t.onerror = () => ok();
    });
    db.close();
  } catch {
    /* private window or storage off: the pictures are simply not kept */
  }
}

/** The files kept under `key` since the last product was sent, or null. */
export async function readFiles<M = unknown>(key: string): Promise<{ files: File[]; meta?: M } | null> {
  try {
    const db = await open();
    const v = await new Promise<Kept | undefined>((ok) => {
      const r = db.transaction(STORE).objectStore(STORE).get(key);
      r.onsuccess = () => ok(r.result as Kept | undefined);
      r.onerror = () => ok(undefined);
    });
    db.close();
    if (!v || v.at <= sentAt()) return null;
    return { files: v.files.map((f) => new File([f.blob], f.name, { type: f.type, lastModified: f.lastModified })), meta: v.meta as M };
  } catch {
    return null;
  }
}

/** Forgets everything kept for the form (Start fresh). */
export function forgetKept() {
  stampSent();
}
