import crypto from "node:crypto";

// Marketplace sign-ins (tokens) are stored encrypted with a key from the
// hosting settings (ENCRYPTION_KEY, or SESSION_SECRET if not set).
function key() {
  const k = process.env.ENCRYPTION_KEY || process.env.SESSION_SECRET;
  if (!k) throw new Error("Set ENCRYPTION_KEY in your hosting settings.");
  return crypto.createHash("sha256").update(k).digest();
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
  const d = crypto.createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64"));
  d.setAuthTag(Buffer.from(tag, "base64"));
  return JSON.parse(Buffer.concat([d.update(Buffer.from(data, "base64")), d.final()]).toString("utf8")) as T;
}
