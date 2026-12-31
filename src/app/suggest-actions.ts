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
import { researchPrices, type ChannelPrice } from "@/lib/priceResearch";
import { marketplaceLabel } from "@/lib/channels";
import { activeAccounts, feesFor } from "@/lib/profit";

export type SuggestResult =
  | { ok: true; s: Suggestion; market: MarketPrices | null; marketNote: string }
  | { ok: false; error: string };

const small = async (buf: Buffer) => sharp(buf).rotate().resize(1200, 1200, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer();

/** Category, AI prompt, who it is for, key features and eBay prices (used by the price research): category, AI prompt, who it is for, key features, and what similar items sell for. */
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
      market = await ebayMarketPrices(ebay.id, s.search_words || s.product_name, [], s.product_name);
      if (!market) marketNote = `eBay found too few similar items for "${s.search_words}".`;
    } catch (e) {
      console.error("eBay price search:", e instanceof Error ? e.message : e);
      marketNote = "eBay's search did not answer, so this is the AI's estimate only.";
    }
  }
  return { ok: true, s, market, marketNote };
}

export type PriceResult = { ok: true; prices: Record<string, ChannelPrice>; product: string } | { ok: false; error: string };

/**
 * Add product → Price and profit: a suggested selling price for each marketplace the seller lists on,
 * after looking up what similar items sell for there. The product is read from the photos and link
 * when "Read everything with AI" has not named it yet.
 */
export async function priceResearchAction(f: FormData): Promise<PriceResult> {
  await requireUser();
  let product = String(f.get("product") ?? "").trim();
  let search = String(f.get("search_words") ?? "").trim();
  let target = String(f.get("target") ?? "").trim();
  if (!product) {
    const r = await suggestAction(f);
    if (!r.ok) return r;
    product = r.s.product_name;
    search = r.s.search_words;
    target ||= r.s.target;
  }
  const cost = Number(f.get("cost"));
  // One suggestion per account: two stores on the same marketplace each get their own price.
  const channels = activeAccounts().filter((a) => a.active).map((a) => {
    const fees = feesFor(a);
    return { key: `a${a.id}`, label: `${marketplaceLabel(a.channel)}: ${a.name}`, marketplace: marketplaceLabel(a.channel), feePct: Math.round(((Number(fees.fee_pct) || 0) + (Number(fees.payment_pct) || 0) + (Number(fees.ads_pct) || 0)) * 10) / 10 };
  });
  if (!channels.length) return { ok: false, error: "Connect a selling account first." };
  let ebay: MarketPrices | null = null;
  const ebayAcc = db().prepare(`SELECT id FROM accounts WHERE channel = 'ebay' AND active = 1 ORDER BY id LIMIT 1`).get() as { id: number } | undefined;
  if (ebayAcc) ebay = await ebayMarketPrices(ebayAcc.id, search || product, [], product).catch(() => null);
  try {
    const prices = await researchPrices({ product, target, cost: Number.isFinite(cost) && cost > 0 ? cost : null, channels, ebay });
    if (!Object.keys(prices).length) return { ok: false, error: "The AI found no prices this time. Try again." };
    return { ok: true, prices, product };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
