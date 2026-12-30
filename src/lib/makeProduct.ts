import crypto from "node:crypto";
import { checkForAmazon } from "@/lib/amazonPhotos";
import { autoAplus } from "@/lib/aplus/store";
import { makeAutoMainPhotos } from "@/lib/autoPhotos";
import { basicsForAi, parseJson, readBasics, readPackage, readPhotoDrafts, readVariation, toGrams, type Basics, type Package } from "@/lib/basics";
import { categoryPath, readProductCategory } from "@/lib/categories";
import { saveChannelFields } from "@/lib/channelFields";
import { db } from "@/lib/db";
import { generateListings } from "@/lib/ai";
import { saveImage } from "@/lib/images";
import { defaultsForAi, ownBrandNames } from "@/lib/listingDefaults";
import { findKeywords, keywordsForAi } from "@/lib/keywords";
import { linkUnmatchedItems, moveStock } from "@/lib/orders";
import { makePhotoDrafts } from "@/lib/photoDrafts";
import { copyFile, photosForProduct } from "@/lib/photoRoom";
import { getProduct, saveGeneration } from "@/lib/products";
import { describeForAi, listCustomChannels, readPromptChoice, type PromptChoice } from "@/lib/prompts";
import { setSetting } from "@/lib/settings";
import { copyImage, parseChart, readSizeChart } from "@/lib/sizeCharts";
import { shortSku } from "@/lib/skuParts";
import { cleanSku, renameSku, shopCode, uniqueSku, withCode } from "@/lib/skus";
import { downloadImage, fetchPage, parseHtml } from "@/lib/source";
import { defaultQty, sellingIds, setKeepQty } from "@/lib/stockControl";
import { addToProduct, isKind, productRefs, startJob } from "@/lib/studio";
import { ensureTitleVariants } from "@/lib/titleVariants";
import { createVariantRows, createVariants, listVariants, variantLabel, variantSummary } from "@/lib/variants";

// Making a product and having its listings written: used by the Add product page (app/actions.ts) and by
// Claude's entrance (lib/claudeImport.ts). Kept out of actions.ts, whose exports can be called from a browser.

export const str = (f: FormData, k: string) => {
  const v = f.get(k);
  return typeof v === "string" && v.trim() ? v.trim() : null;
};
export const num = (f: FormData, k: string) => {
  const v = str(f, k);
  if (v === null) return null;
  const n = Number(v.replace(/[£,]/g, ""));
  return Number.isFinite(n) ? n : null;
};
export const files = (f: FormData, k: string) =>
  f.getAll(k).filter((x): x is File => typeof x === "object" && "arrayBuffer" in x && x.size > 0);

export async function runAi(productId: number, opts: { aplus?: boolean; /** What to search competitors for. */ search?: string | null } = {}) {
  const p = getProduct(productId);
  if (!p) return;
  try {
    const choice = p.prompt_choice ? (JSON.parse(p.prompt_choice) as PromptChoice) : null;
    const { categoryText, perChannel } = describeForAi(choice, categoryPath(p.category_id));
    const variants = listVariants(p.id);
    // A failed search never stops the listing: it is then written from the product alone.
    const keywords = await findKeywords(p.id, opts.search).catch((e) => (console.error("[keywords]", e), null));
    const gen = await generateListings({
      sku: p.sku,
      images: p.images,
      sourceText: p.source_text,
      sourceUrl: p.source_url,
      notes: [p.notes, basicsForAi(parseJson<Basics>(p.basics), parseJson<Package>(p.package))].filter(Boolean).join("\n\n") || null,
      sellPrice: p.sell_price,
      categoryText,
      channelText: perChannel,
      customChannels: listCustomChannels().map((c) => ({ key: c.key, label: c.label, titleLimit: c.title_limit })),
      variantText: variantSummary(variants),
      sizeChart: parseChart(p.size_chart),
      defaultsText: defaultsForAi(p.id),
      ownBrands: ownBrandNames(p.id),
      refImages: parseJson<string[]>(p.ref_images ?? null) ?? [],
      refText: p.ref_text ?? null,
      keywords: keywordsForAi(keywords),
    });
    saveGeneration(productId, gen);
    await ensureTitleVariants(productId);
    // Amazon A+ for the ticked Amazon accounts, when switched on (Settings → AI keys).
    if (opts.aplus !== false) autoAplus(productId);
  } catch (e) {
    db()
      .prepare(`UPDATE products SET status = 'error', ai_error = ?, updated_at = datetime('now') WHERE id = ?`)
      .run(e instanceof Error ? e.message : String(e), productId);
  }
}

/** Stores the size chart chosen on the form. Returns a copy of its picture when it should also be the last listing photo. */
export async function saveSizeChart(id: number, f: FormData): Promise<string | null> {
  const p = getProduct(id);
  if (!p) return null;
  const chart = await readSizeChart(f, p.category_id);
  if (chart === undefined) return null;
  db().prepare(`UPDATE products SET size_chart = ? WHERE id = ?`).run(chart ? JSON.stringify({ image: chart.image ?? null, text: chart.text ?? null }) : null, id);
  return chart?.photo && chart.image ? copyImage(chart.image) : null;
}

/** Puts a picture at the end of the product's photos. */
export function addLastPhoto(id: number, name: string | null) {
  const p = getProduct(id);
  if (p && name) db().prepare(`UPDATE products SET images = ? WHERE id = ?`).run(JSON.stringify([...p.images, name]), id);
}

/**
 * Makes a product from the Add product form (or the same fields sent by Claude) and has its listings written.
 * `preset` is for products that do not come from the form: the category and AI prompt are given, and the choices
 * the form remembers for next time stay as they are. `made` is told the product's id before the long AI writing starts.
 */
export async function makeProduct(f: FormData, user: { id: number }, preset?: { categoryId: number | null; choice: PromptChoice | null; /** Photos saved already, in order. */ photos?: string[]; made?: (id: number) => void }): Promise<{ error: string } | { id: number }> {
  // A typed SKU is used as typed (with the shop code in front). Otherwise the AI picks the words
  // after the shop code (SW-Hoodie-BLK) once it has read the product; the seller approves them later.
  // Variations checked on the page (typed, or read by the AI) come with their own main SKU.
  const varRows = (() => {
    try {
      return JSON.parse(str(f, "var_rows") || "[]") as { options: Record<string, string>; supplier_sku: string; sku: string; price: string; qty: string; weight?: string }[];
    } catch {
      return [];
    }
  })();
  // With variations the table's main SKU wins (it follows the Parent SKU boxes, or what was typed over it).
  const code = shopCode(num(f, "supplier_id"));
  // No SKU shown in the pictures: the one AI read's product words, in short form (AY-Fleece-Cuffed-Joggers → AY-FLC-CUF-JOG).
  const aiWords = str(f, "ai_sku");
  const short = (w: string) => (code ? shortSku(withCode(code, w)) : shortSku(`X-${cleanSku(w)}`).slice(2));
  const aiSku = aiWords && cleanSku(aiWords) ? uniqueSku(short(aiWords)) : null;
  // A SKU typed in the check before creating wins.
  const typedSku = str(f, "review_sku") || (varRows.length ? str(f, "var_base") : null) || str(f, "sku") || aiSku;
  // Every new SKU is different from every SKU made in ListFlow before: a used one gets -2, -3...
  const sku = uniqueSku(typedSku ? withCode(code, typedSku) : withCode(code, str(f, "supplier_sku") || `NEW-${Date.now().toString(36).toUpperCase()}`));
  const url = str(f, "source_url");
  // Changes and suggestions typed in the check before creating: the listing AI follows them first.
  const reviewNotes = str(f, "review_notes");
  const notes = [str(f, "notes"), reviewNotes ? `SELLER'S FINAL CHANGES AND SUGGESTIONS (follow these first):\n${reviewNotes}` : null].filter(Boolean).join("\n\n") || null;
  const photos = files(f, "photos");
  const pages = files(f, "page_file");
  const basics = readBasics(f);
  const pkg = readPackage(f);
  const drafts = readPhotoDrafts(f);
  const variation = varRows.length ? [] : readVariation(f);
  if (f.get("var_type") && !variation.length && !varRows.length) return { error: "Finish the variations first: press Make the table, or Read variations with AI." };
  const dupe = varRows.map((r) => r.sku.trim()).find((s2, i, a) => s2 && a.indexOf(s2) !== i);
  if (dupe) return { error: `SKU ${dupe} is used twice in the variations.` };
  const roomIds = String(f.get("room_photos") ?? "").split(",").map(Number).filter(Boolean);
  // Pictures made by the Image studio on this page (gs_<kind>_....jpg), copied so the studio run keeps its own.
  const madeNames = String(f.get("made_photos") ?? "").split(",").filter((n) => /^gs_[a-z]+_[A-Za-z0-9-]+\.jpg$/.test(n));
  if (!url && !notes && !photos.length && !roomIds.length && !madeNames.length && !pages.length && !basics.features && !files(f, "ref_shots").length && !str(f, "ref_text")) {
    return { error: "Add at least one photo, a link, a saved webpage, key features or some notes." };
  }
  const weightG = (pkg?.weight ? toGrams(pkg.weight, pkg.weight_unit) : null) ?? (basics.item_weight ? toGrams(basics.item_weight.value, basics.item_weight.unit) : null);

  // Uploaded files and Photo room photos, in the order they were arranged on the page.
  const uploaded: string[] = [];
  for (const file of photos) uploaded.push((await saveImage(Buffer.from(await file.arrayBuffer()))) ?? "");
  const fromRoom = await photosForProduct(roomIds);
  const roomMap = Object.fromEntries(roomIds.map((id, k) => [id, fromRoom[k]]));
  const madeMap: Record<string, string> = {};
  for (const n of madeNames) {
    const c = await copyFile(n);
    if (c) madeMap[n] = c;
  }
  const order = String(f.get("photo_order") ?? "").split(",").filter(Boolean);
  const images: string[] = [...(preset?.photos ?? [])];
  // An empty order means every photo was marked Reference only: none are listed.
  if (order.length || f.has("photo_order")) {
    for (const o of order) {
      const v = o[0] === "f" ? uploaded[Number(o.slice(1))] : o[0] === "m" ? madeMap[o.slice(1)] : roomMap[Number(o.slice(1))];
      if (v) images.push(v);
    }
  } else images.push(...uploaded.filter(Boolean), ...fromRoom, ...Object.values(madeMap));


  const textParts: string[] = [];
  let pageImages: string[] = [];
  const warnings: string[] = [];
  if (url) {
    try {
      const page = await fetchPage(url);
      textParts.push(page.text);
      pageImages = page.imageUrls;
      if (page.truncated) warnings.push("The page was very long, so only the first part was used.");
    } catch (e) {
      warnings.push(`Could not read the link: ${e instanceof Error ? e.message : e}`);
    }
  }
  for (const file of pages) {
    const page = parseHtml(await file.text(), url || undefined);
    textParts.push(page.text);
    pageImages.push(...page.imageUrls.filter((u) => u.startsWith("http")));
  }
  if (f.get("use_page_images") === "on") {
    for (const u of pageImages.slice(0, Math.max(0, 8 - images.length))) {
      const buf = await downloadImage(u);
      const name = buf && (await saveImage(buf));
      if (name) images.push(name);
    }
  }

  const res = db()
    .prepare(
      `INSERT INTO products (sku, supplier_id, supplier_sku, cost_price, sell_price, stock_qty, stock_location, source_url, source_text, notes, images, status, created_by, photo_mode, sku_ok)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'generating', ?, ?, 0)`,
    )
    .run(
      sku,
      num(f, "supplier_id"),
      str(f, "supplier_sku"),
      num(f, "b_cost") ?? num(f, "cost_price"),
      num(f, "b_price") ?? num(f, "sell_price"),
      0,
      str(f, "stock_location"),
      url,
      textParts.join("\n\n---\n\n") || null,
      notes,
      JSON.stringify(images),
      user.id,
      f.get("photo_mode") === "original" ? "original" : "auto",
    );
  const id = Number(res.lastInsertRowid);
  preset?.made?.(id);
  if (!preset) setSetting("pd_photo_mode", f.get("photo_mode") === "original" ? "original" : "auto");
  db().prepare(`UPDATE products SET basics = ?, package = ?, photo_drafts = ?, weight_g = COALESCE(?, weight_g) WHERE id = ?`).run(
    Object.keys(basics).length ? JSON.stringify(basics) : null, pkg ? JSON.stringify(pkg) : null, drafts ? JSON.stringify(drafts) : null, weightG, id);
  saveChannelFields(id, f);
  // Studio pictures take their places (main on white first, size chart last) and the eBay hero is eBay-only.
  const made = images.filter((i) => i.startsWith("gs_"));
  if (made.length) addToProduct(id, made);
  if (varRows.length) {
    try {
      createVariantRows(id, varRows, moveStock, user.id);
      const prices = varRows.map((r) => Number(r.price)).filter((x) => x > 0);
      if (prices.length) db().prepare(`UPDATE products SET sell_price = COALESCE(sell_price, ?) WHERE id = ?`).run(Math.min(...prices), id);
    } catch (e) {
      warnings.push(`Variations: ${e instanceof Error ? e.message : e}`);
    }
  }
  if (variation.length) {
    try {
      createVariants(id, variation);
    } catch (e) {
      warnings.push(`Variations: ${e instanceof Error ? e.message : e}`);
    }
  }
  // "I have stock": the quantities typed are exact counts.
  if (f.get("stock_mode") === "own") {
    const typed = num(f, "stock_qty");
    if (sellingIds(id).includes(id) && typed != null && typed > 0) moveStock(id, Math.round(typed), "stock count", null, user.id);
    db().prepare(`UPDATE products SET keep_qty = 0 WHERE id = ? OR parent_id = ?`).run(id, id);
  } else {
    // Picked up from the supplier: each SKU starts at the quantity (Settings → Product defaults, 10 unless changed) and is kept topped up to it.
    const dq = defaultQty();
    const typed = num(f, "stock_qty");
    const ids = sellingIds(id);
    for (const sid of ids) {
      const r = db().prepare(`SELECT stock_qty FROM products WHERE id = ?`).get(sid) as { stock_qty: number };
      const level = sid === id ? (typed != null && typed >= 0 ? Math.round(typed) : dq) : r.stock_qty > 0 ? r.stock_qty : dq;
      if (level > 0) setKeepQty(sid, level, moveStock, user.id);
    }
    if (!ids.includes(id)) db().prepare(`UPDATE products SET keep_qty = ?, keep_min = ? WHERE id = ?`).run(dq || null, dq || null, id);
  }
  const choice = preset ? preset.choice : readPromptChoice(f);
  if (choice) db().prepare(`UPDATE products SET prompt_choice = ? WHERE id = ?`).run(JSON.stringify(choice), id);
  const cat = preset ? preset.categoryId : readProductCategory(f);
  if (cat !== undefined) db().prepare(`UPDATE products SET category_id = ? WHERE id = ?`).run(cat, id);
  const chartPhoto = await saveSizeChart(id, f);
  const targets = f.getAll("account_ids").map(Number).filter(Boolean);
  const ins = db().prepare(`INSERT OR IGNORE INTO listing_targets (product_id, account_id) VALUES (?, ?)`);
  for (const a of targets) ins.run(id, a);
  // Target margins from "Price and profit on each channel": the channel's price and its target, kept per channel.
  try {
    const tp = JSON.parse(String(f.get("target_prices") || "{}")) as Record<string, { price?: number; pct?: string; gbp?: string }>;
    const upd = db().prepare(`INSERT INTO listing_targets (product_id, account_id, overrides) VALUES (?, ?, ?)
      ON CONFLICT(product_id, account_id) DO UPDATE SET overrides = excluded.overrides`);
    const cur = db().prepare(`SELECT overrides FROM listing_targets WHERE product_id = ? AND account_id = ?`);
    for (const [acc, t] of Object.entries(tp)) {
      const aid = Number(acc);
      if (!aid || !targets.includes(aid) || !(t.price && t.price > 0)) continue;
      const old = (cur.get(id, aid) as { overrides: string | null } | undefined)?.overrides;
      const o = { ...(old ? JSON.parse(old) : {}), price: t.price.toFixed(2), ...(t.pct ? { target_pct: String(t.pct) } : {}), ...(t.gbp ? { target_gbp: String(t.gbp) } : {}) };
      // Prices kept for each variation go with the price they were kept with.
      if (t.pct || t.gbp || (old && Number(JSON.parse(old).price) !== Number(o.price))) delete o.sku_prices;
      upd.run(id, aid, JSON.stringify(o));
    }
  } catch {
    /* no targets */
  }
  // Box 2's screenshots and pasted text: kept with the product so every write and rewrite reads them (never listed).
  {
    const refs: string[] = [];
    // A screenshot that is also one of the product photos, or pasted twice, is kept once.
    const hash = (b: Buffer) => crypto.createHash("sha1").update(b).digest("hex");
    const seen = new Set<string>();
    for (const file of photos) seen.add(hash(Buffer.from(await file.arrayBuffer())));
    for (const file of files(f, "ref_shots").slice(0, 12)) {
      const buf = Buffer.from(await file.arrayBuffer());
      const h = hash(buf);
      if (seen.has(h)) continue;
      seen.add(h);
      const name = await saveImage(buf);
      if (name) refs.push(name);
    }
    for (const n of f.getAll("ref_room").map(String).filter(Boolean).slice(0, Math.max(0, 12 - refs.length))) {
      const c = await copyFile(n);
      if (c) refs.push(c);
    }
    const refText = str(f, "ref_text");
    if (refs.length || refText) db().prepare(`UPDATE products SET ref_images = ?, ref_text = ? WHERE id = ?`).run(refs.length ? JSON.stringify(refs) : null, refText, id);
  }
  linkUnmatchedItems(id, sku);
  // Gemini pictures (Image studio) are made after the listing, from its facts; A+ then waits for them.
  const studioKinds = f.get("studio_on") === "1" ? f.getAll("kinds").map(String).filter(isKind) : [];
  await runAi(id, { aplus: !studioKinds.length, search: str(f, "ai_search_words") });
  if (!typedSku) {
    const words = getProduct(id)?.master?.sku_words;
    if (words && cleanSku(words)) {
      try {
        renameSku(id, uniqueSku(short(words), id));
      } catch {
        /* keep the first SKU; the seller can change it when approving */
      }
    }
  }
  if (drafts) {
    const p = getProduct(id);
    if (p) {
      const kids = listVariants(id);
      const r = await makePhotoDrafts(drafts, {
        main: p.images[0],
        images: p.images,
        title: p.master?.product_name || p.title || p.sku,
        features: p.master?.key_features?.length ? p.master.key_features : (basics.features ?? "").split("\n").map((x) => x.trim()).filter(Boolean),
        contents: p.master?.package_contents ?? [],
        basics,
        variants: kids.map((k) => ({ label: variantLabel(k.options), image: k.image ?? null })),
      });
      if (r.files.length) db().prepare(`UPDATE products SET draft_images = ? WHERE id = ?`).run(JSON.stringify(r.files), id);
      warnings.push(...r.notes);
    }
  }
  // "Keep my original photos": no colour grid or banner photo is added as a main photo either.
  if (f.get("photo_mode") !== "original") {
    try {
      warnings.push(...(await makeAutoMainPhotos(id)));
    } catch (e) {
      warnings.push(`Automatic main photos: ${e instanceof Error ? e.message : e}`);
    }
  }
  // The size chart goes last, after the automatic main photos are made, so it never becomes a main photo.
  addLastPhoto(id, chartPhoto);
  if (studioKinds.length) {
    const p = getProduct(id);
    try {
      if (!p || getProduct(id)?.status === "error") throw new Error("the listing was not written, so there are no facts to work from. Use the Photos tab once it is.");
      const refs = productRefs(p);
      if (!refs.length) throw new Error("add a photo first. Use the Photos tab once you have.");
      startJob({ productId: id, refs, extra: str(f, "studio_extra"), kinds: studioKinds, keep: true, thenAplus: true, userId: user.id });
    } catch (e) {
      warnings.push(`Gemini pictures not started: ${e instanceof Error ? e.message : e}`);
      autoAplus(id);
    }
  }
  // Seller and delivery badges are found now, so the Photos tab shows what stays off Amazon before anything is published.
  if (db().prepare(`SELECT 1 FROM listing_targets t JOIN accounts a ON a.id = t.account_id WHERE t.product_id = ? AND a.channel = 'amazon'`).get(id)) {
    const made = getProduct(id);
    const only = parseJson<Record<string, string>>(made?.channel_only ?? null) ?? {};
    void checkForAmazon((made?.images ?? []).filter((n) => !only[n] || only[n] === "amazon"));
  }
  if (warnings.length) {
    db().prepare(`UPDATE products SET ai_error = COALESCE(ai_error || ' ', '') || ? WHERE id = ?`).run(warnings.join(" "), id);
  }
  return { id };
}
