import crypto from "node:crypto";
import { addAudit } from "./audit";
import { db, type User } from "./db";

// The key for Claude's entrance (/api/claude): one at a time, made by an admin on Settings → Claude.
// Only its fingerprint is kept, so it is shown once and can never be read back. It opens the entrance only:
// no orders, no buyers' details, no settings and no marketplace logins.

const KEY = "claude_key";
type Saved = { hash: string; tail: string; user_id: number; made_at: string; publish: boolean; used_at?: string };

const hashOf = (k: string) => crypto.createHash("sha256").update(k).digest("hex");

function read(): Saved | null {
  const row = db().prepare(`SELECT value FROM settings WHERE key = ?`).get(KEY) as { value: string } | undefined;
  try {
    return row ? (JSON.parse(row.value) as Saved) : null;
  } catch {
    return null;
  }
}
function write(s: Saved) {
  db().prepare(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(KEY, JSON.stringify(s));
}

export function claudeKeyInfo() {
  const s = read();
  return s ? { tail: s.tail, madeAt: s.made_at, usedAt: s.used_at ?? null, publish: s.publish } : null;
}

/** Makes a new key (the old one stops working) and gives it back, this once. New keys can add drafts only. */
export function makeClaudeKey(userId: number): string {
  const k = `lf_${crypto.randomBytes(32).toString("base64url")}`;
  write({ hash: hashOf(k), tail: k.slice(-4), user_id: userId, made_at: new Date().toISOString(), publish: false });
  return k;
}
export function removeClaudeKey() {
  db().prepare(`DELETE FROM settings WHERE key = ?`).run(KEY);
}
export function setClaudePublish(on: boolean) {
  const s = read();
  if (s) write({ ...s, publish: on });
}

export type ClaudeCaller = { user: Pick<User, "id" | "username">; publish: boolean };

const g = globalThis as unknown as { __claudeRefusedAt?: number };

/** Who a request with this key acts for, or null. The person who made the key must still be an admin here. */
export function checkClaudeKey(req: Request): ClaudeCaller | null {
  const given = (req.headers.get("authorization") ?? "").match(/^Bearer\s+(\S+)$/i)?.[1] ?? "";
  const s = read();
  if (s && given && crypto.timingSafeEqual(Buffer.from(hashOf(given)), Buffer.from(s.hash))) {
    const user = db().prepare(`SELECT id, username FROM users WHERE id = ? AND is_admin = 1`).get(s.user_id) as { id: number; username: string } | undefined;
    if (user) {
      if (!s.used_at || Date.now() - Date.parse(s.used_at) > 60_000) write({ ...s, used_at: new Date().toISOString() });
      return { user, publish: s.publish };
    }
  }
  // Logged once a minute at most, so a stranger cannot fill the log.
  if (!g.__claudeRefusedAt || Date.now() - g.__claudeRefusedAt > 60_000) {
    g.__claudeRefusedAt = Date.now();
    addAudit("claude_refused", null, "", (req.headers.get("x-real-ip") || req.headers.get("x-forwarded-for")?.split(",").pop() || "").trim(), { page: "/api/claude" });
  }
  return null;
}
