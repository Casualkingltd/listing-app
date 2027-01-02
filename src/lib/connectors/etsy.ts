import crypto from "node:crypto";
import { db } from "../db";
import { api, ApiError, appUrl, carrierFor, getAccount, readCreds, saveCreds, type Dispatched, type OpenOrder, type Creds, type PublishInput, type PublishResult } from "./common";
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
    quantity: Math.max(1, p.quantity),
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
  let listingId = p.externalId;
  if (listingId) {
    await call(p.accountId, `/shops/${shop}/listings/${listingId}`, { method: "PATCH", json: { title: fields.title, description: fields.description, tags: fields.tags, materials: fields.materials, ...(p.category?.shopSectionId ? { shop_section_id: Number(p.category.shopSectionId) } : {}) } });
  } else {
    const shipping = await shippingProfile(p.accountId, String(p.extra["Postage policy"] ?? "").trim());
    const readiness = await processingProfile(p.accountId, p.extra["Dispatch days"]);
    const r = await call<{ listing_id: number }>(p.accountId, `/shops/${shop}/listings?legacy=false`, { method: "POST", json: { ...fields, shipping_profile_id: shipping, readiness_state_id: readiness } });
    listingId = String(r.listing_id);
    // Photos: download each channel photo and upload it
    for (const [i, url] of p.imageUrls.slice(0, 10).entries()) {
      const img = await fetch(url).then((x) => x.arrayBuffer());
      const form = new FormData();
      form.append("image", new Blob([img], { type: "image/jpeg" }), `photo-${i + 1}.jpg`);
      form.append("rank", String(i + 1));
      await call(p.accountId, `/shops/${shop}/listings/${listingId}/images`, { method: "POST", body: form });
    }
    await call(p.accountId, `/shops/${shop}/listings/${listingId}`, { method: "PATCH", json: { state: "active" } });
  }
  await etsyUpdateStock(p.accountId, [{ externalId: listingId, sku: p.sku, quantity: p.quantity, price: p.price }]);
  return { externalId: listingId, url: `https://www.etsy.com/listing/${listingId}` };
}

// ---------- Stock ----------

export async function etsyUpdateStock(accountId: number, items: { externalId: string; sku: string; quantity: number; price?: number | null }[]) {
  for (const it of items) {
    const inv = await call<{ products: { sku: string; offerings: { price: { amount: number; divisor: number }; readiness_state_id?: number | null }[] }[] }>(accountId, `/listings/${it.externalId}/inventory?legacy=false`);
    const offering = inv.products[0]?.offerings[0];
    const current = offering?.price;
    // Etsy replaces the whole inventory, so the processing profile is sent back with it.
    const readiness = offering?.readiness_state_id ?? (await processingProfile(accountId, undefined));
    const price = it.price ?? (current ? current.amount / current.divisor : null);
    await call(accountId, `/listings/${it.externalId}/inventory?legacy=false`, {
      method: "PUT",
      json: {
        products: [{ sku: it.sku, property_values: [], offerings: [{ price, quantity: Math.max(0, it.quantity), is_enabled: it.quantity > 0, readiness_state_id: readiness }] }],
      },
    });
  }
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

/** Paid orders placed since then. waiting: only the ones not dispatched yet. */
export async function etsyFetchOrders(accountId: number, since: Date, waiting = false): Promise<NormalOrder[]> {
  const shop = shopId(accountId);
  const out: NormalOrder[] = [];
  for (let offset = 0; offset < 2000; offset += 100) {
    const r = await call<{ results: Receipt[]; count: number }>(
      accountId,
      `/shops/${shop}/receipts?was_paid=true${waiting ? "&was_shipped=false" : ""}&limit=100&offset=${offset}&min_created=${Math.floor(since.getTime() / 1000)}`,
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

// ---------- Dispatched on the marketplace itself ----------

/** Which of these orders Etsy already shows as dispatched or cancelled. Asks for the shop's receipts of the same days. */
export async function etsyDispatched(accountId: number, orders: OpenOrder[]): Promise<Dispatched[]> {
  type Sent = { receipt_id: number; status: string; is_shipped?: boolean; shipments?: { tracking_code?: string | null; carrier_name?: string | null; shipment_notification_timestamp?: number | null }[] };
  const want = new Set(orders.map((o) => o.order_ref));
  const days = orders.map((o) => new Date(o.order_date.replace(" ", "T") + "Z").getTime() / 1000).filter(Number.isFinite);
  if (!days.length) return [];
  const from = Math.floor(Math.min(...days)) - 86400;
  const to = Math.ceil(Math.max(...days)) + 86400;
  const out: Dispatched[] = [];
  for (let offset = 0; offset < 2000; offset += 100) {
    const r = await call<{ results: Sent[] }>(accountId, `/shops/${shopId(accountId)}/receipts?was_paid=true&was_shipped=true&limit=100&offset=${offset}&min_created=${from}&max_created=${to}`);
    for (const o of r.results) {
      if (!o.is_shipped || o.status === "Canceled" || !want.has(String(o.receipt_id))) continue;
      const s = o.shipments?.find((x) => x.tracking_code) ?? o.shipments?.[0];
      out.push({
        order_ref: String(o.receipt_id),
        shipped_at: s?.shipment_notification_timestamp ? new Date(s.shipment_notification_timestamp * 1000).toISOString() : null,
        tracking: s?.tracking_code,
        carrier: s?.carrier_name,
      });
    }
    if (r.results.length < 100 || out.length >= want.size) break;
  }
  for (let offset = 0; offset < 2000; offset += 100) {
    const r = await call<{ results: Sent[] }>(accountId, `/shops/${shopId(accountId)}/receipts?was_canceled=true&limit=100&offset=${offset}&min_created=${from}&max_created=${to}`);
    for (const o of r.results) if (/^cancell?ed$/i.test(o.status) && want.has(String(o.receipt_id))) out.push({ order_ref: String(o.receipt_id), state: "cancelled" });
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
