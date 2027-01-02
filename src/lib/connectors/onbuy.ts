import { api, ApiError, type Dispatched, type OpenOrder, readCreds, saveCreds, type PublishInput, type PublishResult } from "./common";
import { db } from "../db";
import { cleanBarcode } from "../barcode";
import type { NormalOrder } from "../orders";

// OnBuy (OnCommerce) API v2, for the seller's own account.
// The live consumer key and secret key are typed on the account's page and stored encrypted.
// They are swapped for an access token that lasts 15 minutes and works only from this server's address.

const API = "https://api.onbuy.com/v2";
const SITE = 2000; // OnBuy UK
const MAX_SKUS = 1000; // per stock and price call

type Keys = { consumer_key: string; secret_key: string };

const text = (v: unknown) => String(v ?? "").trim();

/** OnBuy's own words for an error, wherever it puts them. */
function reason(body: unknown): string {
  if (typeof body === "string") return body.replace(/<[^>]+>/g, " ").trim().slice(0, 300);
  if (Array.isArray(body)) return body.map(reason).filter(Boolean).join("; ").slice(0, 600);
  if (!body || typeof body !== "object") return "";
  const b = body as Record<string, unknown>;
  for (const k of ["error_message", "message", "error", "errors", "error_messages", "messages"]) {
    const r = reason(b[k]);
    if (r) return r;
  }
  return Object.values(b).filter((v) => typeof v === "string" || (v && typeof v === "object")).map(reason).filter(Boolean).join("; ").slice(0, 600);
}

const tokens = new Map<number, { key: string; token: string; until: number }>();

async function newToken(k: Keys): Promise<{ token: string; until: number }> {
  const form = new FormData();
  form.set("secret_key", k.secret_key);
  form.set("consumer_key", k.consumer_key);
  let r: { access_token?: string; expires_at?: number | string };
  try {
    r = await api(`${API}/auth/request-token`, { method: "POST", body: form });
  } catch (e) {
    if (e instanceof ApiError && [400, 401, 403].includes(e.status ?? 0)) throw new Error("OnBuy did not accept these keys. Copy the Live consumer key and secret key again from the OnBuy API page.");
    throw plain(e);
  }
  if (!r?.access_token) throw new Error("OnBuy did not give an access token. Try again in a few minutes.");
  const ends = Number(r.expires_at) * 1000;
  // A minute early, and never longer than the 15 minutes OnBuy promises.
  return { token: r.access_token, until: Math.min(ends > Date.now() ? ends : Infinity, Date.now() + 15 * 60_000) - 60_000 };
}

function plain(e: unknown): Error {
  if (!(e instanceof ApiError)) return e instanceof Error ? e : new Error(String(e));
  if (e.status === 429) return new Error("OnBuy: too many requests this hour. ListFlow tries again by itself.");
  if (e.status === 401) return new Error("OnBuy did not accept this account's keys. Enter the Live keys again on the account's page.");
  return new Error(`OnBuy: ${reason(e.body) || e.message}`);
}

async function call<T>(accountId: number, method: string, path: string, body?: unknown): Promise<T> {
  const c = readCreds(accountId);
  if (!c.consumer_key || !c.secret_key) throw new Error("This OnBuy account is not connected. Enter its keys on the account's page.");
  const keys = { consumer_key: String(c.consumer_key), secret_key: String(c.secret_key) };
  const id = `${keys.consumer_key}|${keys.secret_key}`;
  for (let attempt = 0; ; attempt++) {
    let t = tokens.get(accountId);
    if (!t || t.key !== id || t.until < Date.now()) {
      t = { key: id, ...(await newToken(keys)) };
      tokens.set(accountId, t);
    }
    try {
      return await api<T>(`${API}${path}`, { method, headers: { authorization: t.token }, ...(body === undefined ? {} : { json: body }) });
    } catch (e) {
      // The token ran out early, or was made from another address: one new one.
      if (e instanceof ApiError && e.status === 401 && attempt === 0) {
        tokens.delete(accountId);
        continue;
      }
      throw plain(e);
    }
  }
}

const query = (q: [string, string | number][]) => `?${new URLSearchParams([["site_id", String(SITE)], ...q.map(([k, v]) => [k, String(v)])])}`;

// ---------- Connecting ----------

/** Checks the typed keys with OnBuy, then saves them. Boxes left empty keep what is saved. */
export async function onbuySaveKeys(accountId: number, typed: Partial<Keys>) {
  const c = readCreds(accountId);
  const pick = (k: keyof Keys) => text(typed[k]) || text(c[k]);
  const keys: Keys = { consumer_key: pick("consumer_key"), secret_key: pick("secret_key") };
  if (!keys.consumer_key || !keys.secret_key) throw new Error("Enter the Live consumer key and the Live secret key.");
  const t = await newToken(keys);
  // A token alone does not show that the keys may read the account.
  try {
    await api(`${API}/orders${query([["filter[status]", "awaiting_dispatch"], ["limit", 1]])}`, { headers: { authorization: t.token } });
  } catch (e) {
    throw plain(e);
  }
  saveCreds(accountId, { ...keys, region: "UK" });
  tokens.delete(accountId);
}

// ---------- What is kept for a listing (listing_targets.offer_id) ----------

type Kept = {
  /** Prices last sent, by SKU. */
  prices: Record<string, number>;
  /** A new product: its price still has to go out with the stock, which is what puts it on sale. */
  activate?: boolean;
  /** Text and photo changes OnBuy is still working through. */
  queues?: string[];
  /** What the text and photos were, so that a price change does not send them again. */
  content?: string;
};

function readKept(raw: string | null | undefined): Kept {
  try {
    const k = raw ? (JSON.parse(raw) as Kept) : null;
    return k?.prices ? k : { prices: {} };
  } catch {
    return { prices: {} };
  }
}

const QUEUE = "queue:";
/** OnBuy is still making the product: there is no product code yet, only the number of its place in the queue. */
export const onbuyWaiting = (externalId: string | null | undefined) => !!externalId?.startsWith(QUEUE);

// ---------- Publishing ----------

type Item = { sku: string; quantity: number; price: number | null; options: Record<string, string>; ean?: string | null; imageUrls: string[] };

/** OnBuy groups variations only under these eight names. */
const FIELDS: [string, RegExp][] = [
  ["Colour", /colou?r|shade/i],
  ["Pack Quantity", /pack|quantity|\bqty\b|set of|multi/i],
  ["Length", /length|inseam|inside leg/i],
  ["Width", /width/i],
  ["Capacity", /capacity|volume|storage/i],
  ["Material", /material|fabric/i],
  ["Size", /size|waist|chest|\bage\b/i],
  ["Style", /style|pattern|design|type|model|fit/i],
];

/** Which OnBuy name each of our variation names goes under. */
export function onbuyFields(names: string[]): Record<string, string> {
  if (names.length > 2) throw new Error(`OnBuy takes two kinds of variation at most, and this product has ${names.length} (${names.join(", ")}).`);
  const out: Record<string, string> = {};
  for (const n of names) {
    const used = Object.values(out);
    const hit = FIELDS.find(([f, re]) => re.test(n) && !used.includes(f))?.[0] ?? (used.includes("Style") ? null : "Style");
    if (!hit) throw new Error(`OnBuy has no place for the variation "${n}" next to "${Object.keys(out)[0]}". It takes ${FIELDS.map(([f]) => f).join(", ")}: rename one of them.`);
    out[n] = hit;
  }
  return out;
}

function condition(v: unknown): "new" | "refurbished" {
  const c = text(v);
  if (/refurb/i.test(c)) return "refurbished";
  if (/used|second.?hand/i.test(c)) throw new Error("OnBuy sells only new and refurbished items, so a used item cannot be listed there.");
  return "new";
}

async function deliveryTemplate(accountId: number, name: string): Promise<number | null> {
  if (!name) return null; // the account's default on OnBuy
  const r = await call<{ results?: { template_name?: string; seller_delivery_template_id?: number }[] }>(accountId, "GET", `/sellers/deliveries${query([["limit", 1000]])}`);
  const all = r?.results ?? [];
  const hit = all.find((d) => text(d.template_name).toLowerCase() === name.toLowerCase());
  if (hit?.seller_delivery_template_id) return Number(hit.seller_delivery_template_id);
  const names = [...new Set(all.map((d) => text(d.template_name)).filter(Boolean))];
  throw new Error(`OnBuy has no delivery template called "${name}".${names.length ? ` Yours are: ${names.join(", ")}.` : ""} Correct "Postage policy or service" on this account, or empty it to use OnBuy's default.`);
}

type Row = { sku: string; opc?: string; stock?: number | string; price?: string };

/** The account's own listings with these SKUs. */
async function findListings(accountId: number, skus: string[]): Promise<Map<string, Row>> {
  const out = new Map<string, Row>();
  const ask = async (list: string[]) => {
    const r = await call<{ results?: Row[] }>(accountId, "GET", `/listings${query([...list.map((s) => ["filter[sku]", s] as [string, string]), ["limit", 50]])}`);
    let n = 0;
    for (const x of r?.results ?? []) if (list.includes(x.sku)) out.set(x.sku, x), n++;
    return n;
  };
  for (let i = 0; i < skus.length; i += 25) {
    const part = skus.slice(i, i + 25);
    const n = await ask(part);
    // Only one answer to several SKUs may mean that OnBuy looked at just one of them.
    if (n === 1 && part.length > 1) for (const s of part) if (!out.has(s)) await ask([s]);
  }
  return out;
}

function words(p: PublishInput) {
  const bullets = (Array.isArray(p.listing.bullet_points) ? p.listing.bullet_points : []).map(text).filter(Boolean);
  const data = new Map<string, string>();
  const specs = p.master?.specifications as { name?: string; value?: string }[] | undefined;
  for (const s of Array.isArray(specs) ? specs : []) if (text(s.name) && text(s.value) && !/weight|brand/i.test(text(s.name))) data.set(text(s.name), text(s.value));
  if (text(p.basics?.material)) data.set("Material", text(p.basics?.material));
  if (text(p.basics?.care)) data.set("Care Instructions", text(p.basics?.care));
  if (text(p.basics?.origin)) data.set("Country of Origin", text(p.basics?.origin));
  const title = text(p.listing.title);
  return {
    description: text(p.listing.description) || title,
    ...(bullets.length ? { summary_points: bullets.slice(0, 5) } : {}),
    ...(data.size ? { product_data: [...data].map(([label, value]) => ({ label, value, group: "Details" })) } : {}),
  };
}

const photos = (urls: string[]) => ({ default_image: urls[0], ...(urls.length > 1 ? { additional_images: urls.slice(1, 10) } : {}) });

type Made = { success?: boolean; queue_id?: string; uid?: string; error?: unknown; message?: unknown; data?: { existing_opc?: string } | null };

export async function onbuyPublish(p: PublishInput): Promise<PublishResult> {
  let items: Item[] = p.variants?.length
    ? p.variants.map((v) => ({ ...v, imageUrls: v.imageUrls?.length ? v.imageUrls : p.imageUrls }))
    : [{ sku: p.sku, quantity: p.quantity, price: p.price, options: {}, ean: p.ean, imageUrls: p.imageUrls }];
  const prices: Record<string, number> = {};
  for (const v of items) {
    const price = v.price ?? p.price;
    if (price == null || !(price > 0)) throw new Error(`Set a selling price for ${v.sku} first.`);
    prices[v.sku] = Math.round(price * 100) / 100;
  }
  const kept = readKept(p.offerId);
  const title = text(p.listing.title).slice(0, 150);
  const content = JSON.stringify([title, words(p), items.filter((i) => cleanBarcode(i.ean)).map((i) => [i.sku, i.imageUrls])]);
  let opc = p.externalId ?? null;
  if (onbuyWaiting(opc)) {
    const q = (await readQueues(p.accountId, [opc!.slice(QUEUE.length)]))[0];
    // Only the price changed: it is kept, and goes out when the product is ready.
    if (q?.status === "pending" && kept.content === content) return { externalId: opc!, offerId: JSON.stringify({ ...kept, prices }) };
    if (!q || q.status === "pending") throw new Error("OnBuy is still making this product, usually within 30 minutes. Publish again after that to send changes.");
    opc = q.status === "success" ? q.opc ?? null : null;
  }
  const there = await findListings(p.accountId, items.map((i) => i.sku));
  // A size or colour added to a live product waits for its barcode; the others are updated as usual.
  if (there.size) items = items.filter((i) => there.has(i.sku) || cleanBarcode(i.ean));
  if (items.every((i) => there.has(i.sku))) return update(p, items, prices, there, kept, { opc, title, content });
  return create(p, items, prices, title, content);
}

/** A new product, or one with new variations: OnBuy keeps those it has and adds the rest to the same group. */
async function create(p: PublishInput, items: Item[], prices: Record<string, number>, title: string, content: string): Promise<PublishResult> {
  if (!title) throw new Error("This listing has no title.");
  if (!p.imageUrls.length && !items.every((i) => i.imageUrls.length)) throw new Error("OnBuy needs at least one photo.");
  const category = Number(p.category?.marketplace);
  if (!category) throw new Error("This product's category has no OnBuy category yet. Link one on the Categories page, then publish again.");
  const wrong = items.filter((i) => text(i.ean) && !cleanBarcode(i.ean));
  if (wrong.length) throw new Error(`The barcode of ${wrong.map((i) => i.sku).join(", ")} is not a correct EAN. Check its digits.`);
  const noCode = items.filter((i) => !text(i.ean)).map((i) => i.sku);
  const cond = condition(p.extra.Condition);
  const template = await deliveryTemplate(p.accountId, text(p.extra["Postage policy"]));
  const days = text(p.extra["Dispatch days"]);
  const listing = (i: Item) => ({
    [cond]: {
      sku: i.sku,
      ...(p.variants?.length ? { group_sku: p.sku } : {}),
      price: prices[i.sku],
      stock: Math.max(0, i.quantity),
      ...(/^\d+$/.test(days) ? { handling_time: Number(days) } : {}),
      ...(template ? { delivery_template_id: template } : {}),
    },
  });
  const codes = (i: Item) => (cleanBarcode(i.ean) ? { product_codes: [cleanBarcode(i.ean)] } : {});
  const product: Record<string, unknown> = {
    uid: p.sku,
    category_id: category,
    published: 1,
    product_name: title,
    brand_name: text(p.extra.Brand) || "Unbranded",
    ...words(p),
    ...photos(p.imageUrls.length ? p.imageUrls : items[0].imageUrls),
  };
  if (p.variants?.length) {
    const names = [...new Set(items.flatMap((i) => Object.keys(i.options)))];
    const field = onbuyFields(names);
    names.forEach((n, x) => (product[`variant_${x + 1}`] = { name: field[n] }));
    product.variants = items.map((i) => {
      const gap = names.find((n) => !text(i.options[n]));
      if (gap) throw new Error(`${i.sku} has no ${gap}. OnBuy needs it on every variation.`);
      return { ...codes(i), ...Object.fromEntries(names.map((n, x) => [`variant_${x + 1}`, { name: i.options[n] }])), listings: listing(i), ...photos(i.imageUrls) };
    });
  } else Object.assign(product, codes(items[0]), { listings: listing(items[0]) });

  let made: Made | undefined;
  try {
    const r = await call<{ results?: Made[] } & Made>(p.accountId, "POST", "/products", { site_id: SITE, products: [product] });
    made = r?.results?.[0] ?? r;
  } catch (e) {
    throw withCodes(e instanceof Error ? e.message : String(e), noCode);
  }
  const keep: Kept = { prices, activate: true, content };
  if (made?.success && made.queue_id) return { externalId: QUEUE + made.queue_id, offerId: JSON.stringify(keep) };
  // The same barcode is already in OnBuy's catalogue: our offer goes on that product.
  const existing = made?.data?.existing_opc;
  if (existing && !p.variants?.length) {
    const l = { opc: existing, condition: cond, ...listing(items[0])[cond] };
    const r = await call<{ results?: Made[] }>(p.accountId, "POST", "/listings", { site_id: SITE, listings: [l] });
    const one = r?.results?.[0];
    if (!one?.success) throw new Error(`OnBuy: ${reason(one) || "the offer was not added to the product already in its catalogue"}`);
    return { externalId: existing, offerId: JSON.stringify({ prices, content }) };
  }
  throw withCodes(`OnBuy: ${reason(made) || "the product was not accepted"}`, noCode);
}

function withCodes(message: string, noCode: string[]) {
  const about = /product.?code|barcode|\bean\b|gtin/i.test(message);
  return new Error(about && noCode.length ? `${message}. No barcode (EAN) is saved for ${noCode.slice(0, 8).join(", ")}${noCode.length > 8 ? ` and ${noCode.length - 8} more` : ""}.` : message);
}

/** Already on OnBuy: its price and stock, then its text and photos if those changed. */
async function update(p: PublishInput, items: Item[], prices: Record<string, number>, there: Map<string, Row>, kept: Kept, now: { opc: string | null; title: string; content: string }): Promise<PublishResult> {
  const bad = await sendListings(p.accountId, items.map((i) => ({ sku: i.sku, price: prices[i.sku], stock: Math.max(0, i.quantity) })));
  if (bad.size) throw new Error(`OnBuy: ${[...bad].map(([s, why]) => `${s}: ${why}`).join("; ")}`);
  const externalId = now.opc ?? there.get(items[0].sku)?.opc ?? p.sku;
  const done: Kept = { prices, content: now.content, queues: kept.queues };
  if (kept.content !== now.content) {
    // One entry for each OnBuy product. A variation keeps the name OnBuy gave it.
    const byOpc = new Map<string, Item>();
    for (const i of items) if (there.get(i.sku)?.opc && !byOpc.has(there.get(i.sku)!.opc!)) byOpc.set(there.get(i.sku)!.opc!, i);
    const products = [...byOpc].map(([opc, i]) => ({ uid: i.sku, opc, ...(p.variants?.length ? {} : { product_name: now.title }), ...words(p), ...(i.imageUrls.length ? photos(i.imageUrls) : {}) }));
    if (products.length) {
      const r = await call<{ results?: Made[] } & Made>(p.accountId, "PUT", "/products", { site_id: SITE, products });
      const rows = r?.results ?? (r ? [r] : []);
      const no = rows.filter((x) => x.success === false);
      if (no.length) throw new Error(`OnBuy has the new price and stock, but did not take the text and photos: ${[...new Set(no.map(reason))].join("; ")}`);
      done.queues = rows.map((x) => x.queue_id).filter((q): q is string => !!q);
    }
  }
  return { externalId, offerId: JSON.stringify(done) };
}

// ---------- Stock and price ----------

/** Sends stock (and price) by SKU. Returns the SKUs OnBuy refused, with why. */
async function sendListings(accountId: number, rows: { sku: string; stock: number; price?: number }[]): Promise<Map<string, string>> {
  const bad = new Map<string, string>();
  for (let i = 0; i < rows.length; i += MAX_SKUS) {
    const r = await call<{ success?: boolean; results?: { sku: string; error?: unknown }[] }>(accountId, "PUT", "/listings/by-sku", { site_id: SITE, listings: rows.slice(i, i + MAX_SKUS) });
    if (r?.success === false && !r.results?.length) throw new Error(`OnBuy: ${reason(r) || "stock and price not accepted"}`);
    for (const x of r?.results ?? []) if (x.error) bad.set(x.sku, reason(x.error) || "not accepted");
  }
  return bad;
}

type StockItem = { sku: string; quantity: number; externalId: string; /** Still waiting for its barcode, so OnBuy may not have it yet. */ noBarcode?: boolean };

/** failed: the products to send again next time; problems: what to tell the user about them. */
export async function onbuyUpdateStock(accountId: number, items: StockItem[]): Promise<{ failed: Set<string>; problems: string[] }> {
  const failed = new Set<string>();
  const problems: string[] = [];
  const target = db().prepare(`SELECT product_id, offer_id, published_at > datetime('now', '-3 hours') AS fresh FROM listing_targets WHERE account_id = ? AND external_id = ?`);
  const seen = new Map<string, { product_id: number; kept: Kept; fresh: boolean }>();
  for (const id of new Set(items.map((i) => i.externalId))) {
    const t = target.get(accountId, id) as { product_id: number; offer_id: string | null; fresh: number } | undefined;
    if (t) seen.set(id, { product_id: t.product_id, kept: readKept(t.offer_id), fresh: !!t.fresh });
  }
  const rows: { sku: string; stock: number; price?: number }[] = [];
  const owner = new Map<string, string>();
  for (const i of items) {
    // Still being made: nothing to update yet, and no warning.
    if (onbuyWaiting(i.externalId)) {
      failed.add(i.externalId);
      continue;
    }
    const k = seen.get(i.externalId)?.kept;
    owner.set(i.sku, i.externalId);
    // OnBuy makes a new listing with no price and no stock. Sending both is what puts it on sale.
    rows.push({ sku: i.sku, stock: Math.max(0, i.quantity), ...(k?.activate && k.prices[i.sku] ? { price: k.prices[i.sku] } : {}) });
  }
  if (!rows.length) return { failed, problems };
  const bad = await sendListings(accountId, rows);
  const waiting = new Set(items.filter((i) => i.noBarcode).map((i) => i.sku));
  for (const [sku, why] of bad) {
    if (waiting.has(sku) && /not exist|not found/i.test(why)) continue;
    const id = owner.get(sku) ?? "";
    failed.add(id);
    // Just made: its listing can take a little longer to appear.
    if (!(seen.get(id)?.fresh && seen.get(id)?.kept.activate && /not exist|not found/i.test(why))) problems.push(`${sku}: ${why}`);
  }
  const save = db().prepare(`UPDATE listing_targets SET offer_id = ? WHERE product_id = ? AND account_id = ?`);
  for (const [id, t] of seen) if (t.kept.activate && !onbuyWaiting(id) && !failed.has(id)) save.run(JSON.stringify({ ...t.kept, activate: undefined }), t.product_id, accountId);
  return { failed, problems };
}

// ---------- The queue ----------

type Queue = { queue_id: string; status: string; opc?: string; error_message?: unknown; warning_messages?: string[] };

async function readQueues(accountId: number, ids: string[]): Promise<Queue[]> {
  const out: Queue[] = [];
  for (let i = 0; i < ids.length; i += 50) {
    const r = await call<{ results?: Queue[] }>(accountId, "GET", `/queues${query([["filter[queue_ids]", ids.slice(i, i + 50).join(",")], ["limit", 100]])}`);
    out.push(...(r?.results ?? []).map((q) => ({ ...q, status: text(q.status).toLowerCase() })));
  }
  return out;
}

const queueReason = (q: Queue) => {
  const { queue_id: _id, status: _status, opc: _opc, ...rest } = q as Queue & Record<string, unknown>;
  return reason(rest.error_message ?? rest.warning_messages ?? rest);
};

/** Follows new products and text changes through OnBuy's queue. A new one is then put on sale by the stock update that follows. */
export async function onbuyCheckNew(accountId: number) {
  const rows = db()
    .prepare(`SELECT product_id, external_id, offer_id FROM listing_targets WHERE account_id = ? AND status = 'listed' AND (external_id LIKE '${QUEUE}%' OR offer_id LIKE '%"queues":["%')`)
    .all(accountId) as { product_id: number; external_id: string; offer_id: string | null }[];
  if (!rows.length) return;
  const idsOf = (r: (typeof rows)[number]) => (onbuyWaiting(r.external_id) ? [r.external_id.slice(QUEUE.length)] : readKept(r.offer_id).queues ?? []);
  const state = new Map((await readQueues(accountId, rows.flatMap(idsOf))).map((q) => [q.queue_id, q]));
  for (const r of rows) {
    const qs = idsOf(r).map((id) => state.get(id));
    const failed = qs.filter((q): q is Queue => q?.status === "failed");
    // external_id is checked again, in case the product was published anew in the meantime.
    const at = [r.product_id, accountId, r.external_id] as const;
    if (onbuyWaiting(r.external_id)) {
      const q = qs[0];
      if (q?.status === "success" && q.opc) {
        const warn = q.warning_messages?.length ? `OnBuy: ${q.warning_messages.join("; ")}` : null;
        db().prepare(`UPDATE listing_targets SET external_id = ?, pushed_qty = NULL, pushed_sig = NULL, error = ? WHERE product_id = ? AND account_id = ? AND external_id = ?`).run(q.opc, warn, ...at);
      } else if (failed.length) {
        const kept = readKept(r.offer_id);
        const noCode = Object.keys(kept.prices).length
          ? (db().prepare(`SELECT sku FROM products p WHERE (p.id = ? OR p.parent_id = ?) AND COALESCE(p.ean, '') = '' AND p.onbuy_ean IS NULL AND NOT EXISTS (SELECT 1 FROM products c WHERE c.parent_id = p.id)`).all(r.product_id, r.product_id) as { sku: string }[]).map((x) => x.sku)
          : [];
        const why = withCodes(`OnBuy could not make this product: ${queueReason(failed[0]) || "no reason given"}`, noCode).message;
        db().prepare(`UPDATE listing_targets SET status = 'error', external_id = NULL, error = ? WHERE product_id = ? AND account_id = ? AND external_id = ?`).run(why, ...at);
      }
      continue;
    }
    if (qs.some((q) => q?.status === "pending")) continue;
    const why = failed.length ? `OnBuy did not take the new text or photos: ${[...new Set(failed.map(queueReason))].join("; ") || "no reason given"}` : null;
    const kept = readKept(r.offer_id);
    db()
      .prepare(`UPDATE listing_targets SET offer_id = ?, error = COALESCE(?, error) WHERE product_id = ? AND account_id = ? AND external_id = ? AND offer_id IS ?`)
      .run(JSON.stringify({ ...kept, queues: undefined, ...(why ? { content: undefined } : {}) }), why, ...at, r.offer_id);
  }
}

// ---------- Orders ----------

type OnbuyOrder = {
  order_id: string;
  date?: string;
  price_total?: string;
  delivery_service?: string;
  buyer?: { name?: string; email?: string; phone?: string };
  delivery_address?: Partial<Record<"name" | "line_1" | "line_2" | "line_3" | "town" | "county" | "postcode" | "country" | "country_code", string | null>>;
  products?: { onbuy_internal_reference?: string; name?: string; sku?: string; quantity?: string | number; unit_price?: string; opc?: string; image_urls?: Record<string, string> }[];
};

const money = (v: unknown) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
/** OnBuy gives UTC times without saying so. */
const utc = (d: string | undefined) => (d && /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(d) ? `${d.replace(" ", "T")}Z` : d || new Date().toISOString());

/** Every order waiting to be sent that is not in ListFlow yet. Found by state, not by date, so none is missed after a long stop. */
export async function onbuyFetchOrders(accountId: number): Promise<NormalOrder[]> {
  const seen = db().prepare(`SELECT 1 FROM orders o LEFT JOIN accounts a ON a.id = o.account_id WHERE o.order_ref = ? AND (a.channel = 'onbuy' OR o.account_id IS NULL) LIMIT 1`);
  const found = new Map<string, OnbuyOrder>();
  const size = 50;
  let offset = 0;
  for (let page = 0; page < 40; page++) {
    const r = await call<{ results?: OnbuyOrder[]; metadata?: { total_rows?: number | string } }>(accountId, "GET", `/orders${query([["filter[status]", "awaiting_dispatch"], ["sort[created]", "asc"], ["limit", size], ["offset", offset]])}`);
    const rows = r?.results ?? [];
    for (const o of rows) if (!seen.get(o.order_id)) found.set(o.order_id, o);
    offset += rows.length;
    const total = Number(r?.metadata?.total_rows);
    if (!rows.length || (Number.isFinite(total) ? offset >= total : rows.length < size)) break;
  }
  return [...found.values()].map((o) => {
    const a = o.delivery_address ?? {};
    return {
      order_ref: o.order_id,
      order_date: utc(o.date),
      buyer_name: a.name || o.buyer?.name,
      address1: a.line_1,
      address2: a.line_2,
      address3: a.line_3,
      city: a.town,
      county: a.county,
      postcode: a.postcode,
      country: a.country_code || a.country || "GB",
      phone: o.buyer?.phone,
      email: o.buyer?.email,
      shipping_service: o.delivery_service,
      total: money(o.price_total),
      items: (o.products ?? []).filter((l) => Number(l.quantity) > 0).map((l) => ({
        sku: l.sku,
        title: l.name,
        qty: Number(l.quantity),
        price: money(l.unit_price),
        external_line_id: l.onbuy_internal_reference,
        item_ref: l.opc,
        image_url: [l.image_urls?.large, l.image_urls?.small, l.image_urls?.thumb].find((u) => u?.startsWith("http")) ?? null,
      })),
    };
  });
}

// ---------- Dispatched on the marketplace itself ----------

/**
 * Which of these orders OnBuy already shows as dispatched. OnBuy gives its orders by state, so only the ones no longer
 * waiting there are looked at one by one, a few each time. Its answers do not say where a tracking number is kept, so none is copied.
 */
export async function onbuyDispatched(accountId: number, orders: OpenOrder[]): Promise<Dispatched[]> {
  const waiting = new Set<string>();
  const size = 50;
  for (let page = 0; page < 40; page++) {
    const r = await call<{ results?: OnbuyOrder[] }>(accountId, "GET", `/orders${query([["filter[status]", "awaiting_dispatch"], ["sort[created]", "asc"], ["limit", size], ["offset", page * size]])}`);
    for (const o of r?.results ?? []) waiting.add(o.order_id);
    if ((r?.results?.length ?? 0) < size) break;
  }
  const out: Dispatched[] = [];
  for (const o of orders.filter((x) => !waiting.has(x.order_ref)).slice(0, 25)) {
    try {
      const r = await call<{ results?: { status?: string } }>(accountId, "GET", `/orders/${encodeURIComponent(o.order_ref)}${query([])}`);
      const st = r?.results?.status?.trim() ?? "";
      if (/^(dispatched|completed?)$/i.test(st)) out.push({ order_ref: o.order_ref });
      else if (/^cancell?ed( by (buyer|seller))?$/i.test(st)) out.push({ order_ref: o.order_ref, state: "cancelled" });
    } catch (e) {
      // An order number OnBuy does not know, from a file.
      if (!(e instanceof ApiError) || (e.status !== 400 && e.status !== 404)) throw e;
    }
  }
  return out;
}

// ---------- Tracking ----------

const COURIERS: [RegExp, string, RegExp][] = [
  [/royal\s*mail|click/i, "Royal Mail", /^royal\s*mail/i],
  [/evri|hermes/i, "Evri", /^(evri|hermes)/i],
  [/dpd/i, "DPD", /^dpd/i],
  [/parcel\s*force/i, "Parcelforce", /^parcel\s*force/i],
  [/yodel/i, "Yodel", /^yodel/i],
  [/dhl/i, "DHL", /^dhl/i],
  [/\bups\b/i, "UPS", /^ups\b/i],
  [/fedex/i, "FedEx", /^fedex/i],
];

/** Marks the whole order as sent. OnBuy guesses the courier from the number, so it is then told which one it is. */
export async function onbuySendTracking(accountId: number, order: { order_ref: string; tracking_number: string; carrier: string | null }) {
  const mine = order.carrier || "Royal Mail";
  const known = COURIERS.find(([re]) => re.test(mine));
  const name = known?.[1] ?? mine;
  const number = order.tracking_number.replace(/\s/g, "");
  const r = await call<{ results?: Record<string, { success?: boolean; message?: string; errorcode?: string }> }>(accountId, "PUT", "/orders/dispatch", {
    site_id: SITE,
    orders: [{ order_id: order.order_ref, tracking: { supplier_name: name, number } }],
  });
  const one = r?.results?.[order.order_ref];
  // Marked as sent on OnBuy's site already: the tracking number can still be added to it.
  const already = !one?.success && /status of "?(dispatched|complete)/i.test(one?.message ?? "");
  if (!one?.success && !already) throw new Error(`OnBuy: ${one?.message || "the order was not marked as sent"}`);
  try {
    const codes = await call<Carrier[] | { results?: Carrier[] }>(accountId, "GET", `/carriers${query([["filter[name]", name]])}`);
    const list = Array.isArray(codes) ? codes : codes?.results ?? [];
    const carrier = list.find((c) => text(c.carrier_name).toLowerCase() === name.toLowerCase()) ?? list.find((c) => known?.[2].test(text(c.carrier_name)));
    const o = await call<{ results?: { dispatches?: { dispatch_id?: string }[] } }>(accountId, "GET", `/orders/${encodeURIComponent(order.order_ref)}${query([])}`);
    const ids = (o?.results?.dispatches ?? []).map((d) => d.dispatch_id).filter(Boolean);
    if (!ids.length || (!carrier && !already)) {
      if (already) throw new Error("OnBuy had this order as sent already and would not take the tracking number. Add it on OnBuy's site.");
      return;
    }
    const t = await call<{ results?: { success?: boolean }[] }>(accountId, "PUT", "/dispatches/tracking", {
      site_id: SITE,
      dispatches: ids.map((dispatch_id) => ({ dispatch_id, ...(carrier ? { onbuy_carrier_code: carrier.onbuy_carrier_code } : {}), tracking_number: number })),
    });
    const no = (t?.results ?? []).find((x) => x.success === false);
    if (no) throw new Error(`OnBuy: ${reason(no) || "the tracking number was not accepted"}`);
  } catch (e) {
    // The order is marked as sent with its number; only naming the courier failed.
    if (already) throw e;
  }
}
type Carrier = { onbuy_carrier_code: string; carrier_name?: string };

// ---------- Categories ----------

export async function onbuyFindCategories(accountId: number, q: string): Promise<{ value: string; label: string }[]> {
  type Cat = { category_id: number; name: string; category_tree?: string; can_list_in?: boolean | number };
  const ask = (field: string) => call<{ results?: Cat[] }>(accountId, "GET", `/categories${query([[`filter[${field}]`, q.trim()], ["filter[can_list_in]", 1], ["limit", 100]])}`);
  let rows = (await ask("name"))?.results ?? [];
  if (!rows.length) rows = (await ask("search"))?.results ?? [];
  return rows.filter((c) => c.can_list_in !== false && c.can_list_in !== 0).slice(0, 40).map((c) => ({ value: String(c.category_id), label: [c.category_tree, c.name].filter(Boolean).join(" > ") }));
}

// ---------- Deleting a listing ----------

export async function onbuyRemove(accountId: number, externalId: string | null, skus: string[]) {
  if (onbuyWaiting(externalId)) {
    const q = (await readQueues(accountId, [externalId!.slice(QUEUE.length)]))[0];
    if (q?.status === "pending") throw new Error("OnBuy is still making this product, so it cannot be deleted yet. Try again in 30 minutes.");
  }
  const r = await call<{ results?: Record<string, { status?: string; error?: string }> }>(accountId, "DELETE", "/listings/by-sku", { site_id: SITE, skus });
  const bad = Object.entries(r?.results ?? {}).filter(([, x]) => x.error && !/not found|not exist/i.test(x.error));
  if (bad.length) throw new Error(`OnBuy: ${bad.map(([s, x]) => `${s}: ${x.error}`).join("; ")}`);
}
