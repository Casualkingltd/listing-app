"use server";

import sharp from "sharp";
import fs from "node:fs/promises";
import crypto from "node:crypto";
import { imagePath } from "@/lib/images";
import { requireUser } from "@/lib/users";
import { fetchPage, parseHtml } from "@/lib/source";
import { db } from "@/lib/db";
import { listProductCategories } from "@/lib/categories";
import { listCategories } from "@/lib/prompts";
import { listSuppliers } from "@/lib/products";
import { shopCode } from "@/lib/skus";
import { readEverything } from "@/lib/readAll";
import type { Suggestion } from "@/lib/suggest";
import type { FormRead } from "@/lib/formReader";
import type { VariationRead } from "@/lib/variationReader";
import { cropColourImages, spreadProductSku } from "@/lib/colourCrops";
import { ebayMarketPrices, type MarketPrices } from "@/lib/connectors/ebay";

export type ReadAllResult =
  | {
      ok: true;
      s: Suggestion;
      market: MarketPrices | null;
      marketNote: string;
      form: FormRead;
      supplierId: number | null;
      variations: { read: VariationRead; code: string | null; colourImages: Record<string, string> };
      warning?: string;
    }
  | { ok: false; error: string };

const resize = async (buf: Buffer, px: number) => sharp(buf).rotate().resize(px, px, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer();

/**
 * Loads pictures (uploaded files, or file names already saved in ListFlow), skipping anything that is not one.
 * The same picture twice (pasted and uploaded, or also a product photo) is read once: `seen` holds what was loaded.
 */
async function load(items: (File | string)[], max: number, px: number, seen: Set<string>) {
  const out: Buffer[] = [];
  for (const v of items) {
    if (out.length >= max) break;
    if (typeof v !== "string" && !v.size) continue;
    try {
      const raw = typeof v === "string" ? await fs.readFile(imagePath(v)) : Buffer.from(await v.arrayBuffer());
      const h = crypto.createHash("sha1").update(raw).digest("hex");
      if (seen.has(h)) continue;
      seen.add(h);
      out.push(await resize(raw, px));
    } catch {
      /* not an image */
    }
  }
  return out;
}

/**
 * Add product → box 2's "Read everything with AI": one AI read of the product photos, the screenshots, the link
 * and what was typed or pasted. Gives the category, AI prompt and who it is for, every form box it can see, the variations
 * (with a picture for each colour), and what similar items sell for on eBay UK.
 */
export async function readAllAction(f: FormData): Promise<ReadAllResult> {
  await requireUser();
  // Product photos from box 1 (uploads and Photo room picks).
  const roomIds = String(f.get("room_photos") ?? "").split(",").map(Number).filter(Boolean).slice(0, 4);
  const roomFiles = roomIds.length
    ? (db().prepare(`SELECT file FROM room_photos WHERE id IN (${roomIds.map(() => "?").join(",")})`).all(...roomIds) as { file: string }[]).map((r) => r.file)
    : [];
  const seen = new Set<string>();
  const photos = await load([...f.getAll("img").filter((x): x is File => typeof x !== "string"), ...roomFiles], 4, 1200, seen);
  // Screenshots: uploaded here, or picked from Photo room (file names).
  const shots = await load([...f.getAll("shot").filter((x): x is File => typeof x !== "string"), ...f.getAll("shot_room").map(String)], 8, 1568, seen);

  const url = String(f.get("url") ?? "").trim();
  let pageText: string | null = null;
  let warning: string | undefined;
  const page = f.get("page_file");
  if (page && typeof page !== "string" && page.size) pageText = parseHtml(await page.text(), url || undefined).text;
  else if (url) {
    try {
      pageText = (await fetchPage(url)).text;
    } catch (e) {
      warning = `Could not read the link (${e instanceof Error ? e.message : e}), so the pictures were read without it.`;
    }
  }
  const typed = String(f.get("typed") ?? "").trim();
  const pasted = String(f.get("pasted") ?? "").trim();
  if (!photos.length && !shots.length && !pageText && !typed && !pasted) return { ok: false, error: warning ?? "Add product photos or the supplier link in box 1, or paste or upload screenshots or text here, first." };

  const toImg = (b: Buffer) => ({ data: b.toString("base64"), type: "image/jpeg" });
  let r;
  try {
    r = await readEverything({
      photos: photos.map(toImg),
      shots: shots.map(toImg),
      pageText,
      url,
      typed,
      pasted,
      categories: listProductCategories().map((c) => ({ id: c.id, path: c.path })),
      prompts: listCategories().map((p) => ({ id: p.id, name: p.name })),
    });
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }

  // The supplier named on the page, if it is one of yours.
  const name = r.form.supplier_name?.toLowerCase().replace(/[^a-z0-9]/g, "") ?? "";
  const sup = name ? listSuppliers().find((s) => { const k = s.name.toLowerCase().replace(/[^a-z0-9]/g, ""); return k && (k.includes(name) || name.includes(k)); }) : undefined;
  const supplierId = Number(f.get("supplier_id")) || sup?.id || null;

  // Colour pictures: images were sent screenshots first, then product photos.
  const colourImages = await cropColourImages(r.variations, [...shots, ...photos]);
  spreadProductSku(r.variations);

  // What similar new items sell for on eBay UK, through the first connected eBay account.
  let market: MarketPrices | null = null;
  let marketNote = "";
  const ebay = db().prepare(`SELECT id FROM accounts WHERE channel = 'ebay' AND active = 1 ORDER BY id LIMIT 1`).get() as { id: number } | undefined;
  if (!ebay) marketNote = "Connect an eBay account to see what similar items sell for.";
  else {
    try {
      market = await ebayMarketPrices(ebay.id, r.s.search_words || r.s.product_name);
      if (!market) marketNote = `eBay found too few similar items for "${r.s.search_words}".`;
    } catch (e) {
      console.error("eBay price search:", e instanceof Error ? e.message : e);
      marketNote = "eBay's search did not answer, so this is the AI's estimate only.";
    }
  }
  return { ok: true, s: r.s, market, marketNote, form: r.form, supplierId: sup?.id ?? null, variations: { read: r.variations, code: shopCode(supplierId), colourImages }, warning };
}
