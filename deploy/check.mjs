// Checks a copied database: complete, and readable with this server's key. Run inside the ListFlow container.
import crypto from "node:crypto";
import path from "node:path";
import Database from "better-sqlite3";

const db = new Database(path.join(process.env.DATA_DIR || "/data", "app.db"), { readonly: true });
const bad = (m) => {
  console.error(`PROBLEM: ${m}`);
  process.exit(1);
};
if (db.pragma("integrity_check", { simple: true }) !== "ok") bad("the database copy is damaged. Run the copy again.");
const keys = [process.env.ENCRYPTION_KEY, process.env.SESSION_SECRET].filter(Boolean).map((k) => crypto.createHash("sha256").update(k).digest());
const opens = (iv, tag, data) =>
  keys.some((k) => {
    try {
      const d = crypto.createDecipheriv("aes-256-gcm", k, iv);
      d.setAuthTag(tag);
      d.update(data);
      d.final();
      return true;
    } catch {
      return false;
    }
  });
const buyer = db.prepare(`SELECT buyer_name v FROM orders WHERE buyer_name LIKE 'enc1:%' ORDER BY id DESC LIMIT 1`).get()?.v;
if (buyer) {
  const b = Buffer.from(buyer.slice(5), "base64");
  if (!opens(b.subarray(0, 12), b.subarray(12, 28), b.subarray(28))) bad("buyers' details cannot be read. ENCRYPTION_KEY or SESSION_SECRET is not the same as on the old server.");
}
const login = db.prepare(`SELECT credentials v FROM accounts WHERE credentials LIKE 'v1.%' ORDER BY id DESC LIMIT 1`).get()?.v;
if (login) {
  const [, iv, tag, data] = login.split(".").map((x) => Buffer.from(x, "base64"));
  if (!opens(iv, tag, data)) bad("marketplace logins cannot be read. ENCRYPTION_KEY or SESSION_SECRET is not the same as on the old server.");
}
const n = (t) => db.prepare(`SELECT COUNT(*) n FROM ${t}`).get().n;
console.log(`Copy is good: ${n("orders")} orders, ${n("products")} products, ${n("accounts")} selling accounts, ${n("users")} people.`);
