"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { setOnAmazon } from "@/lib/amazonPhotos";
import { requireUser } from "@/lib/users";
import { createVariants, listVariants, skuPhotosToColourMains, syncSkuPhotosToColours, variantLabel } from "@/lib/variants";
import { parseJson, readPhotoDrafts, type Basics } from "@/lib/basics";
import { makePhotoDrafts } from "@/lib/photoDrafts";
import { getProduct } from "@/lib/products";
import { saveImage } from "@/lib/images";
import { COLOUR_PHOTO_MAX, type ColourPhotos } from "@/lib/colourPhotos";
import { approveSkus, renameSku, saveSkuTable, shopCode, uniqueSku, withCode, type SkuRow } from "@/lib/skus";
import { moveStock } from "@/lib/orders";
import { addCustomChannel, deleteCustomChannel, deletePrompt, ensureGeneral, installStarterPrompts, listingChannels, PROMPT_DEFAULTS, saveCategoryTexts, savePrompt, type PromptDefaults } from "@/lib/prompts";
import { readCategoryChart, setCategoryChart } from "@/lib/sizeCharts";
import { addStarterCategories, deleteProductCategory, findChannelCategories, getProductCategory, MAPPABLE, saveChannelMap, saveProductCategory, shopAccounts, startShopSync } from "@/lib/categories";

const enc = encodeURIComponent;
const s = (f: FormData, k: string) => {
  const v = f.get(k);
  return typeof v === "string" && v.trim() ? v.trim() : null;
};
const n = (f: FormData, k: string) => {
  const v = s(f, k);
  if (v == null) return null;
  const x = Number(v.replace(/[£,]/g, ""));
  return Number.isFinite(x) ? x : null;
};

// ---------- Photos ----------

export async function setChannelMainAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  const map: Record<string, string> = {};
  for (const [k, v] of f.entries()) {
    const m = k.match(/^main_(.+)$/);
    if (m && typeof v === "string" && v) map[m[1]] = v;
  }
  db().prepare(`UPDATE products SET channel_main = ? WHERE id = ?`).run(JSON.stringify(map), id);
  revalidatePath(`/products/${id}`);
}

const PHOTO_NAME = /^[\w.-]+\.(jpe?g|png|webp)$/i;

/** Leaves one photo off Amazon, or puts it back. The other channels keep it. */
export async function setPhotoOnAmazonAction(id: number, name: string, on: boolean) {
  await requireUser();
  if (!getProduct(id)?.images.includes(name)) return;
  setOnAmazon(name, on);
  revalidatePath(`/products/${id}`);
}

/** Saves the photo order dragged on one channel, or on several at once (Use this order on every channel). */
export async function setChannelOrderAction(id: number, keys: string[], order: string[]) {
  await requireUser();
  const row = db().prepare(`SELECT channel_order FROM products WHERE id = ?`).get(id) as { channel_order: string | null } | undefined;
  if (!row) return;
  let map: Record<string, string[]> = {};
  try {
    map = row.channel_order ? JSON.parse(row.channel_order) : {};
  } catch {}
  const clean = [...new Set((Array.isArray(order) ? order : []).filter((x) => typeof x === "string" && PHOTO_NAME.test(x)))];
  for (const k of Array.isArray(keys) ? keys : []) if (typeof k === "string" && /^[\w-]+$/.test(k)) map[k] = clean;
  db().prepare(`UPDATE products SET channel_order = ? WHERE id = ?`).run(JSON.stringify(map), id);
  revalidatePath(`/products/${id}`);
}

/** Saves each colour's photos, in order (Photos tab → Variation photos). A colour left out goes back to its default photos. */
export async function setColourPhotosAction(id: number, map: ColourPhotos) {
  await requireUser();
  const clean: ColourPhotos = {};
  for (const [k, v] of Object.entries(map ?? {})) {
    if (!k.trim()) continue;
    if (typeof v === "string" && PHOTO_NAME.test(v)) clean[k] = v;
    else if (Array.isArray(v)) clean[k] = [...new Set(v.filter((x) => typeof x === "string" && PHOTO_NAME.test(x)))].slice(0, COLOUR_PHOTO_MAX);
  }
  db().prepare(`UPDATE products SET colour_photos = ? WHERE id = ?`).run(Object.keys(clean).length ? JSON.stringify(clean) : null, id);
  // Each SKU shows its colour's main photo (also on purchase orders and the channels).
  syncSkuPhotosToColours(id);
  revalidatePath(`/products/${id}`);
}

/** Uploads photos for one colour only: they are added to that colour's photos and not to the other colours. Returns the saved file names. */
export async function uploadColourPhotosAction(f: FormData): Promise<{ ok: true; names: string[] } | { ok: false; error: string }> {
  await requireUser();
  const names: string[] = [];
  for (const file of f.getAll("photos")) {
    if (typeof file === "string" || !file.size) continue;
    const name = await saveImage(Buffer.from(await file.arrayBuffer()));
    if (name) names.push(name);
  }
  if (!names.length) return { ok: false, error: "Those files could not be read as photos." };
  return { ok: true, names };
}

// ---------- Variations ----------

export async function createVariantsAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  const options: { name: string; values: string[] }[] = [];
  for (let i = 1; i <= 3; i++) {
    const name = s(f, `opt_name_${i}`);
    const values = (s(f, `opt_values_${i}`) ?? "").split(/[,\n]/);
    if (name) options.push({ name, values });
  }
  let msg = "";
  let bad = "";
  try {
    const made = createVariants(id, options);
    msg = made ? `Added ${made} variation(s). Set each one's price, stock, supplier code and cost in the table, then Save.` : "Those variations already exist.";
  } catch (e) {
    msg = e instanceof Error ? e.message : String(e);
    bad = "&bad=1";
  }
  redirect(`/products/${id}?skumsg=${enc(msg)}${bad}#skus`);
}

// ---------- Prompts and channels ----------

export async function savePromptAction(f: FormData) {
  await requireUser();
  const kind = f.get("kind") === "category" ? "category" : "channel";
  const channel = s(f, "channel");
  const name = s(f, "name");
  const tab = kind === "category" ? "category" : channel;
  if (!name) redirect(`/prompts?tab=${tab}&error=${enc("Give the prompt a name.")}`);
  const defaults: PromptDefaults = {};
  for (const d of PROMPT_DEFAULTS) {
    const v = s(f, `d_${d.key}`);
    if (v) defaults[d.key] = v;
  }
  const required = (s(f, "required") ?? "").split(/[,\n]/).map((x) => x.trim()).filter(Boolean);
  const id = savePrompt({ id: Number(f.get("id")) || null, kind, channel, name, body: s(f, "body") ?? "", defaults, required });
  redirect(`/prompts?tab=${tab}&saved=${id}`);
}

export async function deletePromptAction(f: FormData) {
  await requireUser();
  deletePrompt(Number(f.get("id")));
  redirect(`/prompts?tab=${s(f, "tab") ?? ""}`);
}

export async function addChannelAction(f: FormData) {
  await requireUser();
  const label = s(f, "label");
  if (!label) redirect(`/prompts?error=${enc("Give the channel a name.")}`);
  const key = addCustomChannel(label, n(f, "title_limit"));
  redirect(`/prompts?saved=channel#ch-${key}`);
}

export async function deleteChannelAction(f: FormData) {
  await requireUser();
  deleteCustomChannel(String(f.get("key")));
  redirect(`/prompts`);
}

// ---------- SKU approval ----------

export async function approveSkusAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  const variants: Record<number, string> = {};
  for (const [k, v] of f.entries()) {
    const m = k.match(/^vsku_(\d+)$/);
    if (m && typeof v === "string") variants[Number(m[1])] = v;
  }
  let msg = "SKUs approved. Now check each channel's listing below, change anything you need, and approve it.";
  let bad = "";
  try {
    approveSkus(id, s(f, "sku") ?? "", variants);
  } catch (e) {
    msg = e instanceof Error ? e.message : String(e);
    bad = "&bad=1";
  }
  redirect(`/products/${id}?skumsg=${enc(msg)}${bad}#${bad ? "skus" : "preview"}`);
}

export async function suggestSkuAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  const p = db().prepare(`SELECT supplier_id, master FROM products WHERE id = ?`).get(id) as { supplier_id: number | null; master: string | null } | undefined;
  const words = p?.master ? (JSON.parse(p.master).sku_words as string | undefined) : undefined;
  if (p && words) renameSku(id, uniqueSku(withCode(shopCode(p.supplier_id), words), id));
  redirect(`/products/${id}#skus`);
}

export async function saveSkuTableAction(f: FormData) {
  const user = await requireUser();
  const id = Number(f.get("id"));
  const approve = f.get("approve") === "1";
  let msg = "";
  let bad = "";
  let reprice = "";
  try {
    const rows = JSON.parse(String(f.get("rows") || "[]")) as SkuRow[];
    const dels = JSON.parse(String(f.get("delete") || "[]")) as number[];
    const photosBefore = Object.fromEntries(listVariants(id).map((v) => [v.id, v.image ?? null]));
    const r = saveSkuTable(id, rows, dels, approve, user.id, moveStock);
    // A photo picked on a colour's SKU row becomes that colour's main photo, and every SKU of the colour gets it.
    skuPhotosToColourMains(id, photosBefore);
    syncSkuPhotosToColours(id);
    msg = `${approve ? "SKUs approved. Now check each channel's listing below." : "Saved."}${r.deleted ? ` Deleted ${r.deleted} variation(s).` : ""}`;
    if (r.pricesChanged) reprice = "&reprice=1";
  } catch (e) {
    msg = e instanceof Error ? e.message : String(e);
    bad = "&bad=1";
  }
  revalidatePath(`/products/${id}`);
  redirect(`/products/${id}?skumsg=${enc(msg)}${bad}${reprice}#${approve && !bad ? "preview" : "skus"}`);
}

export async function saveCategoryAction(f: FormData) {
  await requireUser();
  const name = s(f, "name");
  const id0 = Number(f.get("id")) || null;
  if (!name) redirect(`/prompts?cat=${id0 ?? "new"}&error=${enc("Give the category a name.")}`);
  const clash = db().prepare(`SELECT id FROM prompts WHERE kind = 'category' AND name = ? COLLATE NOCASE AND id != ?`).get(name, id0 ?? -1);
  if (clash) redirect(`/prompts?cat=${id0 ?? "new"}&error=${enc(`There is already a category called ${name}.`)}`);
  const defaults: PromptDefaults = {};
  for (const d of PROMPT_DEFAULTS) {
    const v = s(f, `d_${d.key}`);
    if (v) defaults[d.key] = v;
  }
  const required = (s(f, "required") ?? "").split(/[,\n]/).map((x) => x.trim()).filter(Boolean);
  const id = savePrompt({ id: id0, kind: "category", name, body: s(f, "body") ?? "", defaults, required });
  const texts: Record<string, string> = {};
  for (const c of listingChannels()) if (f.has(`ch_${c.key}`)) texts[c.key] = String(f.get(`ch_${c.key}`) ?? "").trim();
  saveCategoryTexts(id, texts);
  redirect(`/prompts?cat=${id}&saved=1`);
}

// ---------- Product categories (Men > T-shirts) ----------

export async function saveProductCategoryAction(f: FormData) {
  await requireUser();
  const name = s(f, "name");
  const id0 = Number(f.get("id")) || null;
  const back = `/categories?cat=${id0 ?? "new"}`;
  if (!name) redirect(`${back}&error=${enc("Give the category a name.")}`);
  let parentId = Number(f.get("parent_id")) || null;
  if (parentId) {
    const parent = getProductCategory(parentId);
    // Two levels: a top category (Men) and its sub-categories (T-shirts).
    if (!parent || parentId === id0 || parent.parent_id) parentId = null;
    const hasKids = id0 ? db().prepare(`SELECT 1 FROM product_categories WHERE parent_id = ?`).get(id0) : null;
    if (hasKids) redirect(`${back}&error=${enc("This category has its own sub-categories, so it must stay at the top.")}`);
  }
  const clash = db().prepare(`SELECT id FROM product_categories WHERE name = ? COLLATE NOCASE AND parent_id IS ? AND id != ?`).get(name, parentId, id0 ?? -1);
  if (clash) redirect(`${back}&error=${enc(`There is already a category called ${name} here.`)}`);
  const id = saveProductCategory({ id: id0, name, parentId });
  const chart = await readCategoryChart(f);
  if (chart !== undefined) setCategoryChart(id, chart);
  const map: Record<string, { value: string; label: string | null }> = {};
  for (const m of MAPPABLE) if (f.has(`map_${m.key}`)) map[m.key] = { value: String(f.get(`map_${m.key}`) ?? ""), label: s(f, `map_${m.key}_label`) };
  saveChannelMap(id, map);
  redirect(`/categories?cat=${id}&saved=1`);
}

export async function deleteProductCategoryAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  if (id) deleteProductCategory(id);
  redirect(`/categories`);
}

/** Adds Men, Women, Kids and Beddings with their usual sub-categories. */
export async function addStarterCategoriesAction() {
  await requireUser();
  const n = addStarterCategories();
  redirect(`/categories?msg=${enc(n ? `Added ${n} categories.` : "You already have all of them.")}`);
}

/** Makes the categories on every connected eBay and Etsy account (or one, if given). */
export async function createOnShopsAction(f: FormData) {
  await requireUser();
  const one = Number(f.get("account_id")) || null;
  const accs = shopAccounts().filter((a) => !one || a.id === one);
  for (const a of accs) startShopSync(a.id);
  redirect(`/categories?cat=${s(f, "cat") ?? ""}&msg=${enc(accs.length ? "Making your categories on your shops. This page shows the progress; it can take a few minutes on eBay." : "Connect an eBay or Etsy account first.")}#shops`);
}

/** Search box next to each marketplace: returns the marketplace's own categories that match. */
export async function findChannelCategoryAction(channel: string, q: string): Promise<{ ok: true; results: { value: string; label: string }[] } | { ok: false; error: string }> {
  await requireUser();
  try {
    return { ok: true, results: await findChannelCategories(channel, q) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function deleteCategoryAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  if (id && id !== ensureGeneral()) deletePrompt(id);
  redirect(`/prompts`);
}

// ---------- AI photo drafts ----------

const drafts = (id: number) => {
  const r = db().prepare(`SELECT images, draft_images FROM products WHERE id = ?`).get(id) as { images: string; draft_images: string | null } | undefined;
  return { images: JSON.parse(r?.images || "[]") as string[], drafts: JSON.parse(r?.draft_images || "[]") as string[] };
};

export async function keepDraftAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  const name = String(f.get("name"));
  const d = drafts(id);
  const keep = name === "*" ? d.drafts : d.drafts.filter((x) => x === name);
  // Image studio pictures take their place: main photo first (and main on every channel), size chart last.
  const studio = keep.filter((x) => x.startsWith("gs_"));
  const plain = keep.filter((x) => !x.startsWith("gs_"));
  db().prepare(`UPDATE products SET images = ?, draft_images = ? WHERE id = ?`).run(JSON.stringify([...d.images, ...plain]), JSON.stringify(d.drafts.filter((x) => !keep.includes(x))), id);
  if (studio.length) {
    const { addToProduct } = await import("@/lib/studio");
    addToProduct(id, studio);
  }
  revalidatePath(`/products/${id}`);
}

export async function dropDraftAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  const name = String(f.get("name"));
  const d = drafts(id);
  db().prepare(`UPDATE products SET draft_images = ? WHERE id = ?`).run(JSON.stringify(name === "*" ? [] : d.drafts.filter((x) => x !== name)), id);
  revalidatePath(`/products/${id}`);
}

export async function makeDraftsAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  const opts = readPhotoDrafts(f);
  let msg = "";
  const p = getProduct(id);
  if (!opts) msg = "Pick how many and at least one kind of photo.";
  else if (p) {
    db().prepare(`UPDATE products SET photo_drafts = ? WHERE id = ?`).run(JSON.stringify(opts), id);
    const basics = parseJson<Basics>(p.basics);
    const r = await makePhotoDrafts(opts, {
      main: p.images[0],
      images: p.images,
      title: p.master?.product_name || p.title || p.sku,
      features: p.master?.key_features?.length ? p.master.key_features : (basics?.features ?? "").split("\n").map((x) => x.trim()).filter(Boolean),
      contents: p.master?.package_contents ?? [],
      basics,
      variants: listVariants(id).map((k) => ({ label: variantLabel(k.options), image: k.image ?? null })),
    });
    const d = drafts(id);
    db().prepare(`UPDATE products SET draft_images = ? WHERE id = ?`).run(JSON.stringify([...d.drafts, ...r.files]), id);
    msg = `Made ${r.files.length} photo draft(s).${r.notes.length ? " " + r.notes.join(" ") : ""}`;
  }
  redirect(`/products/${id}?msg=${enc(msg)}#drafts`);
}

// ---------- Ready-made AI prompts ----------

export async function installStarterPromptsAction(f: FormData) {
  await requireUser();
  const r = installStarterPrompts(f.get("replace") === "1");
  const parts = [
    r.added.length ? `Added: ${r.added.join(", ")}.` : "",
    r.replaced.length ? `Replaced with the ready-made text: ${r.replaced.join(", ")}.` : "",
    r.generalFilled ? `Filled ${r.generalFilled} empty box${r.generalFilled === 1 ? "" : "es"} in General.` : "",
    r.kept.length ? `Kept yours (same name already there): ${r.kept.join(", ")}.` : "",
  ].filter(Boolean);
  redirect(`/prompts?saved=1&info=${enc(parts.join(" ") || "Nothing to add: you already have them all.")}`);
}

/** Products page: remove the chosen products' listings from the ticked accounts and, if asked, delete them from ListFlow. */
export async function deleteProductsAction(productIds: number[], accountIds: number[], fromApp: boolean) {
  await requireUser();
  const ids = productIds.map(Number).filter((n) => Number.isInteger(n) && n > 0);
  const accs = accountIds.map(Number).filter((n) => Number.isInteger(n) && n > 0);
  const { deleteProducts } = await import("@/lib/productDelete");
  const results = await deleteProducts(ids, accs, !!fromApp);
  revalidatePath("/products");
  return results;
}
