import crypto from "node:crypto";
import { db } from "./db";
import { decrypt, encrypt } from "./secrets";

// The eBay developer keyset (Production). Entered on Settings → Channels and integration → eBay keys
// and stored encrypted. Keys typed in the app win; Railway Variables (EBAY_CLIENT_ID, EBAY_CLIENT_SECRET,
// EBAY_RUNAME, EBAY_DEV_ID) are only a fallback. The verification token prefers EBAY_VERIFICATION_TOKEN,
// since that is the one already registered with eBay when it is set.
export type EbayKeys = { client_id: string; client_secret: string; runame: string; dev_id: string; verify_token: string };

const KEY = "ebay_keys";

function stored(): Partial<EbayKeys> {
  const row = db().prepare(`SELECT value FROM settings WHERE key = ?`).get(KEY) as { value: string } | undefined;
  try {
    return decrypt<Partial<EbayKeys>>(row?.value) ?? {};
  } catch {
    return {};
  }
}

export function ebayKeys(): EbayKeys & { fromEnv: string[] } {
  const s = stored();
  const env: Record<keyof EbayKeys, string | undefined> = {
    client_id: process.env.EBAY_CLIENT_ID,
    client_secret: process.env.EBAY_CLIENT_SECRET,
    runame: process.env.EBAY_RUNAME,
    dev_id: process.env.EBAY_DEV_ID,
    verify_token: process.env.EBAY_VERIFICATION_TOKEN,
  };
  const pick = (k: keyof EbayKeys) => (k === "verify_token" ? env[k]?.trim() || s[k] || "" : s[k] || env[k]?.trim() || "").trim();
  return {
    client_id: pick("client_id"),
    client_secret: pick("client_secret"),
    runame: pick("runame"),
    dev_id: pick("dev_id"),
    verify_token: pick("verify_token"),
    // Fields whose value in use comes from Railway (nothing saved in the app).
    fromEnv: (Object.keys(env) as (keyof EbayKeys)[]).filter((k) => env[k]?.trim() && (k === "verify_token" || !s[k])),
  };
}

/** Saves the keys. A blank Cert ID keeps the one already saved. */
export function saveEbayKeys(next: Partial<EbayKeys>) {
  const s = stored();
  const merged: Partial<EbayKeys> = { ...s };
  for (const [k, v] of Object.entries(next) as [keyof EbayKeys, string | undefined][]) {
    if (v === undefined) continue;
    if (k === "client_secret" && !v.trim()) continue;
    merged[k] = v.trim();
  }
  if (!merged.verify_token) merged.verify_token = newVerifyToken();
  db()
    .prepare(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
    .run(KEY, encrypt(merged));
}

/** The token eBay uses to check the account-deletion endpoint; made once and kept. */
export function ensureVerifyToken(): string {
  const k = ebayKeys();
  if (k.verify_token) return k.verify_token;
  saveEbayKeys({ verify_token: newVerifyToken() });
  return ebayKeys().verify_token;
}

const newVerifyToken = () => "listflow_" + crypto.randomBytes(24).toString("hex");
