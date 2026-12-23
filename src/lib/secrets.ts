import crypto from "node:crypto";

// Marketplace sign-ins (tokens) are stored encrypted with a key from the
// hosting settings (ENCRYPTION_KEY, or SESSION_SECRET if not set).
// Both are tried when reading, so adding ENCRYPTION_KEY later does not lock what is already saved.
const hashed = new Map<string, Buffer>();
function keys(): Buffer[] {
  const ks = [process.env.ENCRYPTION_KEY, process.env.SESSION_SECRET].filter((k): k is string => !!k);
  if (!ks.length) throw new Error("Set ENCRYPTION_KEY in your hosting settings.");
  return ks.map((k) => {
    if (!hashed.has(k)) hashed.set(k, crypto.createHash("sha256").update(k).digest());
    return hashed.get(k)!;
  });
}
const key = () => keys()[0];
export const hasKey = () => !!(process.env.ENCRYPTION_KEY || process.env.SESSION_SECRET);

function open(iv: Buffer, tag: Buffer, data: Buffer): Buffer {
  let err: unknown;
  for (const k of keys()) {
    try {
      const d = crypto.createDecipheriv("aes-256-gcm", k, iv, { authTagLength: 16 });
      d.setAuthTag(tag);
      return Buffer.concat([d.update(data), d.final()]);
    } catch (e) {
      err = e;
    }
  }
  throw err;
}

export function encrypt(obj: unknown): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([c.update(JSON.stringify(obj), "utf8"), c.final()]);
  return ["v1", iv.toString("base64"), c.getAuthTag().toString("base64"), data.toString("base64")].join(".");
}

export function decrypt<T>(s: string | null | undefined): T | null {
  if (!s) return null;
  const [v, iv, tag, data] = s.split(".");
  if (v !== "v1") return null;
  return JSON.parse(open(Buffer.from(iv, "base64"), Buffer.from(tag, "base64"), Buffer.from(data, "base64")).toString("utf8")) as T;
}

/** AES-256-GCM for a file's bytes: marker, iv, tag, data. */
const FILE_MARK = Buffer.from("LFENC1");
export function encryptBytes(b: Uint8Array): Buffer {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([c.update(b), c.final()]);
  return Buffer.concat([FILE_MARK, iv, c.getAuthTag(), data]);
}
export const isEncryptedFile = (b: Buffer) => b.subarray(0, FILE_MARK.length).equals(FILE_MARK);
/** The file's bytes. Files saved before encryption come back as they are. */
export function decryptBytes(b: Buffer): Buffer {
  if (!isEncryptedFile(b)) return b;
  const p = FILE_MARK.length;
  return open(b.subarray(p, p + 12), b.subarray(p + 12, p + 28), b.subarray(p + 28));
}

// ---------- Buyers' details on orders ----------

/** The order columns that say who the buyer is. Stored encrypted; the country stays readable. */
export const BUYER_COLS = ["buyer_name", "address1", "address2", "address3", "city", "county", "postcode", "phone", "email"] as const;
const MARK = "enc1:";
/** Written over a buyer's name when their details are erased; not personal, so left readable. */
const ERASED = "Erased";

/** One buyer detail, encrypted for the database. In SQL: enc(?). */
export function encryptText(v: unknown): string | null {
  if (v == null) return null;
  const s = String(v);
  if (!s || s === ERASED || s.startsWith(MARK)) return s;
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([c.update(s, "utf8"), c.final()]);
  return MARK + Buffer.concat([iv, c.getAuthTag(), data]).toString("base64");
}

// Order lists read the same details again and again, so recent ones are kept in memory.
const seen = new Map<string, string>();
let warned = false;

/** Reads one buyer detail. In SQL: dec(column). Empty if the encryption key was changed. */
export function decryptText(v: unknown): string | null {
  if (v == null) return null;
  const s = String(v);
  if (!s.startsWith(MARK)) return s;
  const hit = seen.get(s);
  if (hit !== undefined) return hit;
  try {
    const b = Buffer.from(s.slice(MARK.length), "base64");
    const out = open(b.subarray(0, 12), b.subarray(12, 28), b.subarray(28)).toString("utf8");
    if (seen.size > 200_000) seen.clear();
    seen.set(s, out);
    return out;
  } catch {
    if (!warned) console.error("Buyers' details cannot be read: ENCRYPTION_KEY or SESSION_SECRET has changed. Put the old value back.");
    warned = true;
    return null;
  }
}

/** An order row (or part of one) with the buyer's details readable. */
export function readBuyer<T extends object>(row: T): T {
  const r = row as Record<string, unknown>;
  for (const k of BUYER_COLS) if (k in r) r[k] = decryptText(r[k]);
  return row;
}
