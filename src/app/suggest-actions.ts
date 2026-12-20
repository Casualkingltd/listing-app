"use server";

import sharp from "sharp";
import fs from "node:fs/promises";
import { imagePath } from "@/lib/images";
import { requireUser } from "@/lib/users";
import { fetchPage } from "@/lib/source";
import { db } from "@/lib/db";
import { listProductCategories } from "@/lib/categories";
import { listCategories } from "@/lib/prompts";
import { suggestProduct, type Suggestion } from "@/lib/suggest";
import { ebayMarketPrices, type MarketPrices } from "@/lib/connectors/ebay";

export type SuggestResult =
  | { ok: true; s: Suggestion; market: MarketPrices | null; marketNote: string }
  | { ok: false; error: string };

const small = async (buf: Buffer) => sharp(buf).rotate().resize(1200, 1200, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer();

/** Add product → "Let the AI pick": category, AI prompt, who it is for, key features, and what similar items sell for. */
export async function suggestAction(f: FormData): Promise<SuggestResult> {
  await requireUser();
  const images: { data: string; type: string }[] = [];
  const roomIds = String(f.get("room_photos") ?? "").split(",").map(Number).filter(Boolean).slice(0, 6);
  const roomFiles = roomIds.length
    ? (db().prepare(`SELECT file FROM room_photos WHERE id IN (${roomIds.map(() => "?").join(",")})`).all(...roomIds) as { file: string }[]).map((r) => r.file)
    : [];
  for (const v of [...f.getAll("img"), ...roomFiles].slice(0, 6)) {
    try {
      const buf = typeof v === "string" ? await fs.readFile(imagePath(v)) : Buffer.from(await v.arrayBuffer());
      images.push({ data: (await small(buf)).toString("base64"), type: "image/jpeg" });
    } catch {
      /* not an image */
    }
  }
  const url = String(f.get("url") ?? "").trim();
  let pageText: string | null = null;
  if (url) {
    try {
      pageText = (await fetchPage(url)).text;
    } catch {
      /* the photos are enough */
    }
  }
  const typed = String(f.get("typed") ?? "").trim();
  if (!images.length && !pageText && !typed) return { ok: false, error: "Add a photo or the supplier link in box 1 first (or type key features or notes)." };
  let s: Suggestion;
  try {
    s = await suggestProduct({
      images,
      pageText,
      typed,
      categories: listProductCategories().map((c) => ({ id: c.id, path: c.path })),
      prompts: listCategories().map((p) => ({ id: p.id, name: p.name })),
    });
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  // What similar new items sell for on eBay UK, through the first connected eBay account.
  let market: MarketPrices | null = null;
  let marketNote = "";
  const ebay = db().prepare(`SELECT id FROM accounts WHERE channel = 'ebay' AND active = 1 ORDER BY id LIMIT 1`).get() as { id: number } | undefined;
  if (!ebay) marketNote = "Connect an eBay account to see what similar items sell for.";
  else {
    try {
      market = await ebayMarketPrices(ebay.id, s.search_words || s.product_name);
      if (!market) marketNote = `eBay found too few similar items for "${s.search_words}".`;
    } catch (e) {
      console.error("eBay price search:", e instanceof Error ? e.message : e);
      marketNote = "eBay's search did not answer, so this is the AI's estimate only.";
    }
  }
  return { ok: true, s, market, marketNote };
}
