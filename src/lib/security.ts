import crypto from "node:crypto";
import { db } from "./db";
import { decrypt, encrypt } from "./secrets";

// Login security, set to meet Amazon's developer data-protection rules:
// passwords of 12+ characters with a special character, two-step login
// (authenticator app) for everyone, and a new password every 365 days.

export const PASSWORD_MAX_AGE_DAYS = 365;
export const PASSWORD_RULE = "At least 12 characters, with a capital letter, a small letter, a number and a special character such as ! ? # or @.";

export function passwordProblem(pw: string, username?: string | null): string | null {
  if (pw.length < 12) return "The password must be at least 12 characters.";
  if (!/[a-z]/.test(pw) || !/[A-Z]/.test(pw)) return "The password needs both capital and small letters.";
  if (!/\d/.test(pw)) return "The password needs at least one number.";
  if (!/[^A-Za-z0-9]/.test(pw)) return "The password needs at least one special character, such as ! ? # or @.";
  if (username && pw.toLowerCase().includes(username.toLowerCase())) return "The password must not contain the username.";
  return null;
}

export type SecUser = {
  id: number;
  username: string;
  password_hash: string;
  totp_secret: string | null;
  totp_enabled: number;
  password_changed_at: string | null;
  must_change_password: number;
  failed_logins: number;
  locked_until: string | null;
  last_totp_step: number | null;
  is_admin: number;
};

export function secUser(id: number): SecUser | null {
  return (db().prepare(`SELECT * FROM users WHERE id = ?`).get(id) as SecUser | undefined) ?? null;
}

export function passwordExpired(u: Pick<SecUser, "password_changed_at" | "must_change_password">) {
  if (u.must_change_password) return true;
  if (!u.password_changed_at) return true;
  const age = Date.now() - new Date(u.password_changed_at.replace(" ", "T") + "Z").getTime();
  return age > PASSWORD_MAX_AGE_DAYS * 24 * 3600_000;
}

export function daysUntilExpiry(u: Pick<SecUser, "password_changed_at">) {
  if (!u.password_changed_at) return 0;
  const age = (Date.now() - new Date(u.password_changed_at.replace(" ", "T") + "Z").getTime()) / (24 * 3600_000);
  return Math.max(0, Math.floor(PASSWORD_MAX_AGE_DAYS - age));
}

// ---------- Lockout after repeated wrong passwords ----------

const MAX_FAILS = 8;
export function isLocked(u: SecUser) {
  return !!u.locked_until && new Date(u.locked_until.replace(" ", "T") + "Z").getTime() > Date.now();
}
export function recordFail(id: number) {
  db().prepare(`UPDATE users SET failed_logins = failed_logins + 1 WHERE id = ?`).run(id);
  db().prepare(`UPDATE users SET locked_until = datetime('now', '+15 minutes'), failed_logins = 0 WHERE id = ? AND failed_logins >= ?`).run(id, MAX_FAILS);
}
export function clearFails(id: number) {
  db().prepare(`UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = ?`).run(id);
}

// ---------- TOTP (RFC 6238), as used by Google Authenticator, Microsoft Authenticator, Authy ----------

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function base32(buf: Buffer) {
  let bits = 0, value = 0, out = "";
  for (const b of buf) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
function unbase32(s: string) {
  const clean = s.replace(/=+$/, "").replace(/\s/g, "").toUpperCase();
  let bits = 0, value = 0;
  const out: number[] = [];
  for (const c of clean) {
    const i = B32.indexOf(c);
    if (i < 0) continue;
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

function hotp(secret: Buffer, counter: number) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac("sha1", secret).update(msg).digest();
  const o = h[h.length - 1] & 15;
  const code = ((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).toString();
  return code.padStart(6, "0");
}

export function newTotpSecret() {
  return base32(crypto.randomBytes(20));
}

/** Checks a 6-digit code, allowing 30 seconds of clock drift. Returns the time step used, or null. */
export function checkTotp(secretB32: string, code: string, notStep?: number | null): number | null {
  const c = code.replace(/\s/g, "");
  if (!/^\d{6}$/.test(c)) return null;
  const key = unbase32(secretB32);
  const step = Math.floor(Date.now() / 30_000);
  for (const d of [0, -1, 1]) {
    const s = step + d;
    if (notStep != null && s <= notStep) continue; // a code can only be used once
    const a = Buffer.from(hotp(key, s));
    if (crypto.timingSafeEqual(a, Buffer.from(c))) return s;
  }
  return null;
}

export function otpauthUrl(secret: string, username: string, issuer = "ListFlow") {
  return `otpauth://totp/${encodeURIComponent(`${issuer}:${username}`)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}

export function userTotpSecret(u: SecUser): string | null {
  return u.totp_secret ? decrypt<{ s: string }>(u.totp_secret)?.s ?? null : null;
}
export function storeTotpSecret(id: number, secret: string, enabled: boolean) {
  db().prepare(`UPDATE users SET totp_secret = ?, totp_enabled = ? WHERE id = ?`).run(encrypt({ s: secret }), enabled ? 1 : 0, id);
}
export function resetTotp(id: number) {
  db().prepare(`UPDATE users SET totp_secret = NULL, totp_enabled = 0, last_totp_step = NULL WHERE id = ?`).run(id);
}
export function markTotpUsed(id: number, step: number) {
  db().prepare(`UPDATE users SET last_totp_step = ? WHERE id = ?`).run(step, id);
}

export function setPassword(id: number, hash: string) {
  db().prepare(`UPDATE users SET password_hash = ?, password_changed_at = datetime('now'), must_change_password = 0 WHERE id = ?`).run(hash, id);
}
