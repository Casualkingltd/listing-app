"use server";

import crypto from "node:crypto";

import { parseColourPhotos, withoutPhoto } from "@/lib/colourPhotos";
import { setSetting } from "@/lib/settings";
import { categoryPath, readProductCategory } from "@/lib/categories";
import { copyImage, parseChart, readSizeChart } from "@/lib/sizeCharts";
import { makeAutoMainPhotos } from "@/lib/autoPhotos";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { db } from "@/lib/db";
import { saveImage } from "@/lib/images";
import { downloadImage, fetchPage, parseHtml } from "@/lib/source";
import { generateListings } from "@/lib/ai";
import { ensureTitleVariants } from "@/lib/titleVariants";
import { getProduct, saveGeneration } from "@/lib/products";
import { isChannel } from "@/lib/channels";
import { COOKIE } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { checkPassword, hashPassword, requireAdmin, requireUser } from "@/lib/users";
import { MARKETPLACES } from "@/lib/channels";
import { passwordProblem, resetTotp, secUser, setPassword } from "@/lib/security";
import { describeForAi, listCustomChannels, readPromptChoice, type PromptChoice } from "@/lib/prompts";
import { createVariantRows, createVariants, listVariants, variantLabel, variantSummary } from "@/lib/variants";
import { saveChannelFields } from "@/lib/channelFields";
import { basicsForAi, parseJson, readBasics, readPackage, readPhotoDrafts, readVariation, toGrams, type Basics, type Package } from "@/lib/basics";
import { makePhotoDrafts } from "@/lib/photoDrafts";
import { addToProduct, isKind, productRefs, startJob } from "@/lib/studio";
import { defaultsForAi, ownBrandNames } from "@/lib/listingDefaults";
import { copyFile, photosForProduct } from "@/lib/photoRoom";
import { linkUnmatchedItems, moveStock } from "@/lib/orders";
import { defaultQty, sellingIds, setKeepQty } from "@/lib/stockControl";
import { autoAplus } from "@/lib/aplus/store";
import { cleanSku, renameSku, shopCode, uniqueSku, withCode } from "@/lib/skus";
import { shortSku } from "@/lib/skuParts";

const str = (f: FormData, k: string) => {
  const v = f.get(k);
  return typeof v === "string" && v.trim() ? v.trim() : null;
};
const num = (f: FormData, k: string) => {
  const v = str(f, k);
  if (v === null) return null;
  const n = Number(v.replace(/[£,]/g, ""));
  return Number.isFinite(n) ? n : null;
};
const files = (f: FormData, k: string) =>
  f.getAll(k).filter((x): x is File => typeof x === "object" && "arrayBuffer" in x && x.size > 0);

export type FormState = { error?: string } | undefined;

async function runAi(productId: number, opts: { aplus?: boolean } = {}) {
  const p = getProduct(productId);
  if (!p) return;
  try {
    const choice = p.prompt_choice ? (JSON.parse(p.prompt_choice) as PromptChoice) : null;
    const { categoryText, perChannel } = describeForAi(choice, categoryPath(p.category_id));
    const variants = listVariants(p.id);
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
async function saveSizeChart(id: number, f: FormData): Promise<string | null> {
  const p = getProduct(id);
  if (!p) return null;
  const chart = await readSizeChart(f, p.category_id);
  if (chart === undefined) return null;
  db().prepare(`UPDATE products SET size_chart = ? WHERE id = ?`).run(chart ? JSON.stringify({ image: chart.image ?? null, text: chart.text ?? null }) : null, id);
  return chart?.photo && chart.image ? copyImage(chart.image) : null;
}

/** Puts a picture at the end of the product's photos. */
function addLastPhoto(id: number, name: string | null) {
  const p = getProduct(id);
  if (p && name) db().prepare(`UPDATE products SET images = ? WHERE id = ?`).run(JSON.stringify([...p.images, name]), id);
}

export async function createProduct(_prev: FormState, f: FormData): Promise<FormState> {
  const user = await requireUser();
  // Changing a product made before (Add product opened from its page): saved into the same product.
  const editId = num(f, "edit_id");
  if (editId) return saveIntoProduct(editId, f, user.id);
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
  const images: string[] = [];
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
  setSetting("pd_photo_mode", f.get("photo_mode") === "original" ? "original" : "auto");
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
  const choice = readPromptChoice(f);
  if (choice) db().prepare(`UPDATE products SET prompt_choice = ? WHERE id = ?`).run(JSON.stringify(choice), id);
  const cat = readProductCategory(f);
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
  await runAi(id, { aplus: !studioKinds.length });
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
  if (warnings.length) {
    db().prepare(`UPDATE products SET ai_error = COALESCE(ai_error || ' ', '') || ? WHERE id = ?`).run(warnings.join(" "), id);
  }
  redirect(`/products/${id}?made=1`);
}

/**
 * Saves the Add product form into a product that exists, then rewrites its listings, so every
 * change follows on: SKUs, prices, costs, quantities, variations, channels and the listing text.
 * Variations left out of the table are kept (removing one is done on the product page).
 */
async function saveIntoProduct(id: number, f: FormData, userId: number): Promise<FormState> {
  const d = db();
  const p = d.prepare(`SELECT id, sku, notes, images, ref_images FROM products WHERE id = ? AND parent_id IS NULL`).get(id) as
    | { id: number; sku: string; notes: string | null; images: string; ref_images: string | null }
    | undefined;
  if (!p) return { error: "That product was not found." };
  type VarRow = { id?: number; options: Record<string, string>; supplier_sku: string; sku: string; cost?: string; price: string; qty: string; weight?: string; image?: string };
  let varRows: VarRow[] = [];
  try {
    varRows = JSON.parse(str(f, "var_rows") || "[]") as VarRow[];
  } catch {
    /* no variations */
  }
  const dupe = varRows.map((r) => r.sku.trim()).find((s2, i, a) => s2 && a.indexOf(s2) !== i);
  if (dupe) return { error: `SKU ${dupe} is used twice in the variations.` };
  const code = shopCode(num(f, "supplier_id"));
  const warnings: string[] = [];
  const basics = readBasics(f);
  const pkg = readPackage(f);
  const weightG = (pkg?.weight ? toGrams(pkg.weight, pkg.weight_unit) : null) ?? (basics.item_weight ? toGrams(basics.item_weight.value, basics.item_weight.unit) : null);
  const reviewNotes = str(f, "review_notes");
  const notes = [str(f, "notes"), reviewNotes ? `SELLER'S FINAL CHANGES AND SUGGESTIONS (follow these first):\n${reviewNotes}` : null].filter(Boolean).join("\n\n") || null;

  // New photos are added after the ones the product has.
  const images = JSON.parse(p.images || "[]") as string[];
  for (const file of files(f, "photos")) {
    const n = await saveImage(Buffer.from(await file.arrayBuffer()));
    if (n) images.push(n);
  }
  images.push(...(await photosForProduct(String(f.get("room_photos") ?? "").split(",").map(Number).filter(Boolean))));
  d.prepare(
    `UPDATE products SET supplier_id = ?, supplier_sku = ?, cost_price = ?, sell_price = ?, source_url = ?, notes = ?, images = ?,
       basics = ?, package = ?, weight_g = COALESCE(?, weight_g), status = 'generating', updated_at = datetime('now') WHERE id = ?`,
  ).run(
    num(f, "supplier_id"), str(f, "supplier_sku"), num(f, "b_cost") ?? num(f, "cost_price"), num(f, "b_price") ?? num(f, "sell_price"),
    str(f, "source_url"), notes, JSON.stringify(images), Object.keys(basics).length ? JSON.stringify(basics) : null, pkg ? JSON.stringify(pkg) : null, weightG, id,
  );
  saveChannelFields(id, f);

  // The main SKU, as changed (the variations' SKUs that follow it change with it).
  const typed = str(f, "review_sku") || (varRows.length ? str(f, "var_base") : null) || str(f, "sku");
  if (typed && cleanSku(typed)) {
    const want = uniqueSku(withCode(code, typed), id);
    try {
      renameSku(id, want);
    } catch (e) {
      warnings.push(`SKU: ${e instanceof Error ? e.message : e}`);
    }
  }
  // Variations: the ones that exist are updated, new rows are added.
  const kids = new Set(listVariants(id).map((k) => k.id));
  const money = (v: string | undefined) => {
    const n = Number(String(v ?? "").replace(/[£,]/g, ""));
    return String(v ?? "").trim() && Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
  };
  const updKid = d.prepare(`UPDATE products SET sku = ?, variant = ?, supplier_sku = ?, cost_price = COALESCE(?, cost_price), sell_price = COALESCE(?, sell_price), weight_g = COALESCE(?, weight_g), updated_at = datetime('now') WHERE id = ? AND parent_id = ?`);
  // SKUs you hold yourself have an exact count that sales change, so it is only changed on the Stock page.
  const ownStock = (pid: number) => (d.prepare(`SELECT keep_qty FROM products WHERE id = ?`).get(pid) as { keep_qty: number | null }).keep_qty === 0;
  const fresh: VarRow[] = [];
  for (const r of varRows) {
    if (!r.id || !kids.has(r.id)) {
      fresh.push(r);
      continue;
    }
    const opts = Object.fromEntries(Object.entries(r.options).map(([k, v]) => [k.trim(), String(v).trim()]).filter(([k, v]) => k && v));
    const cur = (d.prepare(`SELECT sku FROM products WHERE id = ?`).get(r.id) as { sku: string }).sku;
    const sku = cleanSku(r.sku) ? uniqueSku(cleanSku(r.sku), r.id) : cur;
    const w = Number(String(r.weight ?? "").replace(/[g,\s]/gi, ""));
    updKid.run(sku, JSON.stringify(opts), r.supplier_sku.trim() || null, money(r.cost), money(r.price), Number.isFinite(w) && w > 0 ? Math.round(w) : null, r.id, id);
    if (sku !== cur) linkUnmatchedItems(r.id, sku);
    const q = Number(r.qty);
    if (r.qty.trim() && Number.isInteger(q) && q >= 0 && !ownStock(r.id)) setKeepQty(r.id, q, moveStock, userId);
  }
  if (fresh.length) {
    try {
      createVariantRows(id, fresh, moveStock, userId);
      const own = ownStock(id);
      for (const k of listVariants(id)) {
        if (kids.has(k.id)) continue;
        if (own) d.prepare(`UPDATE products SET keep_qty = 0 WHERE id = ?`).run(k.id);
        else setKeepQty(k.id, k.stock_qty > 0 ? k.stock_qty : defaultQty(), moveStock, userId);
      }
    } catch (e) {
      warnings.push(`Variations: ${e instanceof Error ? e.message : e}`);
    }
  }
  if (!varRows.length && !listVariants(id).length) {
    const q = num(f, "stock_qty");
    if (q != null && q >= 0 && !ownStock(id)) setKeepQty(id, Math.round(q), moveStock, userId);
  }
  const choice = readPromptChoice(f);
  if (choice) d.prepare(`UPDATE products SET prompt_choice = ? WHERE id = ?`).run(JSON.stringify(choice), id);
  const cat = readProductCategory(f);
  if (cat !== undefined) d.prepare(`UPDATE products SET category_id = ? WHERE id = ?`).run(cat, id);
  addLastPhoto(id, await saveSizeChart(id, f));

  // Channels: ticked ones are added; an unticked one is taken off unless it is already listed there.
  const targets = f.getAll("account_ids").map(Number).filter(Boolean);
  const ins = d.prepare(`INSERT OR IGNORE INTO listing_targets (product_id, account_id) VALUES (?, ?)`);
  for (const a of targets) ins.run(id, a);
  const have = d.prepare(`SELECT account_id, status, external_id FROM listing_targets WHERE product_id = ?`).all(id) as { account_id: number; status: string; external_id: string | null }[];
  for (const t of have) {
    if (targets.includes(t.account_id)) continue;
    if (t.external_id || t.status === "published") warnings.push(`Account ${t.account_id} was unticked but is already listed, so it is kept. End it on the product page.`);
    else d.prepare(`DELETE FROM listing_targets WHERE product_id = ? AND account_id = ?`).run(id, t.account_id);
  }
  try {
    const tp = JSON.parse(String(f.get("target_prices") || "{}")) as Record<string, { price?: number; pct?: string; gbp?: string }>;
    const cur = d.prepare(`SELECT overrides FROM listing_targets WHERE product_id = ? AND account_id = ?`);
    const upd = d.prepare(`UPDATE listing_targets SET overrides = ? WHERE product_id = ? AND account_id = ?`);
    for (const [acc, t] of Object.entries(tp)) {
      const aid = Number(acc);
      if (!aid || !targets.includes(aid) || !(t.price && t.price > 0)) continue;
      const old = (cur.get(id, aid) as { overrides: string | null } | undefined)?.overrides;
      const o = { ...(old ? JSON.parse(old) : {}), price: t.price.toFixed(2), ...(t.pct ? { target_pct: String(t.pct) } : {}), ...(t.gbp ? { target_gbp: String(t.gbp) } : {}) };
      // Prices kept for each variation go with the price they were kept with.
      if (t.pct || t.gbp || (old && Number(JSON.parse(old).price) !== Number(o.price))) delete o.sku_prices;
      upd.run(JSON.stringify(o), id, aid);
    }
  } catch {
    /* no targets */
  }
  // New screenshots and the pasted text, added to the ones kept.
  {
    const refs = p.ref_images ? (JSON.parse(p.ref_images) as string[]) : [];
    for (const file of files(f, "ref_shots").slice(0, 12)) {
      const n = await saveImage(Buffer.from(await file.arrayBuffer()));
      if (n) refs.push(n);
    }
    for (const n of f.getAll("ref_room").map(String).filter(Boolean)) {
      const c = await copyFile(n);
      if (c) refs.push(c);
    }
    d.prepare(`UPDATE products SET ref_images = ?, ref_text = ? WHERE id = ?`).run(refs.length ? JSON.stringify(refs.slice(-12)) : null, str(f, "ref_text"), id);
  }
  // The listings are written again from the changed facts.
  await runAi(id);
  if (warnings.length) d.prepare(`UPDATE products SET ai_error = COALESCE(ai_error || ' ', '') || ? WHERE id = ?`).run(warnings.join(" "), id);
  revalidatePath(`/products/${id}`);
  redirect(`/products/${id}?saved=1`);
}

export async function regenerate(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  const extra = str(f, "notes");
  if (extra !== null) db().prepare(`UPDATE products SET notes = ? WHERE id = ?`).run(extra, id);
  const choice = readPromptChoice(f);
  if (choice) db().prepare(`UPDATE products SET prompt_choice = ? WHERE id = ?`).run(JSON.stringify(choice), id);
  const cat = readProductCategory(f);
  if (cat !== undefined) db().prepare(`UPDATE products SET category_id = ? WHERE id = ?`).run(cat, id);
  addLastPhoto(id, await saveSizeChart(id, f));
  await runAi(id);
  revalidatePath(`/products/${id}`);
}

export async function updateProduct(f: FormData) {
  const user = await requireUser();
  const id = Number(f.get("id"));
  const sku = str(f, "sku");
  if (!sku) return;
  const clash = db().prepare(`SELECT id FROM products WHERE sku = ? AND id != ?`).get(sku, id);
  if (clash) redirect(`/products/${id}?error=${encodeURIComponent(`SKU ${sku} is already used`)}`);
  db()
    .prepare(
      `UPDATE products SET sku = ?, title = ?, supplier_id = ?, supplier_sku = ?, cost_price = ?, sell_price = ?,
       stock_location = ?, weight_g = ?, updated_at = datetime('now') WHERE id = ?`,
    )
    .run(sku, str(f, "title"), num(f, "supplier_id"), str(f, "supplier_sku"), num(f, "cost_price"), num(f, "sell_price"), str(f, "stock_location"), num(f, "weight_g"), id);
  if (f.has("ship_cost")) db().prepare(`UPDATE products SET ship_cost = ? WHERE id = ?`).run(num(f, "ship_cost"), id);
  // Past sales sold before a cost was known take this cost, so profit reports fill in.
  if (num(f, "cost_price") != null)
    db().prepare(`UPDATE order_items SET unit_cost = ? WHERE unit_cost IS NULL AND (product_id = ? OR product_id IN (SELECT id FROM products WHERE parent_id = ? AND cost_price IS NULL))`).run(num(f, "cost_price"), id, id);
  const newQty = num(f, "stock_qty");
  const cur = (db().prepare(`SELECT stock_qty FROM products WHERE id = ?`).get(id) as { stock_qty: number }).stock_qty;
  if (newQty !== null && String(f.get("stock_qty")).trim() !== f.get("stock_was") && Math.round(newQty) !== cur) moveStock(id, Math.round(newQty) - cur, "stock count", null, user.id);
  linkUnmatchedItems(id, sku);
  revalidatePath(`/products/${id}`);
  revalidatePath("/");
}

export async function addPhotos(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  const p = getProduct(id);
  if (!p) return;
  const images = [...p.images];
  for (const file of files(f, "photos")) {
    const name = await saveImage(Buffer.from(await file.arrayBuffer()));
    if (name) images.push(name);
  }
  db().prepare(`UPDATE products SET images = ? WHERE id = ?`).run(JSON.stringify(images), id);
  revalidatePath(`/products/${id}`);
}

export async function removePhoto(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  const name = String(f.get("name"));
  const p = getProduct(id);
  if (!p) return;
  db().prepare(`UPDATE products SET images = ? WHERE id = ?`).run(JSON.stringify(p.images.filter((n) => n !== name)), id);
  // A removed photo also leaves every colour's Variation photos.
  if (p.colour_photos) {
    const map = withoutPhoto(parseColourPhotos(p.colour_photos), name);
    db().prepare(`UPDATE products SET colour_photos = ? WHERE id = ?`).run(Object.keys(map).length ? JSON.stringify(map) : null, id);
  }
  revalidatePath(`/products/${id}`);
}

export async function saveListing(productId: number, channel: string, data: unknown, status: "draft" | "approved") {
  await requireUser();
  if (!isChannel(channel) && !channel.startsWith("c_")) throw new Error("Unknown channel");
  db()
    .prepare(
      `INSERT INTO listings (product_id, channel, data, status) VALUES (?, ?, ?, ?)
       ON CONFLICT(product_id, channel) DO UPDATE SET data = excluded.data, status = excluded.status, updated_at = datetime('now')`,
    )
    .run(productId, channel, JSON.stringify(data), status);
  db().prepare(`UPDATE products SET updated_at = datetime('now') WHERE id = ?`).run(productId);
  // An approved title gets its per-account versions now, so the account pages show them before publishing.
  if (status === "approved") await ensureTitleVariants(productId, channel);
  revalidatePath(`/products/${productId}`);
}

export async function deleteProduct(f: FormData) {
  await requireUser();
  db().prepare(`DELETE FROM products WHERE id = ?`).run(Number(f.get("id")));
  redirect("/products");
}

/** "Socks World" -> "SW" */
function initials(name: string) {
  return name.split(/[^A-Za-z0-9]+/).filter(Boolean).map((w) => w[0]).join("").toUpperCase();
}

export async function saveSupplier(f: FormData) {
  await requireUser();
  const id = num(f, "id");
  const name = str(f, "name");
  if (!name) return;
  // Cut-off time and when-to-send are set on the Purchase orders page; keep them when the form leaves them out.
  const old = id ? (db().prepare(`SELECT cutoff_time, order_mode FROM suppliers WHERE id = ?`).get(id) as { cutoff_time: string | null; order_mode: string } | undefined) : undefined;
  const mode = f.has("order_mode") ? (f.get("order_mode") === "instant" ? "instant" : "cutoff") : old?.order_mode ?? "cutoff";
  const cutoff = f.has("cutoff_time") ? str(f, "cutoff_time") : old?.cutoff_time ?? null;
  const via = ["email", "whatsapp", "both", "webstore"].includes(String(f.get("send_via"))) ? String(f.get("send_via")) : "email";
  const ful = f.get("fulfilment") === "delivery" ? "delivery" : "collection";
  const code = (str(f, "short_code") || initials(name)).toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8) || null;
  const vals = [name, str(f, "contact_name"), str(f, "email"), str(f, "phone"), str(f, "address"), cutoff, str(f, "notes"), num(f, "template_id"), mode,
    code, str(f, "whatsapp"), via, str(f, "webstore_url"), ful,
    ["list", "shopify", "quick", "custom"].includes(String(f.get("basket_mode"))) ? String(f.get("basket_mode")) : "list", str(f, "basket_url")];
  if (id) {
    db()
      .prepare(`UPDATE suppliers SET name=?, contact_name=?, email=?, phone=?, address=?, cutoff_time=?, notes=?, template_id=?, order_mode=?, short_code=?, whatsapp=?, send_via=?, webstore_url=?, fulfilment=?, basket_mode=?, basket_url=? WHERE id=?`)
      .run(...vals, id);
  } else {
    db()
      .prepare(`INSERT INTO suppliers (name, contact_name, email, phone, address, cutoff_time, notes, template_id, order_mode, short_code, whatsapp, send_via, webstore_url, fulfilment, basket_mode, basket_url) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(...vals);
  }
  redirect("/suppliers");
}

export async function deleteSupplier(f: FormData) {
  await requireUser();
  db().prepare(`DELETE FROM suppliers WHERE id = ?`).run(Number(f.get("id")));
  redirect("/suppliers");
}

export async function logout() {
  (await cookies()).delete(COOKIE);
  redirect("/login");
}

export async function setTargets(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  const chosen = new Set(f.getAll("account_ids").map(Number).filter(Boolean));
  const d = db();
  d.transaction(() => {
    const existing = d.prepare(`SELECT account_id, status FROM listing_targets WHERE product_id = ?`).all(id) as { account_id: number; status: string }[];
    for (const e of existing) {
      // Keep accounts it is already live on; only unpicked, unpublished ones are removed.
      if (!chosen.has(e.account_id) && e.status !== "listed") {
        d.prepare(`DELETE FROM listing_targets WHERE product_id = ? AND account_id = ?`).run(id, e.account_id);
      }
    }
    const ins = d.prepare(`INSERT OR IGNORE INTO listing_targets (product_id, account_id) VALUES (?, ?)`);
    // Picking an account here takes the product back if it had been left off that account's waiting list.
    const unskip = d.prepare(`DELETE FROM backlog_skips WHERE product_id = ? AND account_id = ?`);
    for (const a of chosen) {
      ins.run(id, a);
      unskip.run(id, a);
    }
  })();
  await ensureTitleVariants(id);
  revalidatePath(`/products/${id}`);
}

export async function saveAccount(f: FormData) {
  await requireAdmin();
  const id = num(f, "id");
  const channel = str(f, "channel");
  const name = str(f, "name");
  if (!channel || !name || !(MARKETPLACES.some((m) => m.key === channel) || listCustomChannels().some((c) => c.key === channel))) return;
  const owner = num(f, "owner_user_id");
  if (id) {
    db().prepare(`UPDATE accounts SET channel = ?, name = ?, owner_user_id = ?, active = ? WHERE id = ?`).run(channel, name, owner, f.get("active") === "on" ? 1 : 0, id);
  } else {
    // New accounts get every saved listing automatically once they are connected.
    db().prepare(`INSERT INTO accounts (channel, name, owner_user_id, defaults) VALUES (?, ?, ?, ?)`).run(channel, name, owner, JSON.stringify({ auto_backlog: "1" }));
  }
  redirect("/accounts");
}

export async function deleteAccount(f: FormData) {
  await requireAdmin();
  const id = Number(f.get("id"));
  // Its orders stay, and still have to count as Temu's when buyers' details are erased.
  db().prepare(`UPDATE orders SET channel_label = 'Temu' WHERE account_id IN (SELECT id FROM accounts WHERE id = ? AND channel = 'temu')`).run(id);
  db().prepare(`DELETE FROM accounts WHERE id = ?`).run(id);
  redirect("/accounts");
}

export async function addUser(f: FormData) {
  const me = await requireAdmin();
  const name = str(f, "name");
  const username = str(f, "username");
  const password = String(f.get("password") || "");
  if (!name || !username) redirect("/people?error=short");
  const problem = passwordProblem(password, username);
  if (problem) redirect(`/people?msg=${encodeURIComponent(problem)}`);
  if (db().prepare(`SELECT 1 FROM users WHERE username = ?`).get(username)) redirect("/people?error=taken");
  // A password set by someone else must be changed by its owner at first login.
  db().prepare(`INSERT INTO users (name, username, password_hash, is_admin, see_buyers, password_changed_at, must_change_password) VALUES (?, ?, ?, ?, ?, datetime('now'), 1)`)
    .run(name, username, hashPassword(password), f.get("is_admin") === "on" ? 1 : 0, f.get("see_buyers") === "on" ? 1 : 0);
  await audit("person_added", me, `${username}${f.get("is_admin") === "on" ? ", admin" : f.get("see_buyers") === "on" ? ", can see buyers' details" : ""}`);
  redirect("/people?ok=1");
}

export async function changePassword(f: FormData) {
  const me = await requireUser();
  const id = Number(f.get("id"));
  if (id !== me.id && !me.is_admin) redirect("/people");
  const password = String(f.get("password") || "");
  const target = db().prepare(`SELECT username FROM users WHERE id = ?`).get(id) as { username: string } | undefined;
  const problem = passwordProblem(password, target?.username);
  if (problem) redirect(`/people?msg=${encodeURIComponent(problem)}`);
  setPassword(id, hashPassword(password));
  await audit("password_changed", me, id === me.id ? "" : `For ${target?.username ?? id}`);
  // Reset by an admin: the person picks their own at next login.
  if (id !== me.id) db().prepare(`UPDATE users SET must_change_password = 1 WHERE id = ?`).run(id);
  redirect("/people?ok=1");
}

export async function changeOwnPassword(f: FormData) {
  const me = await requireUser();
  const u = secUser(me.id)!;
  const back = (e: string) => redirect(`/change-password?error=${encodeURIComponent(e)}`);
  if (!checkPassword(String(f.get("current") || ""), u.password_hash)) back("The current password is not right.");
  const password = String(f.get("password") || "");
  if (password !== String(f.get("password2") || "")) back("The two new passwords are different.");
  const problem = passwordProblem(password, u.username);
  if (problem) back(problem);
  if (checkPassword(password, u.password_hash)) back("Choose a password you have not used before.");
  setPassword(me.id, hashPassword(password));
  await audit("password_changed", me);
  redirect("/?pw=1");
}

export async function resetTwoStepAction(f: FormData) {
  const me = await requireAdmin();
  const id = Number(f.get("id"));
  if (id === me.id) redirect("/people");
  resetTotp(id);
  await audit("twostep_reset", me, `For ${secUser(id)?.username ?? id}`);
  redirect("/people?ok=1");
}

/** Lets a person see buyers' details, or stops them. Admins always can. */
export async function setSeeBuyersAction(f: FormData) {
  const me = await requireAdmin();
  const id = Number(f.get("id"));
  const on = f.get("on") === "1";
  db().prepare(`UPDATE users SET see_buyers = ? WHERE id = ? AND is_admin = 0`).run(on ? 1 : 0, id);
  await audit("access_changed", me, `${secUser(id)?.username ?? id}: ${on ? "can" : "cannot"} see buyers' details`);
  redirect("/people?ok=1");
}

export async function deleteUser(f: FormData) {
  const me = await requireAdmin();
  const id = Number(f.get("id"));
  if (id === me.id) redirect("/people");
  const gone = secUser(id)?.username ?? String(id);
  db().prepare(`DELETE FROM users WHERE id = ?`).run(id);
  await audit("person_removed", me, gone);
  redirect("/people");
}
