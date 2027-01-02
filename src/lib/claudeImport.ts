import crypto from "node:crypto";
import sharp from "sharp";
import { getAccountSettings, applyPrice, priceGap } from "./accountSettings";
import { addAudit } from "./audit";
import { skipBacklog, suitsAccount, unskipBacklog } from "./backlog";
import { PARCEL_TYPES, toGrams } from "./basics";
import { COLOUR_PHOTO_MAX, colourOf, parseColourPhotos, skuPhotosByColour, type ColourPhotos } from "./colourPhotos";
import { categoryPath, listProductCategories } from "./categories";
import { listingKeyFor, marketplaceLabel } from "./channels";
import type { ClaudeCaller } from "./claudeKey";
import { repriceSettings, setFloor, watchSku } from "./competitors";
import { checkValues, isConnectable, previewInput, startPublishTo } from "./connectors";
import { ebayMarketPrices } from "./connectors/ebay";
import { db, type Account } from "./db";
import { imagePath, saveImage } from "./images";
import { ownBrandNames } from "./listingDefaults";
import { checkListing, flatText, hasWord, type Check, type LiveShop, type Options, type ShopListing } from "./listingChecks";
import { makeProduct } from "./makeProduct";
import { missingBarcodes } from "./onbuyBarcodes";
import { researchPrices } from "./priceResearch";
import { calcProfit, feesFor, priceForProfit, productProfit, skuPriceOn } from "./profit";
import { withGap } from "./profitCalc";
import { categoryTexts, getPrompt, listCategories, listingChannels, type PromptChoice } from "./prompts";
import { getListings, getProduct, getTargets, listSuppliers } from "./products";
import { readEverything } from "./readAll";
import { getSettings, productDefaults } from "./settings";
import { SKU_MAX, VARIATIONS_MAX } from "./skuParts";
import { approveSkus, cleanSku, shopCode } from "./skus";
import { listedQty } from "./stockControl";
import { SUPPLIER_BRAND_LABEL } from "./supplierBrand";
import { titleMax } from "./titleVariants";
import { listVariants } from "./variants";

// Products Claude adds from folders, through /api/claude. Adding makes a draft and checks it; nothing is sent to a shop
// until a separate publish request, which checks everything again and refuses if anything changed since it was looked at.

/** A problem with the request itself, told to Claude as it is. */
export class ImportError extends Error {
  constructor(message: string, public status = 400, public more: Record<string, unknown> = {}) {
    super(message);
  }
}

type Meta = {
  supplierId: number;
  /** The supplier's own number for it. Empty when the folder shows none. */
  model: string;
  details: string;
  notes: string;
  hidden: string[];
  mustMention: string[];
  hold: string | null;
  folderNote: string | null;
  options: Options;
  photosSent: number;
  smallestPhoto: number;
  weightKnown: boolean;
  /** Facts the folder did not give, filled in from Settings → Product defaults. */
  fromDefaults?: string[];
  /** Neither the folder nor the seller gave a country of origin. */
  noOrigin?: boolean;
};
type Row = { id: number; ref: string; product_id: number | null; state: "working" | "ready" | "failed"; step: string; error: string | null; meta: string; photo_hash: string | null; checks: string | null; version: string | null; created_at: string };

const MAX_WAITING = 5;
const MAX_PHOTOS = 12;
// Shared by every copy of this module Next.js makes.
const g = globalThis as unknown as { __claudeJobs?: { active: Set<number>; turn: Promise<unknown>; publishing: Set<number> } };
const jobs = (g.__claudeJobs ??= { active: new Set(), turn: Promise.resolve(), publishing: new Set() });

const rowOf = (id: number) => db().prepare(`SELECT * FROM claude_imports WHERE id = ?`).get(id) as Row | undefined;
const set = (id: number, v: Partial<Record<"state" | "step" | "error" | "checks" | "version", string | null>> & { product_id?: number }) => {
  const keys = Object.keys(v) as (keyof typeof v)[];
  db().prepare(`UPDATE claude_imports SET ${keys.map((k) => `${k} = ?`).join(", ")}, updated_at = datetime('now') WHERE id = ?`).run(...keys.map((k) => v[k] ?? null), id);
};
/** The least to make on each one sold: the same number the price check goes down to (£2 unless changed). */
const minProfit = () => repriceSettings().minProfit;
export const shopName = (a: Pick<Account, "channel" | "name">) => `${marketplaceLabel(a.channel)}: ${a.name}`;

/** The shops Claude lists on: every connected one, never Etsy (own designs only). */
export function claudeShops(categoryId?: number | null): Account[] {
  return (db().prepare(`SELECT * FROM accounts WHERE active = 1 AND connected = 1 ORDER BY channel, id`).all() as Account[])
    .filter((a) => isConnectable(a.channel) && a.channel !== "etsy" && (categoryId === undefined || suitsAccount(a.id, categoryId)));
}

// ---------- Adding ----------

const text = (f: FormData, k: string) => {
  const v = f.get(k);
  return typeof v === "string" ? v.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").trim() : "";
};
const list = (f: FormData, k: string) => text(f, k).split(/[\n;]/).map((x) => x.trim()).filter(Boolean);
function money(f: FormData, k: string): number | null {
  const v = text(f, k).replace(/[£,\s]/g, "");
  if (!v) return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0 || n > 10000) throw new ImportError(`${k} "${text(f, k)}" is not a price.`);
  return Math.round(n * 100) / 100;
}

function readOptions(raw: string): Options {
  if (!raw) return [];
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    throw new ImportError('options must be JSON, e.g. [{"name":"Size","values":["S","M"]}].');
  }
  if (!Array.isArray(v)) throw new ImportError("options must be a list.");
  const out = v.map((o: { name?: unknown; values?: unknown }) => {
    const name = String(o?.name ?? "").trim();
    const values = Array.isArray(o?.values) ? o.values.map((x) => String(x).trim()) : [];
    if (!name || !values.length || values.some((x) => !x)) throw new ImportError("Every option needs a name and at least one value, with none left empty.");
    if (new Set(values.map((x) => x.toLowerCase())).size !== values.length) throw new ImportError(`${name} has the same value twice.`);
    const range = values.find((x) => /^\w+\s*(-|–|to)\s*\w+$/i.test(x) && /size|waist|leg/i.test(name));
    if (range) throw new ImportError(`"${range}" is a range. Send every size on its own.`);
    return { name, values };
  });
  if (new Set(out.map((o) => o.name.toLowerCase())).size !== out.length) throw new ImportError("The same option is there twice.");
  const n = out.reduce((a, o) => a * o.values.length, 1);
  if (n > VARIATIONS_MAX) throw new ImportError(`That makes ${n} size and colour choices. The most is ${VARIATIONS_MAX}.`);
  return out;
}

/** The choices the options make, in order: every colour with every size. */
const combos = (options: Options) => options.reduce<Record<string, string>[]>((rows, o) => rows.flatMap((r) => o.values.map((x) => ({ ...r, [o.name]: x }))), [{}]);
const comboKey = (o: Record<string, string>) => JSON.stringify(Object.entries(o).map(([k, v]) => [k.trim().toLowerCase(), String(v).trim().toLowerCase()]).sort());

/**
 * The seller's own SKU for every choice, kept exactly as given. Empty when none were sent, and ListFlow makes them.
 * One that could not be kept as it is (too long, odd characters, used already) is refused and never changed quietly.
 */
function readSkus(raw: string, options: Options): Map<string, string> {
  const out = new Map<string, string>();
  if (!raw) return out;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    v = null;
  }
  if (!Array.isArray(v)) throw new ImportError('skus must be a JSON list, e.g. [{"options":{"Colour":"Navy","Size":"S"},"sku":"AB-1-S"}].');
  if (!options.length) throw new ImportError("skus needs options: one SKU for each choice.");
  const wanted = new Map(combos(options).map((o) => [comboKey(o), Object.values(o).join(" / ")]));
  const used = new Set<string>();
  for (const x of v as { options?: unknown; sku?: unknown }[]) {
    const o = x?.options && typeof x.options === "object" ? (x.options as Record<string, string>) : {};
    const key = comboKey(o);
    const label = wanted.get(key);
    if (!label) throw new ImportError(`skus: ${JSON.stringify(o)} is not one of the choices in options.`);
    if (out.has(key)) throw new ImportError(`skus: ${label} is there twice.`);
    const sku = typeof x.sku === "string" ? x.sku.trim() : "";
    if (!sku || sku !== cleanSku(sku)) throw new ImportError(`skus: "${sku}" for ${label} cannot be kept as it is. Use letters, digits and single hyphens.`);
    if (sku.length > SKU_MAX) throw new ImportError(`skus: ${sku} has ${sku.length} characters. The most is ${SKU_MAX}.`);
    if (used.has(sku.toUpperCase())) throw new ImportError(`skus: ${sku} is used twice.`);
    if (db().prepare(`SELECT 1 FROM products WHERE sku = ? COLLATE NOCASE`).get(sku)) throw new ImportError(`skus: ${sku} is already in ListFlow.`, 409);
    used.add(sku.toUpperCase());
    out.set(key, sku);
  }
  const missing = [...wanted].filter(([k]) => !out.has(k)).map(([, label]) => label);
  if (missing.length) throw new ImportError(`skus: none was given for ${missing.join(", ")}.`);
  return out;
}

type Photo = { name: string; type: string; data: Buffer };
async function readPhotos(f: FormData, k: string): Promise<{ photos: Photo[]; smallest: number }> {
  const all = f.getAll(k).filter((x): x is File => typeof x !== "string");
  if (all.length > MAX_PHOTOS) throw new ImportError(`At most ${MAX_PHOTOS} photos.`);
  let smallest = Infinity;
  const photos: Photo[] = [];
  for (const file of all) {
    const data = Buffer.from(await file.arrayBuffer());
    try {
      const m = await sharp(data).metadata();
      smallest = Math.min(smallest, Math.max(m.width ?? 0, m.height ?? 0));
      // Reads the whole picture, so one that was cut off on the way is refused here.
      await sharp(data, { failOn: "truncated" }).resize(8, 8).raw().toBuffer();
    } catch {
      throw new ImportError(`"${file.name}" could not be read as a picture. It may be damaged or cut off.`);
    }
    photos.push({ name: file.name, type: file.type || "image/jpeg", data });
  }
  return { photos, smallest: Number.isFinite(smallest) ? smallest : 0 };
}

type Pictures = {
  /** The main photo first. Without one, the first colour's own photo is used (`mainIsColour`). */
  main: Photo[];
  mainIsColour: boolean;
  colours: Map<string, Photo[]>;
  infographics: Photo[];
  /** Pictures with a flag, delivery or shop badges, which only eBay shows. The first is the main picture of the eBay listing. */
  ebayOnly: Photo[];
  /** For the AI to read, never listed. */
  refs: Photo[];
  count: number;
  smallest: number;
};

async function readPictures(f: FormData, options: Options): Promise<Pictures> {
  const known = options.filter((o) => /colou?r/i.test(o.name)).flatMap((o) => o.values);
  const colours = new Map<string, Photo[]>();
  const sizes: number[] = [];
  const read = async (k: string) => {
    const r = await readPhotos(f, k);
    if (r.photos.length) sizes.push(r.smallest);
    return r.photos;
  };
  for (const k of new Set([...f.keys()].filter((x) => x.startsWith("colour_photo")))) {
    const colour = known.find((c) => c.toLowerCase() === k.slice("colour_photo:".length).trim().toLowerCase());
    if (!colour) throw new ImportError(`"${k}" does not name one of the colours sent. Use colour_photo: and then the colour.`);
    const l = await read(k);
    if (l.length) colours.set(colour, [...(colours.get(colour) ?? []), ...l]);
  }
  // In the order of the colours, whichever way they were sent.
  const ordered = new Map(known.filter((c) => colours.has(c)).map((c) => [c, colours.get(c)!]));
  const main = await read("photo");
  const infographics = await read("infographic");
  const ebayOnly = await read("ebay_only");
  const first = [...ordered.values()][0]?.[0];
  if (!main.length && !first) throw new ImportError("photo is needed: the product picture.");
  // The same picture for two colours would show a buyer the wrong one.
  const seen = new Map<string, string>();
  for (const [c, l] of ordered)
    for (const x of l) {
      const h = crypto.createHash("sha256").update(x.data).digest("hex");
      if (seen.has(h) && seen.get(h) !== c) throw new ImportError(`"${x.name}" was sent for both ${seen.get(h)} and ${c}.`);
      seen.set(h, c);
    }
  const refs = (await readPhotos(f, "reference")).photos;
  return {
    main: main.length ? main : [first], mainIsColour: !main.length, colours: ordered, infographics, ebayOnly, refs,
    count: main.length + infographics.length + ebayOnly.length + [...ordered.values()].reduce((n, l) => n + l.length, 0),
    smallest: Math.min(...sizes),
  };
}

export async function addProduct(f: FormData, who: ClaudeCaller) {
  const ref = text(f, "ref").replace(/\s+/g, " ");
  if (!ref || ref.length > 120) throw new ImportError('ref is needed: the supplier and folder, e.g. "Kapton/1".');
  // Said outright when there is none, so one that was missed is not taken for one that is not there.
  if (!text(f, "model")) throw new ImportError('model is needed: the SKU or model number in the description, or "none".');
  const model = /^none$/i.test(text(f, "model")) ? "" : text(f, "model");
  const details = text(f, "details");
  if (details.length < 20) throw new ImportError("details is needed: the text of description.txt.");
  if (details.length > 20000) throw new ImportError("details is too long.");
  const supplierText = text(f, "supplier");
  const suppliers = listSuppliers();
  const supplier = suppliers.find((s) => s.name.trim().toLowerCase() === supplierText.toLowerCase());
  if (!supplier) throw new ImportError(`There is no supplier called "${supplierText}" in ListFlow. Add it on Suppliers first, or use one of the names in suppliers.`, 400, { suppliers: suppliers.map((s) => ({ name: s.name, code: shopCode(s.id) })) });
  // The name and the code are both given by the seller with each task, so a batch never lands under the wrong supplier.
  const code = text(f, "supplier_code");
  if (!code) throw new ImportError("supplier_code is needed: the supplier's short code in ListFlow.");
  if (code.toUpperCase() !== shopCode(supplier.id)) throw new ImportError(`${supplier.name}'s code in ListFlow is ${shopCode(supplier.id)}, not ${code}. Check the supplier with the seller.`);
  // Asked for every time, so a supplier's brand is never left out by accident.
  if (!text(f, "hide")) throw new ImportError('hide is needed: the brand names to keep out of the listings, one to a line, or "none".');
  const hidden = list(f, "hide").filter((x) => x.toLowerCase() !== "none");
  const shown = hidden.find((h) => hasWord(details, h));
  if (shown) throw new ImportError(`The details mention "${shown}", which must stay out of listings. Take it out of details first.`);
  const own = ownBrandNames();
  const mine = hidden.find((h) => own.some((o) => o.toLowerCase() === h.toLowerCase()));
  if (mine) throw new ImportError(`"${mine}" is one of the seller's own brands, so it cannot be hidden.`);
  const options = readOptions(text(f, "options"));
  const skus = readSkus(text(f, "skus"), options);
  const cost = money(f, "cost");
  const price = money(f, "price");
  const weight = text(f, "weight_g") ? Number(text(f, "weight_g")) : null;
  if (weight != null && !(Number.isInteger(weight) && weight > 0 && weight <= 30000)) throw new ImportError("weight_g must be whole grams.");
  const parcelText = text(f, "parcel");
  const parcel = parcelText ? PARCEL_TYPES.find((t) => t.key === parcelText) : undefined;
  if (parcelText && !parcel) throw new ImportError(`parcel must be one of: ${PARCEL_TYPES.map((t) => t.key).join(", ")}.`);
  if (parcel && weight != null && weight > parcel.maxG) throw new ImportError(`A ${parcel.label} takes up to ${parcel.maxG}g, but weight_g is ${weight}.`);
  const stock = text(f, "stock") ? Number(text(f, "stock")) : null;
  if (stock != null && !(Number.isInteger(stock) && stock > 0 && stock <= 1000)) throw new ImportError("stock must be a whole number from 1 to 1000.");
  const pictures = await readPictures(f, options);
  const hash = crypto.createHash("sha256").update(pictures.main[0].data).digest("hex");
  const defaults = productDefaults();

  const meta: Meta = {
    supplierId: supplier.id, model, details, notes: text(f, "notes"), hidden, mustMention: list(f, "must_mention"),
    hold: text(f, "hold") || null, folderNote: text(f, "folder_note") || null, options,
    photosSent: pictures.count, smallestPhoto: pictures.smallest, weightKnown: weight != null || !!defaults.weight.value,
  };

  // Looked up and saved in one step, so the same folder sent twice at once is still added once.
  const id = db().transaction(() => {
    const again = db().prepare(`SELECT * FROM claude_imports WHERE ref = ?`).get(ref) as Row | undefined;
    if (again) throw new ImportError(`${ref} was added before.`, 409, { product: summary(again) });
    const twin = !model ? undefined : db().prepare(`SELECT id, sku, title FROM products WHERE parent_id IS NULL AND supplier_id = ? AND trim(supplier_sku) = ? COLLATE NOCASE`).get(supplier.id, model) as { id: number; sku: string; title: string | null } | undefined;
    if (twin) throw new ImportError(`${supplier.name} ${model} is already in ListFlow as ${twin.sku}.`, 409, { listflow_product: twin.id });
    // Ones still being added have no product yet.
    const coming = (db().prepare(`SELECT ref, meta FROM claude_imports WHERE product_id IS NULL`).all() as { ref: string; meta: string }[]).find((r) => {
      const m = JSON.parse(r.meta) as Meta;
      return !!model && m.supplierId === supplier.id && m.model.toLowerCase() === model.toLowerCase();
    });
    if (coming) throw new ImportError(`${supplier.name} ${model} is already being added as ${coming.ref}.`, 409);
    const samePhoto = db().prepare(`SELECT ref FROM claude_imports WHERE photo_hash = ?`).get(hash) as { ref: string } | undefined;
    if (samePhoto) meta.folderNote = [meta.folderNote, `Its photo is the same as ${samePhoto.ref}'s.`].filter(Boolean).join(" ");
    // Without a model number, the same description is the sign of the same product.
    const sameWords = model ? undefined : (db().prepare(`SELECT ref, meta FROM claude_imports`).all() as { ref: string; meta: string }[]).find((r) => {
      const m = JSON.parse(r.meta) as Meta;
      return m.supplierId === supplier.id && m.details === details;
    });
    if (sameWords) meta.folderNote = [meta.folderNote, `Its description is the same as ${sameWords.ref}'s.`].filter(Boolean).join(" ");
    if (jobs.active.size >= MAX_WAITING) throw new ImportError("Five products are being written already. Wait for one to finish.", 429);
    return Number(db().prepare(`INSERT INTO claude_imports (ref, step, meta, photo_hash, user_id) VALUES (?, 'Waiting', ?, ?, ?)`).run(ref, JSON.stringify(meta), hash, who.user.id).lastInsertRowid);
  })();
  addAudit("claude_added", who.user, ref, "", { page: "/api/claude" });
  jobs.active.add(id);
  // One product at a time: each has several long AI calls and pictures to make.
  jobs.turn = jobs.turn.then(() =>
    write(id, meta, pictures, { cost, price, weight, parcel, stock, skus, origin: text(f, "origin").slice(0, 60) }, who.user.id)
      .catch((e) => {
        console.error(`[claude] ${ref}:`, e);
        set(id, { state: "failed", step: "", error: e instanceof Error ? e.message : String(e) });
      })
      .finally(() => jobs.active.delete(id)),
  );
  return summary(rowOf(id)!);
}

/** The price each shop starts at: one looked up for each marketplace (or the one given), with the shops of one marketplace 5p apart.
 *  With the supplier cost known, a looked-up price is never under the one that leaves the lowest profit. A price that was given is left alone. */
async function shopPrices(shops: Account[], given: number | null, product: string, words: string, target: string, sku: { cost_price: number | null; weight_g: number | null; package: string | null }): Promise<{ base: number | null; own: Record<number, number> }> {
  const own: Record<number, number> = {};
  let base = given;
  const start = new Map<number, number>();
  if (given != null) for (const a of shops) start.set(a.id, applyPrice(given, getAccountSettings(a.id))!);
  else if (shops.length) {
    const channels = [...new Set(shops.map((a) => a.channel))];
    const ebayAcc = shops.find((a) => a.channel === "ebay");
    const ebay = ebayAcc ? await ebayMarketPrices(ebayAcc.id, words || product, [], product).catch(() => null) : null;
    const found = await researchPrices({
      product, target, cost: sku.cost_price, ebay,
      channels: channels.map((c) => {
        const f = feesFor(shops.find((a) => a.channel === c)!);
        return { key: c, label: marketplaceLabel(c), marketplace: marketplaceLabel(c), feePct: Math.round(((Number(f.fee_pct) || 0) + (Number(f.payment_pct) || 0) + (Number(f.ads_pct) || 0)) * 10) / 10 };
      }),
    });
    base = found.ebay?.price ?? Object.values(found)[0]?.price ?? null;
    for (const a of shops) {
      const p = found[a.channel]?.price ?? base;
      if (p != null) start.set(a.id, withGap(p, priceGap(getAccountSettings(a.id))));
    }
  }
  for (const a of shops) {
    let p = start.get(a.id);
    if (p == null) continue;
    const floor = given == null ? priceForProfit(a, sku, { gbp: minProfit() }) ?? 0 : 0;
    p = Math.max(p, floor);
    const before = shops.filter((b) => b.channel === a.channel && b.id < a.id).map((b) => own[b.id] ?? start.get(b.id));
    const from = p;
    const step = (by: number) => {
      p = from;
      while (before.includes(p)) p = Math.round((p! + by) * 100) / 100;
    };
    // 5p under the other shop, or 5p over it when under would leave too little.
    step(-0.05);
    if (p < Math.max(floor, 0.1)) step(0.05);
    // A given price that needs no change follows the shop's own markup from then on.
    if (given == null || p !== start.get(a.id)) own[a.id] = p;
  }
  return { base, own };
}

async function write(id: number, meta: Meta, pictures: Pictures, v: { cost: number | null; price: number | null; weight: number | null; parcel?: (typeof PARCEL_TYPES)[number]; stock: number | null; skus: Map<string, string>; origin: string }, userId: number) {
  set(id, { step: "Reading the product" });
  const forAi = async (p: Photo, px: number) => ({ type: "image/jpeg", data: (await sharp(p.data).rotate().resize(px, px, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer()).toString("base64") });
  // A country of origin is only ever stated when the seller or the folder gives it: the one in Product defaults may be wrong for this supplier.
  const notes = [
    meta.notes,
    v.origin ? `Country of origin: ${v.origin}` : "",
    ...meta.mustMention.map((m) => `Every listing's description must tell the buyer this, using these exact words: ${m}`),
    ...meta.hidden.map((h) => `${SUPPLIER_BRAND_LABEL}: ${h}`),
  ].filter(Boolean).join("\n");
  const read = await readEverything({
    photos: await Promise.all([...new Set([...pictures.main, ...[...pictures.colours.values()].map((x) => x[0])])].slice(0, 4).map((p) => forAi(p, 1200))),
    shots: await Promise.all(pictures.refs.slice(0, 8).map((p) => forAi(p, 1568))),
    pageText: null, url: "", typed: notes, pasted: meta.details,
    categories: listProductCategories().map((c) => ({ id: c.id, path: c.path })),
    prompts: listCategories().map((p) => ({ id: p.id, name: p.name })),
    ownBrands: ownBrandNames(),
  });
  const origin = v.origin || read.form.origin;
  const categoryId = read.s.category_id || null;
  const shops = claudeShops(categoryId);

  const d = productDefaults();
  const size = v.parcel ? { l: String(v.parcel.cm[0]), w: String(v.parcel.cm[1]), h: String(v.parcel.cm[2]), unit: "cm" } : d.size.l && d.size.w && d.size.h ? d.size : null;
  const weightG = v.weight ?? (d.weight.value ? toGrams(d.weight.value, d.weight.unit) : null);

  set(id, { step: "Looking up prices" });
  // A failed look-up leaves the price empty, which the checks stop.
  const prices = await shopPrices(shops, v.price, read.s.product_name, read.s.search_words, read.s.target, { cost_price: v.cost, weight_g: weightG, package: size ? JSON.stringify(size) : null }).catch((e) => {
    console.error("[claude] prices:", e);
    return { base: v.price, own: {} as Record<number, number> };
  });

  set(id, { step: "Saving the photos" });
  const saved = await savePictures(pictures);

  set(id, { step: "Writing the listings" });
  const f = new FormData();
  const put = (k: string, x: string | number | null | undefined) => {
    if (x != null && String(x).trim()) f.append(k, String(x));
  };
  put("supplier_id", meta.supplierId);
  put("supplier_sku", meta.model);
  // The supplier's number goes in the SKU after the shop code (SW-HV325). Without one the AI picks the words.
  put(meta.model ? "sku" : "ai_sku", meta.model || read.variations.product_words);
  put("notes", origin ? notes : `${notes}\nThe country of origin is not known. Do not say where it is made in any listing, and leave out every country of origin or manufacture detail.`.trim());
  put("ref_text", meta.details);
  put("b_cost", v.cost);
  put("b_price", prices.base);
  put("photo_mode", d.photo_mode);
  put("b_condition", read.form.condition ?? d.condition);
  put("b_material", read.form.material ?? d.material);
  put("b_target", read.s.target || d.target);
  put("b_care", read.form.care ?? d.care);
  put(origin ? "b_origin" : "b_no_origin", origin || "1");
  put("b_handling_days", d.handling_days);
  put("b_features", read.form.features.join("\n"));
  put("ai_search_words", read.s.search_words);
  // The buyer is told these as facts, so the seller is asked when they come from the settings and not from this product's folder.
  const fromDefaults = ([["care", read.form.care, d.care], ["material", read.form.material, d.material]] as const)
    .filter(([, given, usual]) => !given && usual).map(([what, , usual]) => `${what} "${usual}"`);
  db().prepare(`UPDATE claude_imports SET meta = ? WHERE id = ?`).run(JSON.stringify({ ...meta, fromDefaults, noOrigin: !origin }), id);
  put("pkg_weight", v.weight ?? d.weight.value);
  put("pkg_weight_unit", v.weight != null ? "g" : d.weight.unit);
  if (size) for (const [k, x] of Object.entries(size)) put(`pkg_${k}`, x);
  put("stock_qty", v.stock);
  for (const a of shops) f.append("account_ids", String(a.id));
  put("target_prices", JSON.stringify(Object.fromEntries(Object.entries(prices.own).map(([k, price]) => [k, { price }]))));
  const file = (p: Photo) => new File([new Uint8Array(p.data)], p.name, { type: p.type });
  for (const p of pictures.refs) f.append("ref_shots", file(p));
  if (meta.options.length) {
    put("var_rows", JSON.stringify(combos(meta.options).map((options) => ({ options, supplier_sku: v.skus.get(comboKey(options)) ?? "", sku: v.skus.get(comboKey(options)) ?? "", price: "", qty: v.stock ? String(v.stock) : "", image: saved.colours[colourOf(options)]?.[0] ?? "" }))));
  }
  const prompt = getPrompt(read.s.prompt_id || null) ?? listCategories()[0] ?? null;
  const texts = categoryTexts(prompt?.id);
  const choice: PromptChoice | null = prompt
    ? { category: { id: prompt.id, text: prompt.body }, channels: Object.fromEntries(listingChannels().filter((c) => texts[c.key]?.trim()).map((c) => [c.key, { id: null, text: texts[c.key] }])) }
    : null;
  const made = await makeProduct(f, { id: userId }, { categoryId, choice, photos: [...saved.main, ...saved.infographics, ...saved.ebayOnly], made: (productId) => {
    set(id, { product_id: productId });
    // The price check runs on drafts too. A price the seller gave is the lowest it may go to, so it cannot undercut it.
    if (v.price != null) setFloor(watchSku(productId), v.price);
  } });
  if ("error" in made) throw new Error(made.error);
  // Etsy is for the seller's own designs, so an Etsy shop that fills itself leaves these alone too.
  for (const e of db().prepare(`SELECT id FROM accounts WHERE channel = 'etsy'`).all() as { id: number }[]) skipBacklog(e.id, [made.id]);
  const p = getProduct(made.id)!;
  if (p.status !== "ready") throw new Error(p.ai_error || "The listings were not written.");
  // Each colour shows its own photos first, then the infographics, then the photo of all the colours, as on Photos → Variation photos.
  const general = [...saved.infographics, ...saved.ebayOnly, ...(pictures.mainIsColour ? [] : saved.main)];
  const map: ColourPhotos = Object.fromEntries(Object.entries(saved.colours).map(([c, own]) => [c, [...own, ...general].slice(0, COLOUR_PHOTO_MAX)]));
  const only: Record<string, string> = { ...(p.channel_only ? (JSON.parse(p.channel_only) as Record<string, string>) : {}), ...Object.fromEntries(saved.ebayOnly.map((n) => [n, "ebay"])) };
  // eBay's listing opens with the seller's own badge picture. The banner photo ListFlow makes for eBay is then not needed.
  const main: Record<string, string> = p.channel_main ? JSON.parse(p.channel_main) : {};
  let images = p.images;
  if (saved.ebayOnly.length) {
    const banner = main.ebay;
    if (banner && only[banner] === "ebay" && !saved.ebayOnly.includes(banner)) {
      images = images.filter((n) => n !== banner);
      delete only[banner];
    }
    main.ebay = saved.ebayOnly[0];
  }
  db().prepare(`UPDATE products SET images = ?, channel_main = ?, colour_photos = ?, channel_only = ? WHERE id = ?`).run(
    JSON.stringify(images), JSON.stringify(main), Object.keys(map).length ? JSON.stringify(map) : null, JSON.stringify(only), p.id);

  set(id, { step: "Checking" });
  await check(rowOf(id)!, true);
  set(id, { state: "ready", step: "" });
}

/** Keeps the pictures as files, by what each one is for. */
async function savePictures(p: Pictures) {
  const save = async (x: Photo) => {
    const name = await saveImage(x.data);
    if (!name) throw new Error(`The picture "${x.name}" could not be saved.`);
    return name;
  };
  const all = async (l: Photo[]) => {
    const out: string[] = [];
    for (const x of l) out.push(await save(x));
    return out;
  };
  const colours: Record<string, string[]> = {};
  for (const [c, l] of p.colours) colours[c] = await all(l);
  return { main: p.mainIsColour ? [Object.values(colours)[0][0]] : await all(p.main), colours, infographics: await all(p.infographics), ebayOnly: await all(p.ebayOnly) };
}

// ---------- Checking ----------

type Shop = ShopListing & { channelKey: string; brand: string | null; photoUrls: string[]; colourPhotos: Record<string, string[]> };

/** Every shop this product would go to and is not on yet, with exactly what would be sent. */
async function look(productId: number, cost: number | null): Promise<{ shops: Shop[]; version: string; problems: Check[]; live: LiveShop[] }> {
  const p = getProduct(productId)!;
  const targets = getTargets(productId);
  const listings = getListings(productId);
  const profits = productProfit(p as Parameters<typeof productProfit>[0]);
  const profitAt = (accountId: number, prices: (number | null | undefined)[]) => {
    const calc = profits.find((x) => x.account.id === accountId)?.calc;
    const low = Math.min(...prices.filter((x): x is number => x != null));
    return calc && cost != null && Number.isFinite(low) ? calcProfit({ ...calc, cost, price: low }).profit : null;
  };
  const shops: Shop[] = [];
  const problems: Check[] = [];
  const sent: unknown[] = [];
  for (const a of claudeShops().filter((x) => targets[x.id] && targets[x.id].status !== "listed")) {
    const key = listingKeyFor(a.channel);
    try {
      const i = await previewInput(productId, a.id);
      const prices = (i.variants ?? []).map((x) => x.price);
      shops.push({
        accountId: a.id, shop: shopName(a), channel: a.channel, channelKey: key, title: String(i.listing.title ?? ""), titleMax: titleMax(key), brand: brandOf(i),
        price: i.price, prices, photos: i.imageUrls.length, photoUrls: i.imageUrls, variants: i.variants?.length ?? 0,
        text: flatText([i.listing, i.extra.Brand, i.extra.Manufacturer]), written: flatText(listings[key]?.parsed), profit: profitAt(a.id, [i.price, ...prices]),
        colourPhotos: Object.fromEntries((i.variants ?? []).filter((x) => colourOf(x.options)).map((x) => [colourOf(x.options), x.imageUrls ?? []])),
      });
      // Stock moves by itself and is not something the seller looks over, so it is left out of the version.
      sent.push([a.id, i.listing, i.price, i.extra, i.imageUrls, (i.variants ?? []).map(({ quantity: _q, ...x }) => x)]);
    } catch (e) {
      problems.push({ code: "not_ready", level: "stop", message: `${shopName(a)}: ${e instanceof Error ? e.message : String(e)}` });
    }
  }
  const kids = listVariants(productId);
  const live = claudeShops().filter((x) => targets[x.id]?.status === "listed").map((a) => ({
    shop: shopName(a),
    profit: profitAt(a.id, (kids.length ? kids : [p]).map((k) => skuPriceOn(productId, a, { ...k, cost_price: k.cost_price ?? p.cost_price, package: p.package, ship_cost: p.ship_cost }).price)),
  }));
  return { shops, problems, live, version: crypto.createHash("sha256").update(JSON.stringify(sent)).digest("hex").slice(0, 16) };
}

/** Checks the product again and keeps what was found. `values` also asks eBay and Amazon whether they take its details. */
async function check(row: Row, values: boolean): Promise<{ checks: Check[]; version: string; shops: Shop[] }> {
  const meta = JSON.parse(row.meta) as Meta;
  const p = getProduct(row.product_id!)!;
  const kids = listVariants(p.id);
  const costs = kids.length ? kids.map((k) => k.cost_price ?? p.cost_price) : [p.cost_price];
  // The dearest size decides the profit.
  const cost = costs.some((c) => c == null) ? null : Math.max(...(costs as number[]));
  const { shops, version, problems, live: liveShops } = await look(p.id, cost);
  const mains = await colourMains(p, kids);
  const live = Object.values(getTargets(p.id)).some((t) => t.status === "listed");
  const checks = [
    ...problems,
    ...checkListing(
      {
        ...meta,
        photosKept: p.images.length ? Math.max(0, meta.photosSent - (await photosGone([...p.images, ...Object.values(parseColourPhotos(p.colour_photos)).flat()]))) : 0,
        cost, minProfit: minProfit(), live: liveShops,
        coloursWithoutPhoto: mains.without, coloursNotWhite: mains.notWhite,
        category: categoryPath(p.category_id) || null,
        needsChecking: p.master?.needs_checking ?? [],
        sameTitleAllowed: getSettings().vary_titles === "0",
      },
      shops,
    ).filter((c) => !((problems.length || live) && c.code === "no_shops")),
  ];
  if (p.status !== "ready") checks.push({ code: "not_written", level: "stop", message: p.ai_error || "The listings are not written yet." });
  else if (p.ai_error) checks.push({ code: "writing_note", level: "ask", message: p.ai_error });
  if (shops.some((s) => s.channel === "onbuy") && missingBarcodes(p.id).length) checks.push({ code: "onbuy_waits", level: "note", message: "OnBuy waits until barcodes are added, then lists it by itself." });
  // Asking the marketplaces takes a while, so it is done once and its answers kept with the version they are for.
  const before = row.checks ? (JSON.parse(row.checks) as Check[]).filter((c) => c.code === "value_refused") : [];
  if (values)
    for (const a of await checkValues(p.id)) {
      if (a.error) checks.push({ code: "value_refused", level: "ask", message: `${a.account} could not be asked about the details: ${a.error}` });
      for (const r of a.rows.filter((x) => x.mustMatch && x.sentAs == null)) checks.push({ code: "value_refused", level: "ask", message: `${a.account} does not take ${r.field} "${r.value}".${r.options?.length ? ` It takes: ${r.options.slice(0, 80).join(", ")}${r.options.length > 80 ? "..." : ""}.` : ""}` });
    }
  else checks.push(...before);
  set(row.id, { checks: JSON.stringify(checks), version });
  return { checks, version, shops };
}

/** Each colour's main picture must show that colour alone on pure white. Which colours have none of their own, and whose is not on white. */
async function colourMains(p: { colour_photos?: string | null }, kids: ReturnType<typeof listVariants>) {
  const map = parseColourPhotos(p.colour_photos);
  const sku = skuPhotosByColour(kids);
  const colours = [...new Set(kids.map((k) => colourOf(k.options)).filter(Boolean))];
  const main = Object.fromEntries(colours.map((c) => [c, (Array.isArray(map[c]) ? map[c][0] : map[c]) || sku[c] || ""]));
  const own = colours.filter((c) => main[c] && !colours.some((d) => d !== c && main[d] === main[c]));
  const white = await Promise.all(own.map((c) => onWhite(imagePath(main[c] as string)).catch(() => true)));
  return { without: colours.length > 1 ? colours.filter((c) => !own.includes(c)) : [], notWhite: own.filter((_, i) => !white[i]) };
}

/** Whether a picture's background is white: nearly all of its outer edge is (a sleeve or hem may touch it). */
async function onWhite(file: string) {
  const n = 200;
  const px = await sharp(file).rotate().flatten({ background: "#ffffff" }).resize(n, n, { fit: "fill" }).removeAlpha().toColourspace("srgb").raw().toBuffer();
  let edge = 0, white = 0;
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      if (x > 1 && x < n - 2 && y > 1 && y < n - 2) continue;
      const k = (y * n + x) * 3;
      edge++;
      if (Math.min(px[k], px[k + 1], px[k + 2]) >= 248) white++;
    }
  return white / edge >= 0.85;
}

/** How many of these photos are no longer on disk. */
async function photosGone(names: string[]) {
  const ok = await Promise.all([...new Set(names)].map((n) => sharp(imagePath(n)).metadata().then(() => true, () => false)));
  return ok.filter((x) => !x).length;
}

// ---------- What Claude sees ----------

function shopStates(productId: number) {
  const t = getTargets(productId);
  return claudeShops().filter((a) => t[a.id]).map((a) => {
    const x = t[a.id];
    const state = x.publishing ? "publishing" : x.status === "listed" ? "live" : x.status === "error" || x.error ? "failed" : x.queued ? "waiting" : "draft";
    return { shop: shopName(a), state, error: x.error, listing: x.external_id };
  });
}

/** A short line for a list. */
export function summary(row: Row) {
  // ListFlow restarted while it was being written: say so instead of waiting for ever.
  if (row.state === "working" && !jobs.active.has(row.id)) {
    set(row.id, { state: "failed", step: "", error: "ListFlow restarted while this was being written. Remove it and add it again." });
    row = rowOf(row.id)!;
  }
  const p = row.product_id ? getProduct(row.product_id) : null;
  const checks = row.checks ? (JSON.parse(row.checks) as Check[]) : [];
  return {
    id: row.id, ref: row.ref, state: row.state, step: row.step || undefined, error: row.error ?? undefined,
    title: p?.master?.product_name ?? p?.title ?? undefined, sku: p?.sku, listflow_page: p ? `/products/${p.id}` : undefined,
    stops: checks.filter((c) => c.level === "stop").length, asks: checks.filter((c) => c.level === "ask").length,
    shops: p ? shopStates(p.id) : [],
  };
}

export const listImports = () => (db().prepare(`SELECT * FROM claude_imports ORDER BY id`).all() as Row[]).map(summary);

export const importRow = (id: number) => need(id);

function need(id: number): Row {
  const row = Number.isInteger(id) ? rowOf(id) : undefined;
  if (!row) throw new ImportError("There is no such product.", 404);
  return row;
}

/** The brand buyers see on a listing: its Brand detail (item specifics), else the one the shop's settings give. */
function brandOf(i: Awaited<ReturnType<typeof previewInput>>): string | null {
  const details = [i.listing.item_specifics, i.listing.attributes].flatMap((x) => (Array.isArray(x) ? (x as { name?: string; value?: string }[]) : []));
  const written = details.find((x) => x.name?.toLowerCase() === "brand")?.value;
  return String(i.extra.Brand || written || "").trim() || null;
}

async function brandsNow(productId: number): Promise<Record<string, string | null>> {
  const targets = getTargets(productId);
  const out: Record<string, string | null> = {};
  for (const a of claudeShops().filter((x) => targets[x.id])) out[shopName(a)] = await previewInput(productId, a.id).then(brandOf, () => null);
  return out;
}

/** Everything about one product, checked again now. `askShops` also asks eBay and Amazon again whether they take its details. */
export async function describe(id: number, askShops = false) {
  const row = need(id);
  const s = summary(row);
  if (s.state !== "ready" || !row.product_id) return s;
  const { checks, version, shops } = await check(row, askShops);
  const kids = listVariants(row.product_id);
  return {
    ...summary(rowOf(id)!),
    version, checks,
    // The brand each shop sends now, also where the product is live already.
    brands: await brandsNow(row.product_id),
    choices: kids.length, sizes_and_colours: kids.map((k) => `${Object.values(k.options).join(" / ")} (${k.sku}), stock ${listedQty(k)}`),
    to_publish: shops.map((x) => ({ shop: x.shop, title: x.title, brand: x.brand, price: x.price, photos: x.photoUrls, colour_photos: x.colourPhotos, profit: x.profit ?? undefined, text: x.written.slice(0, 6000) })),
  };
}

/** Removes a draft that never reached a shop, so its folder can be corrected and added again. */
export function discard(id: number, who: ClaudeCaller) {
  const row = need(id);
  if (jobs.active.has(id)) throw new ImportError("It is still being written. Wait for it to finish.", 409);
  if (jobs.publishing.has(id)) throw new ImportError("It is being published.", 409);
  if (row.product_id) {
    const used = db().prepare(`SELECT 1 FROM listing_targets WHERE product_id = ? AND (status IN ('listed','error') OR external_id IS NOT NULL OR publishing_at IS NOT NULL OR queued = 1)`).get(row.product_id);
    const sold = db().prepare(`SELECT 1 FROM order_items WHERE product_id = ? OR product_id IN (SELECT id FROM products WHERE parent_id = ?)`).get(row.product_id, row.product_id);
    if (used || sold) throw new ImportError("It has been sent to a shop, so it can only be removed in ListFlow.", 409);
  }
  db().transaction(() => {
    db().prepare(`DELETE FROM claude_imports WHERE id = ?`).run(id);
    if (row.product_id) db().prepare(`DELETE FROM products WHERE id = ?`).run(row.product_id);
  })();
  addAudit("claude_discarded", who.user, row.ref, "", { page: "/api/claude" });
  return { removed: row.ref };
}

// ---------- Publishing ----------

/**
 * Sends one checked product to the shops named, and to no others: the rest keep their listing here for later.
 * `version` is the one that was looked at, and `accepted` names the "ask" checks the seller said yes to.
 * Anything else and nothing is sent.
 */
export async function publish(id: number, version: string, names: string[], accepted: string[], who: ClaudeCaller) {
  if (!who.publish) throw new ImportError("This key can add drafts only. An admin can turn publishing on in Settings → Claude.", 403);
  const row = need(id);
  if (summary(row).state !== "ready" || !row.product_id) throw new ImportError("This product is not ready.", 409, { product: summary(rowOf(id)!) });
  if (jobs.publishing.has(id)) throw new ImportError("It is being published already.", 409);
  jobs.publishing.add(id);
  try {
    const now = await check(row, false);
    if (Object.values(getTargets(row.product_id)).some((t) => t.publishing)) throw new ImportError("It is being published already.", 409);
    if (!now.shops.length && !now.checks.some((c) => c.level === "stop")) throw new ImportError("It is live on every shop already.", 409);
    const stops = now.checks.filter((c) => c.level === "stop");
    if (stops.length) throw new ImportError("Not published: these must be put right first.", 409, { checks: stops });
    if (version !== now.version) throw new ImportError("Not published: the listing changed since it was looked at. Look at it again.", 409, { version_now: now.version });
    const open = now.checks.filter((c) => c.level === "ask" && !accepted.includes(c.code));
    if (open.length) throw new ImportError("Not published: the seller has not said yes to these.", 409, { checks: open });
    const unknown = names.filter((n) => !now.shops.some((s) => s.shop === n));
    if (unknown.length) throw new ImportError(`Not published: ${unknown.join(", ")} is not a shop this product is waiting to go to. It can go to: ${now.shops.map((s) => s.shop).join(", ")}.`);
    const to = now.shops.filter((s) => names.includes(s.shop));
    const later = now.shops.filter((s) => !names.includes(s.shop));
    const p = getProduct(row.product_id)!;
    // Left out of the shops' automatic backlog publishing too, until the product is published there by name.
    for (const s of later) skipBacklog(s.accountId, [p.id]);
    for (const s of to) unskipBacklog(s.accountId, [p.id]);
    if (p.sku_ok === 0) approveSkus(p.id, p.sku, {});
    const ok = db().prepare(`UPDATE listings SET status = 'approved', updated_at = datetime('now') WHERE product_id = ? AND channel = ? AND status != 'approved'`);
    for (const k of new Set(to.map((s) => s.channelKey))) ok.run(p.id, k);
    const n = startPublishTo(p.id, to.map((s) => s.accountId));
    addAudit("claude_published", who.user, `${row.ref} (${p.sku})`, "", { page: "/api/claude", request: accepted.length ? `Accepted: ${accepted.join(", ")}` : "", result: to.map((s) => `${s.shop} £${s.price?.toFixed(2)}`).join("; ") + (later.length ? `. Kept for later: ${later.map((s) => s.shop).join(", ")}` : "") });
    return { publishing_to: n, kept_for_later: later.map((s) => s.shop), product: summary(rowOf(id)!) };
  } finally {
    jobs.publishing.delete(id);
  }
}
