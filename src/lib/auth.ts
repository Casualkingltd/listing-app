// Logins: each person has a username and password. The session cookie holds
// the user id and expiry, signed with SESSION_SECRET. Uses Web Crypto so it
// also runs in middleware.
export const COOKIE = "la_sess2"; // renamed when two-step login was added, so every old session ends
export const COOKIE_MAX_AGE = 14 * 24 * 3600;

function secret() {
  const s = process.env.SESSION_SECRET;
  if (!s || !s.trim()) throw new Error("Set SESSION_SECRET in your hosting settings.");
  return s;
}

async function hmac(data: string) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret()),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function makeToken(userId: number) {
  const body = `${userId}.${Math.floor(Date.now() / 1000) + COOKIE_MAX_AGE}`;
  return `${body}.${await hmac(body)}`;
}

/** Returns the user id, or null if the token is missing, expired or forged. */
export async function verifyToken(token?: string | null): Promise<number | null> {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [uid, exp, sig] = parts;
  if (Number(exp) < Date.now() / 1000) return null;
  const expected = await hmac(`${uid}.${exp}`);
  if (expected.length !== sig.length) return null;
  let diff = 0;
  for (let i = 0; i < sig.length; i++) diff |= expected.charCodeAt(i) ^ sig.charCodeAt(i);
  return diff === 0 ? Number(uid) : null;
}

// Half-way through signing in: the password was right, the authenticator code is still needed.
export const PENDING_COOKIE = "la_pending";
export const PENDING_MAX_AGE = 10 * 60;

export async function makePendingToken(userId: number) {
  const body = `pending.${userId}.${Math.floor(Date.now() / 1000) + PENDING_MAX_AGE}`;
  return `${body}.${await hmac(body)}`;
}

export async function verifyPendingToken(token?: string | null): Promise<number | null> {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 4 || parts[0] !== "pending") return null;
  const [, uid, exp, sig] = parts;
  if (Number(exp) < Date.now() / 1000) return null;
  const expected = await hmac(`pending.${uid}.${exp}`);
  if (expected.length !== sig.length) return null;
  let diff = 0;
  for (let i = 0; i < sig.length; i++) diff |= expected.charCodeAt(i) ^ sig.charCodeAt(i);
  return diff === 0 ? Number(uid) : null;
}
