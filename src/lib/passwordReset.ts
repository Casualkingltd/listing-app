import crypto from "node:crypto";
import { db } from "./db";
import { checkPassword, hashPassword } from "./users";

// Forgotten admin password. RESET_CODE is added to the hosting settings only when it is needed, so there is
// normally no code that could be guessed or stolen. Each code works once.
export const RESET_CODE_MIN = 20;
const USED = "reset_code_used";
const code = () => (process.env.RESET_CODE || "").trim();

export function resetCodeState(): "none" | "short" | "used" | "ready" {
  const c = code();
  if (!c) return "none";
  if (c.length < RESET_CODE_MIN) return "short";
  const used = db().prepare(`SELECT value FROM settings WHERE key = ?`).get(USED) as { value: string } | undefined;
  return used?.value && checkPassword(c, used.value) ? "used" : "ready";
}

export function resetCodeMatches(typed: string) {
  const sha = (s: string) => crypto.createHash("sha256").update(s).digest();
  return resetCodeState() === "ready" && crypto.timingSafeEqual(sha(typed.trim()), sha(code()));
}

export function markResetCodeUsed() {
  db().prepare(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(USED, hashPassword(code()));
}
