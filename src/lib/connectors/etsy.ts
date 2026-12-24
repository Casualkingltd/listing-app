import crypto from "node:crypto";
import { db } from "../db";
import { api, ApiError, appUrl, carrierFor, getAccount, log, readCreds, saveCreds, type Creds, type PublishInput, type PublishResult } from "./common";
import type { NormalOrder } from "../orders";

// Etsy Open API v3. An Etsy seller app only opens its owner's own shop, so each shop has its own
// app keys (keystring and shared secret), typed on the account's page and stored encrypted.
// ETSY_API_KEY and ETSY_SHARED_SECRET in the hosting settings are used for a shop without its own.
// Each Etsy shop then signs in once (OAuth with PKCE).

const API = "https://api.etsy.com/v3/application";
const SCOPES = "listings_r listings_w transactions_r transactions_w shops_r shops_w";

/** The app keys used for one shop: its own, else the ones in the hosting settings. */
function etsyKeys(accountId: number) {
  const c = readCreds(accountId);
  if (c.api_key) return { key: String(c.api_key), secret: String(c.api_secret ?? "") };
  return { key: (process.env.ETSY_API_KEY ?? "").trim(), secret: (process.env.ETSY_SHARED_SECRET ?? "").trim() };
}

export const etsyConfigured = (accountId: number) => !!etsyKeys(accountId).key;

function keystring(accountId: number) {
  const { key } = etsyKeys(accountId);
  if (!key) throw new Error("This Etsy shop has no app keys. Enter its keystring and shared secret on the account's page.");
  return key;
}

// Etsy asks for "keystring:shared_secret" in x-api-key; older apps send the keystring alone.
const apiKey = (accountId: number) => {
  const { key, secret } = etsyKeys(accountId);
  return secret ? `${key}:${secret}` : key;
};
const redirect = () => `${appUrl()}/connect/etsy/callback`;

/** Saves one shop's app keys. An empty box keeps what is saved. A sign-in belongs to its app, so a new keystring needs a new Connect. */
export async function etsySaveKeys(accountId: number, next: { api_key: string; api_secret: string }) {
  const c = readCreds(accountId);
  const key = next.api_key.trim() || String(c.api_key ?? "");
  const secret = next.api_secret.trim() || (key === c.api_key ? String(c.api_secret ?? "") : "");
  if (!key || !secret) throw new Error("Enter both the keystring and the shared secret from your Etsy app.");
  const sameApp = key === etsyKeys(accountId).key;
  const keep: Creds = sameApp ? c : {};
  saveCreds(accountId, { ...keep, api_key: key, api_secret: secret }, sameApp && !!getAccount(accountId).connected);
  try {
    await api(`${API}/openapi-ping`, { headers: { "x-api-key": `${key}:${secret}` } });
  } catch (e) {
    if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
      throw new Error(`Saved, but Etsy did not accept these keys (${e.message}). Copy both again from Your Apps on Etsy, and check that the app is approved.`);
    }
    throw new Error("Saved, but Etsy could not be reached to check the keys. You can still press Connect.");
  }
}

export function etsyAuthStart(accountId: number, state: string) {
  const verifier = crypto.randomBytes(32).toString("base64url");
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  const q = new URLSearchParams({
    response_type: "code",
    redirect_uri: redirect(),
    scope: SCOPES,
    client_id: keystring(accountId),
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  });
  return { url: `https://www.etsy.com/oauth/connect?${q}`, verifier };
}

export async function etsyFinishAuth(accountId: number, code: string, verifier: string) {
  const t = await api<{ access_token: string; refresh_token: string; expires_in: number }>("https://api.etsy.com/v3/public/oauth/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", client_id: keystring(accountId), redirect_uri: redirect(), code, code_verifier: verifier }).toString(),
  });
  const userId = t.access_token.split(".")[0];
  const old = readCreds(accountId);
  const creds: Creds = { ...(old.api_key ? { api_key: old.api_key, api_secret: old.api_secret } : {}), access_token: t.access_token, refresh_token: t.refresh_token, access_expires: Date.now() + (t.expires_in - 120) * 1000, user_id: userId };
  // Connected only once its shop is found, so nothing syncs before that.
  saveCreds(accountId, creds, false);
  const shop = await call<{ shop_id?: number; shop_name?: string }>(accountId, `/users/${userId}/shops`);
  if (!shop?.shop_id) throw new Error("This Etsy login has no shop. Sign in to Etsy as the shop's owner and press Connect again.");
  // Etsy charges for every new listing, so connecting a shop for the first time sends nothing by itself:
  // automatic publishing goes off, and products ticked while it was not connected go on waiting under
  // "Listings waiting for this account", where they are published when asked.
  if (!old.shop_id) {
    db().prepare(`UPDATE listing_targets SET queued = 0 WHERE account_id = ? AND queued = 1`).run(accountId);
    db().prepare(`UPDATE accounts SET defaults = json_remove(defaults, '$.auto_backlog') WHERE id = ? AND json_valid(defaults)`).run(accountId);
  }
  saveCreds(accountId, { ...creds, shop_id: shop.shop_id, shop_name: shop.shop_name });
}

async function token(accountId: number) {
  const c = readCreds(accountId);
  if (!c.refresh_token) throw new Error("This Etsy shop is not connected. Press Connect on the Accounts page.");
  if (c.access_token && Number(c.access_expires) > Date.now()) return String(c.access_token);
  const t = await api<{ access_token: string; refresh_token: string; expires_in: number }>("https://api.etsy.com/v3/public/oauth/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "refresh_token", client_id: keystring(accountId), refresh_token: String(c.refresh_token) }).toString(),
  });
  saveCreds(accountId, { ...c, access_token: t.access_token, refresh_token: t.refresh_token, access_expires: Date.now() + (t.expires_in - 120) * 1000 });
  return t.access_token;
}

async function call<T>(accountId: number, path: string, init: RequestInit & { json?: unknown } = {}) {
  const headers = new Headers(init.headers);
  headers.set("authorization", `Bearer ${await token(accountId)}`);
  headers.set("x-api-key", apiKey(accountId));
  return api<T>(`${API}${path}`, { ...init, headers });
}

const shopId = (accountId: number) => {
  const id = readCreds(accountId).shop_id;
  if (!id) throw new Error("Etsy shop not found for this account. Connect it again.");
  return id;
};

// ---------- Delivery and processing profiles ----------

/** Etsy's own number for the account's postage policy: a number, a delivery profile's name, or left empty when the shop has only one. */
async function shippingProfile(accountId: number, wanted: string): Promise<number> {
  if (/^\d+$/.test(wanted)) return Number(wanted);
  const r = await call<{ results: { shipping_profile_id: number; title: string }[] }>(accountId, `/shops/${shopId(accountId)}/shipping-profiles`);
  const all = r.results ?? [];
  if (!all.length) throw new Error("This Etsy shop has no delivery profile. Make one in Etsy Shop Manager > Settings > Delivery settings.");
  if (!wanted && all.length === 1) return all[0].shipping_profile_id;
  const same = all.filter((x) => x.title.trim().toLowerCase() === wanted.toLowerCase());
  if (same.length === 1) return same[0].shipping_profile_id;
  const names = all.map((x) => `${x.title} (${x.shipping_profile_id})`).join(", ");
  throw new Error(`${wanted ? `This Etsy shop has no single delivery profile called "${wanted}".` : "Choose the Etsy delivery profile."} Put one of these names or numbers in this account's postage policy: ${names}`);
}

type Readiness = { readiness_state_id: number; readiness_state: string; min_processing_days: number; max_processing_days: number };

/**
 * Etsy's "processing profile" (how soon an item is posted), needed on every physical listing.
 * Uses the shop's own ready-to-ship profile that fits the handling time; makes one only if none fits.
 */
async function processingProfile(accountId: number, handlingDays: string | number | undefined): Promise<number> {
  const path = `/shops/${shopId(accountId)}/readiness-state-definitions`;
  const asked = Math.ceil(Number(handlingDays));
  const days = asked > 0 ? Math.min(10, asked) : 0; // Etsy takes 1 to 10
  const r = await call<{ results: Readiness[] }>(accountId, `${path}?limit=100`);
  const ready = (r.results ?? []).filter((x) => x.readiness_state === "ready_to_ship").sort((a, b) => a.max_processing_days - b.max_processing_days);
  // Without a handling time, any of the shop's own. Otherwise the quickest that still leaves enough time.
  const fit = days ? ready.find((x) => x.max_processing_days >= days && x.min_processing_days <= days) : ready[0];
  if (fit) return fit.readiness_state_id;
  const made = await call<Readiness>(accountId, path, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ readiness_state: "ready_to_ship", min_processing_time: "1", max_processing_time: String(days || 1), processing_time_unit: "days" }).toString(),
  });
  return made.readiness_state_id;
}

// ---------- Publishing ----------

export async function etsyPublish(p: PublishInput): Promise<PublishResult> {
  const l = p.listing;
  const shop = shopId(p.accountId);
  if (p.price == null) throw new Error("Set a selling price first.");
  const taxonomy = [p.category?.marketplace, l.taxonomy_id, p.extra.Category].map((v) => String(v ?? "").trim()).find((v) => /^\d+$/.test(v)) ?? "";
  if (!/^\d+$/.test(taxonomy)) throw new Error("Etsy needs a category number. Put the Etsy taxonomy number in this account's default category.");
  const fields = {
    quantity: Math.max(1, qty(p.quantity)),
    title: String(l.title).slice(0, 140),
    description: String(l.description ?? ""),
    price: p.price,
    who_made: "someone_else",
    when_made: "2020_2026",
    taxonomy_id: Number(taxonomy),
    tags: ((l.tags as string[]) ?? []).slice(0, 13).map((t) => t.slice(0, 20)),
    materials: (l.materials as string[]) ?? [],
    sku: [p.sku],
    should_auto_renew: true,
    ...(p.category?.shopSectionId ? { shop_section_id: Number(p.category.shopSectionId) } : {}),
  };
  const axes = variationAxes(p);
  const existing = p.externalId;
  if (existing) {
    await call(p.accountId, `/shops/${shop}/listings/${existing}`, { method: "PATCH", json: { title: fields.title, description: fields.description, tags: fields.tags, materials: fields.materials, ...(p.category?.shopSectionId ? { shop_section_id: Number(p.category.shopSectionId) } : {}) } });
    const inv = await inventoryOf(p.accountId, existing);
    const readiness = inv.products[0]?.offerings[0]?.readiness_state_id ?? (await processingProfile(p.accountId, p.extra["Dispatch days"]));
    await sendInventory(p.accountId, existing, inventoryFor(p, axes, readiness));
    return { externalId: existing, url: `https://www.etsy.com/listing/${existing}` };
  }

  if (!inventoryFor(p, axes, 0).products.some((x) => x.offerings[0].quantity > 0)) throw new Error("Etsy needs at least 1 in stock to start a listing.");
  const shipping = await shippingProfile(p.accountId, String(p.extra["Postage policy"] ?? "").trim());
  const readiness = await processingProfile(p.accountId, p.extra["Dispatch days"]);
  const r = await call<{ listing_id: number }>(p.accountId, `/shops/${shop}/listings?legacy=false`, { method: "POST", json: { ...fields, shipping_profile_id: shipping, readiness_state_id: readiness } });
  const listingId = String(r.listing_id);
  // It stays an unpublished draft (no fee) until everything is on it. If anything fails, the draft is removed, so trying again does not leave copies.
  try {
    const imageIds = await uploadPhotos(p, shop, listingId);
    const saved = await sendInventory(p.accountId, listingId, inventoryFor(p, axes, readiness));
    await linkColourPhotos(p, axes, shop, listingId, saved, imageIds);
    await call(p.accountId, `/shops/${shop}/listings/${listingId}`, { method: "PATCH", json: { state: "active" } });
  } catch (e) {
    await etsyRemove(p.accountId, listingId).catch(() => {});
    throw e;
  }
  return { externalId: listingId, url: `https://www.etsy.com/listing/${listingId}` };
}

/** Uploads the photos: the main one, then each colour's own, then the rest. Returns Etsy's number for each. */
async function uploadPhotos(p: PublishInput, shop: string | number, listingId: string) {
  const colours = (p.variants ?? []).map((v) => v.imageUrl).filter((u): u is string => !!u);
  const urls = [...new Set([...p.imageUrls.slice(0, 1), ...colours, ...p.imageUrls])].slice(0, 10);
  const ids = new Map<string, number>();
  for (const [i, url] of urls.entries()) {
    const img = await fetch(url);
    if (!img.ok) throw new Error(`Photo ${i + 1} could not be read (${img.status}).`);
    const form = new FormData();
    form.append("image", new Blob([await img.arrayBuffer()], { type: "image/jpeg" }), `photo-${i + 1}.jpg`);
    form.append("rank", String(i + 1));
    const r = await call<{ listing_image_id: number }>(p.accountId, `/shops/${shop}/listings/${listingId}/images`, { method: "POST", body: form });
    ids.set(url, r.listing_image_id);
  }
  return ids;
}

// ---------- Sizes and colours ----------

type PropertyValue = { property_id: number; property_name: string; scale_id?: number | null; value_ids: number[]; values: string[] };
type Offering = { quantity: number; is_enabled: boolean; price: number | { amount: number; divisor: number }; readiness_state_id?: number | null };
type InventoryProduct = { sku: string; is_deleted?: boolean; property_values: PropertyValue[]; offerings: Offering[] };
type Inventory = { products: InventoryProduct[]; price_on_property: number[]; quantity_on_property: number[]; sku_on_property: number[]; readiness_state_on_property: number[] };
type Axis = { id: number; name: string; values: string[] };

// Etsy's numbers for a listing's own (custom) variations. ListFlow uses at most two.
const CUSTOM_PROPERTIES = [513, 514];
const MAX_QTY = 999;
const qty = (n: number) => Math.min(MAX_QTY, Math.max(0, Math.floor(n)));

/** The choices a buyer picks from, e.g. Colour and Size. One that is the same everywhere is left out when others differ. */
function variationAxes(p: PublishInput): Axis[] {
  const vs = p.variants ?? [];
  if (!vs.length) return [];
  const all = [...new Set(vs.flatMap((v) => Object.keys(v.options)))].map((name) => ({ name, values: [...new Set(vs.map((v) => (v.options[name] ?? "").trim()))] }));
  const differ = all.filter((x) => x.values.length > 1);
  const used = differ.length ? differ : all.slice(0, 1);
  if (!used.length) throw new Error("This product's variations have no size, colour or other choice.");
  if (used.length > CUSTOM_PROPERTIES.length) throw new Error(`Etsy takes two choices for each listing, and this product has ${used.length} (${used.map((x) => x.name).join(", ")}).`);
  for (const x of used) if (x.values.includes("")) throw new Error(`Some variations have no ${x.name}. Fill it in for each one.`);
  return used.map((x, i) => ({ ...x, id: CUSTOM_PROPERTIES[i] }));
}

/** The whole inventory as Etsy takes it. Etsy wants every combination, so ones the product does not have are sent switched off. */
function inventoryFor(p: PublishInput, axes: Axis[], readiness: number): Inventory {
  const offering = (quantity: number, price: number): Offering[] => [{ quantity: qty(quantity), is_enabled: qty(quantity) > 0, price, readiness_state_id: readiness }];
  if (!axes.length) {
    return { products: [{ sku: p.sku, property_values: [], offerings: offering(p.quantity, p.price!) }], price_on_property: [], quantity_on_property: [], sku_on_property: [], readiness_state_on_property: [] };
  }
  const vs = p.variants!;
  const priceOf = (v: (typeof vs)[number]) => v.price ?? p.price!;
  const highest = Math.max(...vs.map(priceOf));
  const ids = axes.map((x) => x.id);
  const combos = axes.reduce<string[][]>((acc, x) => acc.flatMap((c) => x.values.map((v) => [...c, v])), [[]]);
  const products = combos.map((combo) => {
    const same = vs.filter((v) => axes.every((x, i) => (v.options[x.name] ?? "").trim() === combo[i]));
    if (same.length > 1) throw new Error(`Two variations are both ${combo.join(" / ")}. Change or remove one.`);
    const v = same[0];
    return {
      sku: v?.sku ?? "",
      property_values: axes.map((x, i) => ({ property_id: x.id, property_name: x.name, value_ids: [], values: [combo[i]] })),
      offerings: offering(v?.quantity ?? 0, v ? priceOf(v) : highest),
    };
  });
  const samePrice = vs.every((v) => priceOf(v) === highest);
  return { products, price_on_property: samePrice ? [] : ids, quantity_on_property: ids, sku_on_property: ids, readiness_state_on_property: [] };
}

const inventoryOf = (accountId: number, listingId: string) => call<Inventory>(accountId, `/listings/${listingId}/inventory?legacy=false`);

// Listings ListFlow switched off because everything sold out, so only those are switched on again.
const offKey = (accountId: number, listingId: string) => `etsy_sold_out:${accountId}:${listingId}`;

/** Sends the whole inventory. Etsy has no "0 of everything", so a sold-out listing is made inactive until there is stock again. */
async function sendInventory(accountId: number, listingId: string, inv: Inventory): Promise<Inventory | null> {
  const key = offKey(accountId, listingId);
  const setState = (state: string) => call(accountId, `/shops/${shopId(accountId)}/listings/${listingId}`, { method: "PATCH", json: { state } });
  if (!inv.products.some((x) => x.offerings.some((o) => o.quantity > 0 && o.is_enabled))) {
    await setState("inactive");
    db().prepare(`INSERT OR REPLACE INTO settings (key, value) VALUES (?, '1')`).run(key);
    return null;
  }
  const saved = await call<Inventory>(accountId, `/listings/${listingId}/inventory?legacy=false`, { method: "PUT", json: inv });
  if (db().prepare(`SELECT 1 FROM settings WHERE key = ?`).get(key)) {
    await setState("active");
    db().prepare(`DELETE FROM settings WHERE key = ?`).run(key);
  }
  return saved;
}

/** Shows each colour's own photo when a buyer picks it. The listing is fine without, so a refusal is only noted. */
async function linkColourPhotos(p: PublishInput, axes: Axis[], shop: string | number, listingId: string, saved: Inventory | null, imageIds: Map<string, number>) {
  const axis = axes.find((x) => /colou?r/i.test(x.name));
  if (!axis || !saved) return;
  const links = new Map<number, number>();
  for (const v of p.variants ?? []) {
    const image = v.imageUrl ? imageIds.get(v.imageUrl) : undefined;
    const pv = saved.products?.find((x) => x.sku === v.sku)?.property_values.find((x) => x.property_id === axis.id);
    if (image && pv?.value_ids[0] && !links.has(pv.value_ids[0])) links.set(pv.value_ids[0], image);
  }
  if (!links.size) return;
  await call(p.accountId, `/shops/${shop}/listings/${listingId}/variation-images`, {
    method: "POST",
    json: { variation_images: [...links].map(([value_id, image_id]) => ({ property_id: axis.id, value_id, image_id })) },
  }).catch((e) => log(p.accountId, "publish", `${p.sku}: listed, but Etsy did not link the colour photos (${e instanceof Error ? e.message : String(e)})`));
}

// ---------- Stock ----------

/** Sends stock listing by listing. failed: the listings to send again next time; problems: what to tell the user about them. */
export async function etsyUpdateStock(accountId: number, items: { externalId: string; sku: string; quantity: number }[]): Promise<{ failed: Set<string>; problems: string[] }> {
  const failed = new Set<string>();
  const problems: string[] = [];
  const byListing = new Map<string, typeof items>();
  for (const it of items) byListing.set(it.externalId, [...(byListing.get(it.externalId) ?? []), it]);
  for (const [listingId, group] of byListing) {
    try {
      const now = await inventoryOf(accountId, listingId);
      const live = now.products.filter((x) => !x.is_deleted);
      const single = live.length === 1 && group.length === 1;
      const want = new Map(group.map((it) => [it.sku, it.quantity]));
      if (!single && !live.some((x) => want.has(x.sku))) throw new Error("none of its SKUs are on the Etsy listing. Publish it again.");
      const fallback = live.every((x) => x.offerings.every((o) => o.readiness_state_id)) ? null : await processingProfile(accountId, undefined);
      // Etsy replaces the whole inventory, so everything it has goes back with only the quantities changed.
      await sendInventory(accountId, listingId, {
        products: live.map((x) => {
          const n = single ? group[0].quantity : want.get(x.sku);
          return {
            sku: single ? group[0].sku : x.sku,
            property_values: x.property_values.map((v) => ({ property_id: v.property_id, property_name: v.property_name, scale_id: v.scale_id ?? null, value_ids: v.value_ids, values: v.values })),
            offerings: x.offerings.map((o) => ({
              quantity: n == null ? o.quantity : qty(n),
              is_enabled: n == null ? o.is_enabled : qty(n) > 0,
              price: typeof o.price === "number" ? o.price : o.price.amount / o.price.divisor,
              readiness_state_id: o.readiness_state_id ?? fallback,
            })),
          };
        }),
        price_on_property: now.price_on_property ?? [],
        quantity_on_property: now.quantity_on_property ?? [],
        sku_on_property: now.sku_on_property ?? [],
        readiness_state_on_property: now.readiness_state_on_property ?? [],
      });
    } catch (e) {
      failed.add(listingId);
      problems.push(`${group[0].sku}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { failed, problems };
}

// ---------- Orders ----------

type Receipt = {
  receipt_id: number;
  name: string;
  first_line: string;
  second_line: string | null;
  city: string;
  state: string | null;
  zip: string;
  country_iso: string;
  buyer_email: string;
  created_timestamp: number;
  status: string;
  grandtotal: { amount: number; divisor: number };
  transactions: { transaction_id: number; sku: string; title: string; quantity: number; price: { amount: number; divisor: number } }[];
};

export async function etsyFetchOrders(accountId: number, since: Date): Promise<NormalOrder[]> {
  const shop = shopId(accountId);
  const out: NormalOrder[] = [];
  for (let offset = 0; offset < 2000; offset += 100) {
    const r = await call<{ results: Receipt[]; count: number }>(
      accountId,
      `/shops/${shop}/receipts?was_paid=true&limit=100&offset=${offset}&min_created=${Math.floor(since.getTime() / 1000)}`,
    );
    for (const o of r.results) {
      if (o.status === "Canceled") continue;
      out.push({
        order_ref: String(o.receipt_id),
        order_date: new Date(o.created_timestamp * 1000).toISOString(),
        buyer_name: o.name,
        address1: o.first_line,
        address2: o.second_line,
        city: o.city,
        county: o.state,
        postcode: o.zip,
        country: o.country_iso,
        email: o.buyer_email,
        total: o.grandtotal.amount / o.grandtotal.divisor,
        items: o.transactions.map((t) => ({ sku: t.sku, title: t.title, qty: t.quantity, price: t.price.amount / t.price.divisor, external_line_id: String(t.transaction_id) })),
      });
    }
    if (r.results.length < 100) break;
  }
  return out;
}

// ---------- Tracking ----------

export async function etsySendTracking(accountId: number, order: { order_ref: string; tracking_number: string; carrier: string | null }) {
  await call(accountId, `/shops/${shopId(accountId)}/receipts/${order.order_ref}/tracking`, {
    method: "POST",
    json: { tracking_code: order.tracking_number, carrier_name: carrierFor("etsy", order.carrier) },
  });
}


// ---------- Category search and shop sections ----------

type TaxNode = { id: number; name: string; children?: TaxNode[] };
let taxonomy: { at: number; list: { id: number; path: string[] }[] } | null = null;

/** Etsy's own categories that match some words, best first. The list is kept for a day. */
export async function etsyFindCategories(accountId: number, q: string) {
  if (!taxonomy || Date.now() - taxonomy.at > 86_400_000) {
    const r = await call<{ results: TaxNode[] }>(accountId, `/seller-taxonomy/nodes`);
    const list: { id: number; path: string[] }[] = [];
    const walk = (xs: TaxNode[] | undefined, path: string[]) => {
      for (const n of xs ?? []) {
        list.push({ id: n.id, path: [...path, n.name] });
        walk(n.children, [...path, n.name]);
      }
    };
    walk(r.results, []);
    taxonomy = { at: Date.now(), list };
  }
  const words = q.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1).map((w) => w.replace(/s$/, ""));
  if (!words.length) return [];
  return taxonomy.list
    .map((n) => {
      const hay = n.path.join(" ").toLowerCase();
      const last = n.path[n.path.length - 1].toLowerCase();
      const score = words.filter((w) => hay.includes(w)).length * 2 + words.filter((w) => last.includes(w)).length;
      return { n, score };
    })
    .filter((x) => x.score >= words.length * 2)
    .sort((a, b) => b.score - a.score || b.n.path.length - a.n.path.length)
    .slice(0, 10)
    .map(({ n }) => ({ value: String(n.id), label: n.path.join(" > ") }));
}

export type ShopSection = { id: string; name: string };

function sectionsError(e: unknown): never {
  const msg = e instanceof Error ? e.message : String(e);
  if (/^40[13]\b/.test(msg) || /scope/i.test(msg)) throw new Error(`Etsy refused (${msg}). Press Connect again on this Etsy shop so ListFlow may add shop sections.`);
  throw e instanceof Error ? e : new Error(msg);
}

export async function etsyShopSections(accountId: number): Promise<ShopSection[]> {
  const r = await call<{ results: { shop_section_id: number; title: string }[] }>(accountId, `/shops/${shopId(accountId)}/sections`).catch(sectionsError);
  return r.results.map((x) => ({ id: String(x.shop_section_id), name: x.title }));
}

/** Etsy section titles are short; longer names are cut. */
export const etsySectionTitle = (name: string) => name.slice(0, 24).trim();

export async function etsyAddShopSection(accountId: number, name: string): Promise<string> {
  const r = await call<{ shop_section_id: number }>(accountId, `/shops/${shopId(accountId)}/sections`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ title: etsySectionTitle(name) }).toString(),
  }).catch(sectionsError);
  return String(r.shop_section_id);
}

export async function etsyRenameShopSection(accountId: number, id: string, name: string) {
  await call(accountId, `/shops/${shopId(accountId)}/sections/${id}`, {
    method: "PUT",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ title: etsySectionTitle(name) }).toString(),
  }).catch(sectionsError);
}

// ---------- Deleting a listing ----------

export async function etsyRemove(accountId: number, listingId: string) {
  await call(accountId, `/listings/${listingId}`, { method: "DELETE" }).catch((e) => {
    if ((e as { status?: number }).status === 404) return null;
    throw e;
  });
}
