import crypto from "node:crypto";
import { api, appUrl, carrierFor, readCreds, saveCreds, type PublishInput, type PublishResult } from "./common";
import type { NormalOrder } from "../orders";

// Etsy Open API v3. App keys from hosting settings: ETSY_API_KEY (keystring) and
// ETSY_SHARED_SECRET. Each Etsy shop signs in once (OAuth with PKCE).

const API = "https://api.etsy.com/v3/application";
const SCOPES = "listings_r listings_w transactions_r transactions_w shops_r shops_w";

export function etsyConfigured() {
  return !!process.env.ETSY_API_KEY;
}

// Etsy asks for "keystring:shared_secret" in x-api-key; older apps send the keystring alone.
const apiKey = () => (process.env.ETSY_SHARED_SECRET ? `${process.env.ETSY_API_KEY}:${process.env.ETSY_SHARED_SECRET}` : process.env.ETSY_API_KEY!);
const redirect = () => `${appUrl()}/connect/etsy/callback`;

export function etsyAuthStart(state: string) {
  const verifier = crypto.randomBytes(32).toString("base64url");
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  const q = new URLSearchParams({
    response_type: "code",
    redirect_uri: redirect(),
    scope: SCOPES,
    client_id: process.env.ETSY_API_KEY!,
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
    body: new URLSearchParams({ grant_type: "authorization_code", client_id: process.env.ETSY_API_KEY!, redirect_uri: redirect(), code, code_verifier: verifier }).toString(),
  });
  const userId = t.access_token.split(".")[0];
  const creds = { access_token: t.access_token, refresh_token: t.refresh_token, access_expires: Date.now() + (t.expires_in - 120) * 1000, user_id: userId };
  saveCreds(accountId, creds);
  const shop = await call<{ shop_id: number }>(accountId, `/users/${userId}/shops`);
  saveCreds(accountId, { ...creds, shop_id: shop.shop_id });
}

async function token(accountId: number) {
  const c = readCreds(accountId);
  if (!c.refresh_token) throw new Error("This Etsy shop is not connected. Press Connect on the Accounts page.");
  if (c.access_token && Number(c.access_expires) > Date.now()) return String(c.access_token);
  const t = await api<{ access_token: string; refresh_token: string; expires_in: number }>("https://api.etsy.com/v3/public/oauth/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "refresh_token", client_id: process.env.ETSY_API_KEY!, refresh_token: String(c.refresh_token) }).toString(),
  });
  saveCreds(accountId, { ...c, access_token: t.access_token, refresh_token: t.refresh_token, access_expires: Date.now() + (t.expires_in - 120) * 1000 });
  return t.access_token;
}

async function call<T>(accountId: number, path: string, init: RequestInit & { json?: unknown } = {}) {
  const headers = new Headers(init.headers);
  headers.set("authorization", `Bearer ${await token(accountId)}`);
  headers.set("x-api-key", apiKey());
  return api<T>(`${API}${path}`, { ...init, headers });
}

const shopId = (accountId: number) => {
  const id = readCreds(accountId).shop_id;
  if (!id) throw new Error("Etsy shop not found for this account. Connect it again.");
  return id;
};

// ---------- Publishing ----------

export async function etsyPublish(p: PublishInput): Promise<PublishResult> {
  const l = p.listing;
  const shop = shopId(p.accountId);
  if (p.price == null) throw new Error("Set a selling price first.");
  const taxonomy = [p.category?.marketplace, l.taxonomy_id, p.extra.Category].map((v) => String(v ?? "").trim()).find((v) => /^\d+$/.test(v)) ?? "";
  if (!/^\d+$/.test(taxonomy)) throw new Error("Etsy needs a category number. Put the Etsy taxonomy number in this account's default category.");
  const shipping = String(p.extra["Postage policy"] ?? "").trim();
  if (!/^\d+$/.test(shipping)) throw new Error("Etsy needs a shipping profile number. Put it in this account's postage policy (find it in Etsy Shop Manager > Settings > Delivery settings).");
  const fields = {
    quantity: Math.max(1, p.quantity),
    title: String(l.title).slice(0, 140),
    description: String(l.description ?? ""),
    price: p.price,
    who_made: "someone_else",
    when_made: "2020_2026",
    taxonomy_id: Number(taxonomy),
    shipping_profile_id: Number(shipping),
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
    const r = await call<{ listing_id: number }>(p.accountId, `/shops/${shop}/listings`, { method: "POST", json: fields });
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
    const inv = await call<{ products: { sku: string; offerings: { price: { amount: number; divisor: number } }[] }[] }>(accountId, `/listings/${it.externalId}/inventory`);
    const current = inv.products[0]?.offerings[0]?.price;
    const price = it.price ?? (current ? current.amount / current.divisor : null);
    await call(accountId, `/listings/${it.externalId}/inventory`, {
      method: "PUT",
      json: {
        products: [{ sku: it.sku, property_values: [], offerings: [{ price, quantity: Math.max(0, it.quantity), is_enabled: it.quantity > 0 }] }],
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
