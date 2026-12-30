import Anthropic from "@anthropic-ai/sdk";
import sharp from "sharp";
import { db } from "./db";
import { aiKeyInfo } from "./aiKey";
import { extractJson } from "./ai";
import { imagePath } from "./images";

// Amazon refuses pictures with seller, delivery or offer badges ("UK Seller", "Free Shipping"): it flags the whole
// listing. The AI looks at each photo once, before it first goes to Amazon, and one with such a badge is left off
// Amazon and A+ only; eBay and the other channels keep it. The seller's own choice on the Photos tab always wins.

const MODEL = () => process.env.AI_CHECK_MODEL || process.env.AI_MODEL || "claude-opus-5-5";

type Row = { name: string; off: number; why: string };

/** The photos of these that are left off Amazon, with the reason. */
export function offAmazon(names: string[]): Record<string, string> {
  if (!names.length) return {};
  const rows = db().prepare(`SELECT name, off, why FROM amazon_photos WHERE off = 1 AND name IN (SELECT value FROM json_each(?))`).all(JSON.stringify(names)) as Row[];
  return Object.fromEntries(rows.map((r) => [r.name, r.why]));
}

/** The photos Amazon may have. When every one has a badge they all stay, as a listing cannot go without a photo. */
export function forAmazon(names: string[]): string[] {
  const off = offAmazon(names);
  const left = names.filter((n) => !(n in off));
  return left.length ? left : names;
}

/** The seller's own choice for one photo. It is never changed by a check. */
export function setOnAmazon(name: string, on: boolean) {
  db()
    .prepare(`INSERT INTO amazon_photos (name, off, why, by_hand) VALUES (?, ?, ?, 1) ON CONFLICT(name) DO UPDATE SET off = excluded.off, why = excluded.why, by_hand = 1`)
    .run(name, on ? 0 : 1, on ? "" : "Left off by you");
}

const QUESTION = `This picture is about to go on an Amazon UK listing. Amazon does not allow words, badges, ribbons, seals or flags about the SELLER, the DELIVERY or an OFFER on it.

Answer "badge": true only if the picture has something like that added to it, for example: "Free Shipping", "Fast Delivery", "Fast Dispatch", "UK Seller", "UK Stock", a national flag used as a seller or delivery badge, "Sale", "20% off", a price, "Best Seller", "Amazon's Choice", star ratings, "Money back guarantee", "Buy now", a website, phone number or social media name.

Answer false for everything else, for example: product features, materials, sizes, size charts, washing care, safety standards, what is in the pack, icons for those, and anything printed or sewn on the product itself (a brand label, a flag on a T-shirt).

Answer with JSON only: {"badge": true|false, "words": "the exact words of the badges, or empty"}`;

async function look(client: Anthropic, name: string) {
  const image = await sharp(imagePath(name)).resize(1200, 1200, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer();
  const res = await client.messages.create({
    model: MODEL(),
    max_tokens: 800,
    messages: [{ role: "user", content: [{ type: "image", source: { type: "base64", media_type: "image/jpeg", data: image.toString("base64") } }, { type: "text", text: QUESTION }] }],
  });
  const j = extractJson(res.content.map((b) => (b.type === "text" ? b.text : "")).join("")) as { badge?: unknown; words?: unknown } | null;
  if (typeof j?.badge !== "boolean") return;
  const words = String(j.words ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
  db()
    .prepare(`INSERT INTO amazon_photos (name, off, why) VALUES (?, ?, ?) ON CONFLICT(name) DO NOTHING`)
    .run(name, j.badge ? 1 : 0, j.badge ? `Badge: ${words || "seller or delivery wording"}` : "");
}

/** Looks at the photos not looked at yet. Never throws: a photo that could not be checked still goes, and is tried again next time. */
export async function checkForAmazon(names: string[]): Promise<void> {
  try {
    const key = aiKeyInfo().key;
    if (!key) return;
    const known = new Set((db().prepare(`SELECT name FROM amazon_photos WHERE name IN (SELECT value FROM json_each(?))`).all(JSON.stringify(names)) as Row[]).map((r) => r.name));
    const todo = [...new Set(names)].filter((n) => !known.has(n));
    if (!todo.length) return;
    const client = new Anthropic({ apiKey: key, timeout: 60_000, maxRetries: 1 });
    for (let i = 0; i < todo.length; i += 4) {
      await Promise.all(todo.slice(i, i + 4).map((n) => look(client, n).catch((e) => console.error("[amazon photos]", n, e instanceof Error ? e.message : e))));
    }
  } catch (e) {
    console.error("[amazon photos]", e);
  }
}
