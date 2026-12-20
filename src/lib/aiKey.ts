import { db } from "./db";
import { decrypt, encrypt } from "./secrets";

// The Anthropic (Claude) API key: Railway's ANTHROPIC_API_KEY, or one typed on Settings → AI keys (stored encrypted).
const KEY = "ai_key";

function stored(): string {
  const row = db().prepare(`SELECT value FROM settings WHERE key = ?`).get(KEY) as { value: string } | undefined;
  try {
    return decrypt<{ key: string }>(row?.value)?.key?.trim() ?? "";
  } catch {
    return "";
  }
}

/** The key in use, and where it came from. */
export function aiKeyInfo(): { key: string; from: "app" | "railway" | null } {
  const s = stored();
  if (s) return { key: s, from: "app" };
  const env = (process.env.ANTHROPIC_API_KEY ?? process.env.ANTHROPIC_KEY ?? process.env.CLAUDE_API_KEY ?? "").trim().replace(/^["']|["']$/g, "");
  return env ? { key: env, from: "railway" } : { key: "", from: null };
}

export function aiKey(): string {
  const k = aiKeyInfo().key;
  if (!k) throw new Error("The AI key is missing. Add it on Settings → AI keys (or as ANTHROPIC_API_KEY in Railway, then redeploy).");
  return k;
}

export function saveAiKey(key: string) {
  db()
    .prepare(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
    .run(KEY, encrypt({ key: key.trim() }));
}
