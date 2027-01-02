import { api, ApiError, carrierFor, inGroups, type Dispatched, type OpenOrder, readCreds, saveCreds, type ChannelField, type PublishInput, type PublishResult, type ValueCheck } from "./common";
import { realEan } from "../skus";
import type { NormalOrder } from "../orders";
import { db } from "../db";
import { matchByRules, remember, sameSize, sizePair, toAccepted } from "../valueMatch";
import { allowedFor, notAllowedParts, refusedParts } from "./amazonRules";
import { aiAmazonFields, type AmazonFill, type FieldAsk } from "../amazonFill";

// Amazon Selling Partner API, UK marketplace, as a private (own-use) app.
// App keys from hosting settings: AMAZON_LWA_CLIENT_ID, AMAZON_LWA_CLIENT_SECRET.
// Each seller account adds its Seller ID and refresh token (from Seller Central's
// "Authorise" step for the private app) on the account page.

const API = "https://sellingpartnerapi-eu.amazon.com";
export const AMAZON_UK = "A1F83G8C2ARO7P";

/** Marketplaces served by the Europe endpoint. */
export const AMAZON_MARKETS = [
  { code: "UK", id: "A1F83G8C2ARO7P", lang: "en_GB", currency: "GBP", label: "United Kingdom" },
  { code: "IE", id: "A28R8C7NBKEWEA", lang: "en_IE", currency: "EUR", label: "Ireland" },
  { code: "DE", id: "A1PA6795UKMFR9", lang: "de_DE", currency: "EUR", label: "Germany" },
  { code: "FR", id: "A13V1IB3VIYZZH", lang: "fr_FR", currency: "EUR", label: "France" },
  { code: "IT", id: "APJ6JRA9NG5V4", lang: "it_IT", currency: "EUR", label: "Italy" },
  { code: "ES", id: "A1RKKUPIHCS9HS", lang: "es_ES", currency: "EUR", label: "Spain" },
  { code: "NL", id: "A1805IZSGTT6HS", lang: "nl_NL", currency: "EUR", label: "Netherlands" },
  { code: "SE", id: "A2NODRKZP88ZB9", lang: "sv_SE", currency: "SEK", label: "Sweden" },
  { code: "PL", id: "A1C3SOZRARQ6R3", lang: "pl_PL", currency: "PLN", label: "Poland" },
] as const;
const market = (accountId: number) => AMAZON_MARKETS.find((m) => m.code === readCreds(accountId).marketplace) ?? AMAZON_MARKETS[0];
/** The account's own app keys if it has them (each Amazon account can have its own private app), else the shared ones. */
const lwa = (accountId: number) => {
  const c = readCreds(accountId);
  return { id: String(c.lwa_id || process.env.AMAZON_LWA_CLIENT_ID || ""), secret: String(c.lwa_secret || process.env.AMAZON_LWA_CLIENT_SECRET || "") };
};

export function amazonConfigured() {
  return !!(process.env.AMAZON_LWA_CLIENT_ID && process.env.AMAZON_LWA_CLIENT_SECRET);
}

// Website sign-in for each Amazon account (also works while the app is still a draft, with version=beta).
export const amazonOAuthReady = () => amazonConfigured() && !!process.env.AMAZON_APP_ID;
const draft = () => process.env.AMAZON_APP_DRAFT !== "0";

export function amazonAuthUrl(state: string) {
  const q = new URLSearchParams({ application_id: process.env.AMAZON_APP_ID!, state, ...(draft() ? { version: "beta" } : {}) });
  return `https://sellercentral.amazon.co.uk/apps/authorize/consent?${q}`;
}

/** Amazon first sends the browser to the Login URI; we send it straight back to finish. */
export function amazonLoginContinue(callbackUri: string, amazonState: string, state: string, redirectUri: string) {
  const u = new URL(callbackUri);
  if (!/(^|\.)amazon\.[a-z.]+$/.test(u.hostname)) throw new Error("Unexpected Amazon address");
  u.searchParams.set("redirect_uri", redirectUri);
  u.searchParams.set("amazon_state", amazonState);
  u.searchParams.set("state", state);
  if (draft()) u.searchParams.set("version", "beta");
  return u.toString();
}

export async function amazonFinishAuth(accountId: number, code: string, sellerId: string, redirectUri: string) {
  const t = await api<{ refresh_token: string }>("https://api.amazon.com/auth/o2/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
      client_id: process.env.AMAZON_LWA_CLIENT_ID!,
      client_secret: process.env.AMAZON_LWA_CLIENT_SECRET!,
    }).toString(),
  });
  await amazonSaveSellerAuth(accountId, sellerId, t.refresh_token);
}

export async function amazonSaveSellerAuth(accountId: number, sellerId: string, refreshToken: string, opts: { marketplace?: string; lwaId?: string; lwaSecret?: string } = {}) {
  const old = readCreds(accountId);
  saveCreds(
    accountId,
    {
      seller_id: sellerId.trim(),
      refresh_token: refreshToken.trim(),
      marketplace: opts.marketplace || old.marketplace || "UK",
      lwa_id: opts.lwaId?.trim() || old.lwa_id,
      lwa_secret: opts.lwaSecret?.trim() || old.lwa_secret,
    },
    false,
  );
  if (!lwa(accountId).id || !lwa(accountId).secret) throw new Error("Add the app's LWA client ID and client secret (on this page or in Railway).");
  await token(accountId); // proves the refresh token works
  saveCreds(accountId, { ...readCreds(accountId) }, true);
}

async function token(accountId: number) {
  const c = readCreds(accountId);
  if (!c.refresh_token) throw new Error("This Amazon account is not connected. Add its Seller ID and refresh token on the account page.");
  if (c.access_token && Number(c.access_expires) > Date.now()) return String(c.access_token);
  const t = await api<{ access_token: string; expires_in: number }>("https://api.amazon.com/auth/o2/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: String(c.refresh_token),
      client_id: lwa(accountId).id,
      client_secret: lwa(accountId).secret,
    }).toString(),
  });
  saveCreds(accountId, { ...c, access_token: t.access_token, access_expires: Date.now() + (t.expires_in - 120) * 1000 }, !!c.seller_id);
  return t.access_token;
}

async function call<T>(accountId: number, path: string, init: RequestInit & { json?: unknown } = {}) {
  const headers = new Headers(init.headers);
  headers.set("x-amz-access-token", await token(accountId));
  return api<T>(`${API}${path}`, { ...init, headers });
}

const seller = (accountId: number) => {
  const s = readCreds(accountId).seller_id;
  if (!s) throw new Error("Add this Amazon account's Seller ID on the account page.");
  return String(s);
};

// ---------- Publishing ----------

type Issue = { code: string; message: string; severity: "ERROR" | "WARNING" | "INFO"; attributeNames?: string[] };

type Market = (typeof AMAZON_MARKETS)[number];

const typeName = (v: unknown) => String(v ?? "").trim().toUpperCase().replace(/[\s-]+/g, "_");

/** Likely Amazon product types for words in the category or title, most fitting first. Each is checked with Amazon before use. */
const TYPE_HINTS: [RegExp, string[]][] = [
  [/hi[\s-]?vis|high[\s-]?vis|safety\s*(vest|waistcoat)|reflective\s*(vest|waistcoat)|work\s*vest/i, ["SAFETY_VEST", "VEST", "COAT"]],
  [/\b(vest|waistcoat|gilet|tank\s*top)s?\b/i, ["VEST", "SHIRT"]],
  [/hoodie|sweatshirt|jumper|pullover/i, ["SWEATSHIRT"]],
  [/t-?shirt|\btees?\b|\btops?\b|\bshirts?\b/i, ["SHIRT"]],
  [/jacket|coat/i, ["COAT"]],
  [/jeans|trousers|joggers|pants\b|leggings/i, ["PANTS"]],
  [/shorts/i, ["SHORTS"]],
  [/tracksuit/i, ["SWEATSHIRT", "PANTS"]],
  [/dress(es)?\b/i, ["DRESS"]],
  [/socks?\b/i, ["SOCKS"]],
  [/underwear|boxers|briefs/i, ["UNDERPANTS"]],
  [/shoes|trainers|sneakers|boots/i, ["SHOES", "BOOT"]],
];

/** Amazon's own product types for a title (its recommendations) or for some words. Cached for a day; none when Amazon can't be asked. */
const typeSearchCache = new Map<string, { at: number; names: string[] }>();
async function amazonTypeSearch(accountId: number, mk: Market, by: { itemName?: string; keywords?: string }): Promise<string[]> {
  const q = by.itemName ? `itemName=${encodeURIComponent(by.itemName.slice(0, 200))}` : `keywords=${encodeURIComponent((by.keywords ?? "").split(/[^A-Za-z0-9]+/).filter(Boolean).join(","))}`;
  if (/=$/.test(q)) return [];
  const key = `${mk.id}:${q}`;
  const hit = typeSearchCache.get(key);
  if (hit && Date.now() - hit.at < 86_400_000) return hit.names;
  let names: string[] = [];
  try {
    const r = await call<{ productTypes?: { name: string }[] }>(accountId, `/definitions/2020-09-01/productTypes?marketplaceIds=${mk.id}&${q}`);
    names = (r.productTypes ?? []).map((t) => t.name).slice(0, 5);
  } catch {}
  typeSearchCache.set(key, { at: Date.now(), names });
  return names;
}

/**
 * Amazon's product type for this product, checked with Amazon before anything is sent, so a type Amazon
 * does not have (the AI's guess "VEST", or a category with no Amazon type set) is never used.
 * Tried in order: the type set on the product's ListFlow category, the AI's suggestion, Amazon's own
 * recommendation for the title, likely types for the category's and title's words, then Amazon's search by the
 * category name. For variations, the first that allows the variation names (Size, Colour) wins.
 * A type found this way is saved on the category (Categories page) when it had none, so the next product uses it straight away.
 */
async function resolveProductType(p: PublishInput, mk: Market, dims?: string[]): Promise<{ productType: string; ts: TypeSchema }> {
  const title = String(p.listing.title ?? "");
  const path = p.category?.path ?? "";
  const words = `${path} ${title}`;
  const tried = new Map<string, TypeSchema>();
  let firstValid: { productType: string; ts: TypeSchema } | null = null;
  const fits = (ts: TypeSchema) => ts.ok && (!dims?.length || (ts.themes.length > 0 && !!pickTheme(dims, ts.themes)));
  const tryAll = async (names: unknown[]) => {
    for (const n of names.map(typeName)) {
      if (!n || n === "PRODUCT" || tried.has(n)) continue;
      const ts = await typeSchema(p.accountId, mk, n);
      tried.set(n, ts);
      if (ts.ok && !firstValid) firstValid = { productType: n, ts };
      if (fits(ts)) return { productType: n, ts };
    }
    return null;
  };
  // A type ListFlow found itself came from another product in the category or the one above it: a cap filed under
  // Men makes every sub-category without its own type a HAT. It goes first only when it suits this product too.
  const hints = TYPE_HINTS.filter(([re]) => re.test(title)).flatMap(([, t]) => t);
  const doubtful = !!p.category?.found && ![p.listing.product_type_suggestion, ...hints].map(typeName).includes(typeName(p.category.marketplace));
  const sources: (() => Promise<unknown[]> | unknown[])[] = [
    () => (doubtful ? [] : [p.category?.marketplace]),
    () => [p.listing.product_type_suggestion, p.extra.Category],
    ...(doubtful ? [() => [...hints, p.category?.marketplace]] : []),
    () => amazonTypeSearch(p.accountId, mk, { itemName: title }),
    () => TYPE_HINTS.filter(([re]) => re.test(words)).flatMap(([, t]) => t),
    () => amazonTypeSearch(p.accountId, mk, { keywords: path.split(">").pop() ?? "" }),
  ];
  let found: { productType: string; ts: TypeSchema } | null = null;
  for (const s of sources) if ((found = await tryAll(await s()))) break;
  if (found) {
    // Remember it on the product's category when that category (and the one above it) has no Amazon type yet.
    if (!p.category?.marketplace && p.category?.categoryId) {
      try {
        const { saveChannelMap, FOUND_LABEL } = await import("../categories");
        saveChannelMap(p.category.categoryId, { amazon: { value: found.productType, label: FOUND_LABEL } });
      } catch {}
    }
    return found;
  }
  // A real type that does not allow these variations: used, and the variation check says what to change.
  if (firstValid) return firstValid;
  // Amazon did not answer about a type (no access to its definitions): send it, and Amazon's reply says what is wrong.
  const unknown = [...tried.entries()].find(([, ts]) => !ts.invalid);
  if (unknown) return { productType: unknown[0], ts: unknown[1] };
  throw new Error(
    `ListFlow could not find an Amazon product type for this product${path ? ` (category ${path})` : ""}. Tried: ${[...tried.keys()].join(", ") || "none"}. ` +
      `Set the Amazon product type for this category on the Categories page (search for it there), then publish again.`,
  );
}

const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** The description laid out with the few tags Amazon shows (<p>, <b>, <br>, <ul>, <li>): paragraphs, bold
 *  section headings ("Specifications:"), and "- " lines as a list. Plain text written as one block is split too:
 *  "... Specifications: - Material: x - Fit: y" becomes a heading and a list. */
export function amazonDescriptionHtml(text: string): string {
  if (/<(p|br|ul|li|b)\b/i.test(text)) return text; // already laid out
  let t = text.replace(/\r/g, "").trim();
  // A list run into a paragraph: put each " - item" on its own line, and a heading before it on its own line.
  t = t.replace(/([A-Za-z' ]{3,30}:)\s+-\s+/g, "\n$1\n- ").replace(/\s+-\s+(?=[A-Z][^-\n]{1,60}?:)/g, "\n- ");
  const out: string[] = [];
  let list: string[] = [];
  let para: string[] = [];
  const flushList = () => {
    if (list.length) out.push(`<ul>${list.map((x) => `<li>${x}</li>`).join("")}</ul>`);
    list = [];
  };
  const flushPara = () => {
    if (para.length) out.push(`<p>${para.join("<br>")}</p>`);
    para = [];
  };
  for (const raw of t.split("\n")) {
    const line = raw.trim();
    if (!line) {
      flushList();
      flushPara();
      continue;
    }
    const bullet = line.match(/^(?:[-*•]|\d+[.)])\s+(.*)$/);
    if (bullet) {
      flushPara();
      const m = bullet[1].match(/^([^:]{2,40}):\s*(.+)$/);
      list.push(m ? `<b>${esc(m[1])}:</b> ${esc(m[2])}` : esc(bullet[1]));
      continue;
    }
    flushList();
    if (/^[^.!?]{2,40}:$/.test(line)) {
      flushPara();
      out.push(`<p><b>${esc(line.slice(0, -1))}</b></p>`);
      continue;
    }
    para.push(esc(line));
  }
  flushList();
  flushPara();
  return out.join("");
}

/** The text, brand and detail attributes every listing shares (parent, child or single item). */
function textAttrs(p: PublishInput, mk: Market) {
  const l = p.listing;
  const mp = mk.id;
  const lang = mk.lang;
  const v = (value: unknown) => [{ value, language_tag: lang, marketplace_id: mp }];
  const attrs: Record<string, unknown> = {
    item_name: v(String(l.title).slice(0, 200)),
    brand: v(String(p.extra.Brand || "Generic")),
    bullet_point: ((l.bullet_points as string[]) ?? []).slice(0, 5).map((b) => ({ value: b, language_tag: lang, marketplace_id: mp })),
    product_description: v(amazonDescriptionHtml(String(l.description ?? ""))),
    generic_keyword: v(String(l.search_terms ?? "")),
    condition_type: [{ value: /used/i.test(String(p.extra.Condition)) ? "used_good" : "new_new", marketplace_id: mp }],
    ...(p.extra.Manufacturer ? { manufacturer: v(String(p.extra.Manufacturer)) } : {}),
  };
  for (const a of (l.attributes as { name: string; value: string }[]) ?? []) {
    const key = a.name.toLowerCase().replace(/[^a-z0-9]+/g, "_");
    if (["color", "colour"].includes(key)) attrs.color = v(a.value);
    else if (key === "material") attrs.material = v(a.value);
    else if (key === "size") attrs.size = v(a.value);
  }
  return attrs;
}

/** Price, stock, barcode and photos: what makes one buyable item. */
function offerAttrs(p: PublishInput, mk: Market, it: { price: number; quantity: number; ean: string | null | undefined; images: string[] }) {
  const mp = mk.id;
  const attrs: Record<string, unknown> = {
    purchasable_offer: [{ currency: mk.currency, marketplace_id: mp, our_price: [{ schedule: [{ value_with_tax: it.price }] }] }],
    // FBA: Amazon holds and counts the stock; merchant-fulfilled: we send the count.
    fulfillment_availability: [p.extra.Fulfilment === "FBA" ? { fulfillment_channel_code: "AMAZON_EU" } : { fulfillment_channel_code: "DEFAULT", quantity: Math.max(0, it.quantity) }],
    // A real barcode typed on the product is sent; otherwise the brand's GTIN exemption is used.
    ...(realEan(it.ean)
      ? { externally_assigned_product_identifier: [{ type: "ean", value: String(it.ean).replace(/\s/g, ""), marketplace_id: mp }] }
      : { supplier_declared_has_product_identifier_exemption: [{ value: true, marketplace_id: mp }] }),
  };
  Object.assign(attrs, imageAttrs(it.images, mp));
  return attrs;
}

function imageAttrs(urls: string[], mp: string) {
  const attrs: Record<string, unknown> = {};
  if (urls[0]) attrs.main_product_image_locator = [{ media_location: urls[0], marketplace_id: mp }];
  urls.slice(1, 9).forEach((u, i) => (attrs[`other_product_image_locator_${i + 1}`] = [{ media_location: u, marketplace_id: mp }]));
  return attrs;
}

type PutResult = { submissionId: string; errors: Issue[]; status: string };

async function putItem(accountId: number, sku: string, mk: Market, productType: string, attributes: Record<string, unknown>): Promise<PutResult> {
  const r = await call<{ status: string; submissionId: string; issues?: Issue[] }>(
    accountId,
    `/listings/2021-08-01/items/${seller(accountId)}/${encodeURIComponent(sku)}?marketplaceIds=${mk.id}&issueLocale=${mk.lang}`,
    { method: "PUT", json: { productType, requirements: "LISTING", attributes } },
  );
  return { submissionId: r.submissionId, status: r.status, errors: (r.issues ?? []).filter((i) => i.severity === "ERROR") };
}

// ---------- Amazon's required details for the product type ----------

type TypeSchema = {
  themes: string[];
  required: string[];
  props: Record<string, unknown>;
  /** The whole schema, with its allOf rules. */
  root?: unknown;
  /** Amazon sent the schema: the product type exists on this marketplace. */
  ok?: boolean;
  /** Amazon said the product type does not exist (rather than not answering). */
  invalid?: boolean;
};
const schemaCache = new Map<string, { at: number; s: TypeSchema }>();

/** The product type's listing schema from Amazon: which details are required, their shape, and the variation themes. Cached for a day. */
async function typeSchema(accountId: number, mk: Market, productType: string): Promise<TypeSchema> {
  const key = `${mk.id}:${productType}`;
  const hit = schemaCache.get(key);
  if (hit && Date.now() - hit.at < 86_400_000) return hit.s;
  let s: TypeSchema = { themes: [], required: [], props: {} };
  try {
    const d = await call<{ schema?: { link?: { resource?: string } } }>(
      accountId,
      `/definitions/2020-09-01/productTypes/${encodeURIComponent(productType)}?marketplaceIds=${mk.id}&requirements=LISTING&locale=${mk.lang}`,
    );
    const link = d.schema?.link?.resource;
    if (link) {
      const schema = await api<{ required?: string[]; properties?: Record<string, { items?: { properties?: { name?: { enum?: string[] } } } }> }>(link);
      s = { themes: schema.properties?.variation_theme?.items?.properties?.name?.enum ?? [], required: schema.required ?? [], props: schema.properties ?? {}, root: schema, ok: true };
    }
  } catch (e) {
    // No schema (or no access to it): Amazon's own replies still name anything missing, and that is filled then.
    // A 400 or 404 means Amazon has no such product type on this marketplace.
    if (e instanceof ApiError && (e.status === 400 || e.status === 404)) s.invalid = true;
  }
  // A failed ask is tried again after 10 minutes; a schema or a "no such type" is kept for a day.
  schemaCache.set(key, { at: s.ok || s.invalid ? Date.now() : Date.now() - 86_400_000 + 600_000, s });
  return s;
}

/** Sent by ListFlow itself from the product, prices and photos: never written by the AI. */
const MANAGED = new Set([
  "item_name", "brand", "bullet_point", "product_description", "generic_keyword", "condition_type", "purchasable_offer", "fulfillment_availability",
  "externally_assigned_product_identifier", "supplier_declared_has_product_identifier_exemption", "merchant_suggested_asin", "main_product_image_locator",
  ...Array.from({ length: 8 }, (_, i) => `other_product_image_locator_${i + 1}`), "swatch_product_image_locator", "parentage_level", "child_parent_sku_relationship", "variation_theme",
]);
/** What only a buyable item has: the parent of a variation family never carries these. */
const OFFER_ONLY = new Set(["purchasable_offer", "fulfillment_availability", "externally_assigned_product_identifier", "supplier_declared_has_product_identifier_exemption", "merchant_suggested_asin", "list_price", "skip_offer", "max_order_quantity", "merchant_shipping_group", "product_tax_code", "gift_options", "merchant_release_date"]);

type Item = { key: string; sku: string; attrs: Record<string, unknown>; parent?: boolean };
type Ctx = {
  p: PublishInput;
  mk: Market;
  productType: string;
  ts: TypeSchema;
  /** Details Amazon asked for again during this publish, already filled. */
  refilled: Set<string>;
  /** By child SKU: its size detail and every way of writing its Size Amazon may take, the one sent first at the front. */
  sizeAlts?: Map<string, { key: string; raw: string; alts: Record<string, unknown>[] }>;
};

const optionsKey = (o: Record<string, string>) => Object.values(o).filter(Boolean).join(" / ") || "item";

function loadFill(productId: number, productType: string): AmazonFill {
  const row = db().prepare(`SELECT amazon_attrs FROM products WHERE id = ?`).get(productId) as { amazon_attrs: string | null } | undefined;
  try {
    const all = JSON.parse(row?.amazon_attrs || "{}") as Record<string, AmazonFill>;
    return { common: all[productType]?.common ?? {}, per_sku: all[productType]?.per_sku ?? {}, learned: all[productType]?.learned ?? [] };
  } catch {
    return { common: {}, per_sku: {}, learned: [] };
  }
}
function saveFill(productId: number, productType: string, fill: AmazonFill) {
  const row = db().prepare(`SELECT amazon_attrs FROM products WHERE id = ?`).get(productId) as { amazon_attrs: string | null } | undefined;
  let all: Record<string, AmazonFill> = {};
  try {
    all = JSON.parse(row?.amazon_attrs || "{}");
  } catch {}
  all[productType] = fill;
  db().prepare(`UPDATE products SET amazon_attrs = ? WHERE id = ?`).run(JSON.stringify(all), productId);
}

/** Everything ListFlow knows about the product, for the AI to fill Amazon's details from. */
function factsOf(p: PublishInput) {
  const l = p.listing;
  const b = p.basics ?? {};
  const lines = [
    `Title: ${l.title ?? ""}`,
    `Brand: ${p.extra.Brand || "Generic"}`,
    `Condition: ${p.extra.Condition || "New"}`,
    Array.isArray(l.bullet_points) ? `Bullet points:\n- ${(l.bullet_points as string[]).join("\n- ")}` : null,
    l.description ? `Description: ${String(l.description).slice(0, 2500)}` : null,
    Array.isArray(l.attributes) && l.attributes.length ? `Listing attributes: ${(l.attributes as { name: string; value: string }[]).map((a) => `${a.name}: ${a.value}`).join("; ")}` : null,
    b.material ? `Material / fabric (from the seller): ${b.material}` : null,
    b.origin ? `Country of origin (from the seller): ${b.origin}` : null,
    b.care ? `Care (from the seller): ${b.care}` : null,
    b.target ? `Target customer (from the seller): ${b.target}` : null,
    b.features ? `Key features (from the seller): ${b.features}` : null,
    b.size ? `Item size: ${JSON.stringify(b.size)}` : null,
    p.weightG ? `Shipping weight: ${p.weightG} g` : null,
    p.packageCm ? `Parcel size: ${p.packageCm.l} x ${p.packageCm.w} x ${p.packageCm.h} cm` : null,
    p.master ? `Product record: ${JSON.stringify(p.master).slice(0, 2500)}` : null,
  ];
  return lines.filter(Boolean).join("\n");
}

/** A typed value as the schema's type: a number, true/false, or text. */
function castValue(v: string, schema: unknown): unknown {
  const t = (schema as { items?: { properties?: { value?: { type?: string } } } })?.items?.properties?.value?.type;
  if (t === "boolean") return /^(true|yes|1)$/i.test(v.trim());
  if ((t === "number" || t === "integer") && Number.isFinite(Number(v))) return Number(v);
  return v;
}

/** What Amazon's category requires that the seller should type (fabric type, country of origin...), for Add product. */
export async function amazonRequiredFields(accountId: number, productType: string): Promise<ChannelField[]> {
  const mk = market(accountId);
  const ts = await typeSchema(accountId, mk, productType.toUpperCase().replace(/\s+/g, "_"));
  if (!ts.required.length) throw new Error(`Amazon sent no requirements for ${productType}. Check the Amazon product type on the Categories page.`);
  const fromVariations = new Set(["size", "color", "style", "pattern", "item_package_quantity", "number_of_items"]);
  return ts.required
    .filter((k) => !MANAGED.has(k) && !OFFER_ONLY.has(k))
    .map((k) => {
      const prop = (ts.props[k] ?? {}) as { title?: string; description?: string; items?: { properties?: Record<string, { type?: string; enum?: unknown[]; enumNames?: string[] }> } };
      const ip = prop.items?.properties ?? {};
      const vp = ip.value;
      const simple = !!vp && Object.keys(ip).every((x) => ["value", "language_tag", "marketplace_id"].includes(x));
      const options = vp?.type === "boolean"
        ? [{ value: "true", label: "Yes" }, { value: "false", label: "No" }]
        : vp?.enum?.length ? vp.enum.map((v, i) => ({ value: String(v), label: vp.enumNames?.[i] ?? String(v) })) : undefined;
      const label = prop.title || k.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
      return {
        key: k,
        label,
        hint: prop.description?.slice(0, 160),
        options,
        ...(fromVariations.has(k) ? { byVariation: true } : !simple ? { auto: "ListFlow fills this for you when publishing (e.g. from each size)." } : {}),
      };
    });
}

/** Puts marketplace and language on each value where the schema has them. */
function stamp(val: unknown, schema: unknown, mk: Market) {
  const arr = Array.isArray(val) ? val : [val];
  const props = ((schema as { items?: { properties?: Record<string, unknown> } })?.items?.properties ?? {}) as Record<string, unknown>;
  return arr.map((x) => {
    if (!x || typeof x !== "object") return { value: x, marketplace_id: mk.id };
    const o = { ...(x as Record<string, unknown>) };
    if ((props.marketplace_id || !Object.keys(props).length) && o.marketplace_id === undefined) o.marketplace_id = mk.id;
    if (props.language_tag && o.language_tag === undefined) o.language_tag = mk.lang;
    return o;
  });
}

function neededFor(ctx: Ctx, it: Item, store?: AmazonFill) {
  // A detail that differs by variation (e.g. apparel size) belongs on the children, not the parent.
  const perVariation = (k: string) => !!store && Object.entries(store.per_sku).some(([key, m]) => key !== "_parent" && m[k] !== undefined);
  return [...new Set([...ctx.ts.required, ...(store?.learned ?? [])])].filter((k) => !(k in it.attrs) && !MANAGED.has(k) && !(it.parent && (OFFER_ONLY.has(k) || perVariation(k))));
}

/** Adds every required detail Amazon wants that ListFlow does not send itself: kept ones first, the rest written by the AI once.
 *  `refill` asks again for details Amazon refused or said were missing (item key → detail → Amazon's message). */
async function completeItems(ctx: Ctx, items: Item[], refill: Record<string, Record<string, string>> = {}, also: string[] = []) {
  const { p, productType, ts, mk } = ctx;
  const store = loadFill(p.productId, productType);
  // Details typed on Add product win over anything the AI wrote.
  const typed = Object.entries(p.channelFields?.amazon ?? {}).filter(([, v]) => String(v).trim());
  for (const [k, v] of typed) store.common[k] = [{ value: castValue(v, ts.props[k]) }];
  const asks = new Map<string, FieldAsk>();
  for (const it of items) {
    for (const k of neededFor(ctx, it, store)) if (store.per_sku[it.key]?.[k] === undefined && store.common[k] === undefined) asks.set(k, { name: k, schema: ts.props[k] ?? {} });
    for (const [k, problem] of Object.entries(refill[it.key] ?? {})) {
      asks.set(k, { name: k, schema: ts.props[k] ?? {}, problem });
      if (!ts.required.includes(k) && !store.learned!.includes(k)) store.learned!.push(k);
      if (store.per_sku[it.key]) delete store.per_sku[it.key][k];
    }
  }
  if (asks.size) {
    const refillOnly = Object.keys(refill).length ? new Set(Object.keys(refill)) : null;
    const variants = (p.variants ?? []).map((v) => ({ sku: optionsKey(v.options), options: v.options })).filter((v) => !refillOnly || refillOnly.has(v.sku) || items.length > 1);
    const got = await aiAmazonFields({ productType, facts: factsOf(p), fields: [...asks.values()], variants });
    // Only what was asked is taken, and typed details always win.
    for (const [k, v] of Object.entries(got.common ?? {})) if (asks.has(k)) store.common[k] = v;
    // The AI may name a variation by its SKU or write "grey/s" for "Grey / S": match it to the variation either way.
    const flat = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, "");
    const keyOf = new Map<string, string>();
    for (const v of p.variants ?? []) {
      keyOf.set(flat(optionsKey(v.options)), optionsKey(v.options));
      keyOf.set(flat(v.sku), optionsKey(v.options));
    }
    keyOf.set(flat("_parent"), "_parent");
    const answers = Object.entries(got.per_sku ?? {});
    for (const [raw, m] of answers) {
      const key = keyOf.get(flat(raw)) ?? (answers.length === 1 && items.length === 1 ? items[0].key : raw);
      for (const [k, v] of Object.entries(m ?? {})) if (asks.has(k)) (store.per_sku[key] ??= {})[k] = v;
    }
    for (const [k, v] of typed) store.common[k] = [{ value: castValue(v, ts.props[k]) }];
    saveFill(p.productId, productType, store);
  }
  for (const it of items) {
    const typedKeys = typed.map(([k]) => k).filter((k) => !MANAGED.has(k) && !(it.parent && OFFER_ONLY.has(k)));
    for (const k of new Set([...neededFor(ctx, it, store), ...Object.keys(refill[it.key] ?? {}), ...also, ...typedKeys])) {
      const val = store.per_sku[it.key]?.[k] ?? store.common[k];
      if (val !== undefined && val !== null) it.attrs[k] = stamp(val, ts.props[k], mk);
    }
  }
}

/** Sends one item; if Amazon names details missing or wrong, fills them and sends it once more. */
/** The details an Amazon refusal is about: its attributeNames, else the names in its message ('Special Size' is required...) matched to the schema's titles. */
function refusedFields(ctx: Ctx, it: Item, errors: Issue[]) {
  const titles = Object.entries(ctx.ts.props).map(([k, v]) => [k, String((v as { title?: string }).title ?? "").toLowerCase()] as const);
  const fix: Record<string, string> = {};
  for (const e of errors) {
    const names = [...(e.attributeNames ?? [])];
    if (!names.length) {
      for (const m of e.message.matchAll(/'([^']+)'/g)) {
        const t = m[1].toLowerCase();
        const k = titles.find(([, title]) => title === t)?.[0] ?? t.replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
        if (k) names.push(k);
      }
    }
    for (const n of names) if (!MANAGED.has(n) && !(it.parent && OFFER_ONLY.has(n))) fix[n] = e.message;
  }
  return fix;
}

/** Takes out the parts of a detail Amazon said are not allowed for this item. True when anything was taken out. */
function dropRefusedParts(ctx: Ctx, it: Item, errors: Issue[]): boolean {
  const low = (x: unknown) => String(x ?? "").toLowerCase().trim();
  let dropped = false;
  for (const e of errors) {
    for (const { field, attribute } of refusedParts(e.message)) {
      const key = Object.entries(ctx.ts.props).find(([k, v]) => low((v as { title?: string }).title) === low(attribute) || k === low(attribute).replace(/[^a-z0-9]+/g, "_"))?.[0];
      const els = key ? (it.attrs[key] as Record<string, unknown>[] | undefined) : undefined;
      if (!key || !Array.isArray(els)) continue;
      const parts = (ctx.ts.props[key] as { items?: { properties?: Record<string, { title?: string }> } }).items?.properties ?? {};
      const short = low(field).replace(low(attribute).split(" ")[0], "").trim();
      const sub = Object.entries(parts).find(([k, v]) => low(v.title) === low(field) || low(v.title) === short || k === short.replace(/[^a-z0-9]+/g, "_"))?.[0];
      if (!sub) continue;
      for (const el of els) {
        if (el && sub in el) {
          delete el[sub];
          dropped = true;
        }
      }
    }
  }
  return dropped;
}

/** Sends one item; if Amazon names details missing or wrong, fills them and sends it again (up to twice). */
async function sendItem(ctx: Ctx, it: Item) {
  const { p, mk, productType } = ctx;
  await completeItems(ctx, [it]);
  let r = await putItem(p.accountId, it.sku, mk, productType, it.attrs);
  // "The field 'Bottoms Body Type' for the attribute 'Bottoms Size' is not allowed": leave that part out and send again.
  if (r.errors.length && dropRefusedParts(ctx, it, r.errors)) r = await putItem(p.accountId, it.sku, mk, productType, it.attrs);
  // Amazon refused the size (e.g. "the '4XL' on the field 'size' ... is not a valid value"): send the same Size
  // written the other ways Amazon has it, never a size the AI writes. The one Amazon takes is kept for next time.
  const size = ctx.sizeAlts?.get(it.sku);
  if (size) {
    const title = String((ctx.ts.props[size.key] as { title?: string } | undefined)?.title ?? size.key).toLowerCase();
    const aboutSize = (e: Issue) => (e.attributeNames ?? []).includes(size.key) || e.message.toLowerCase().includes(title) || e.message.includes(size.key);
    const prune = (x: Record<string, unknown>) => {
      const el = { ...x };
      if (ctx.ts.root) for (const part of notAllowedParts(ctx.ts.root, { ...it.attrs, [size.key]: [el] }, size.key)) delete el[part];
      return el;
    };
    let tried = 1;
    while (r.errors.some(aboutSize) && tried < size.alts.length) {
      it.attrs[size.key] = [prune(size.alts[tried++])];
      r = await putItem(p.accountId, it.sku, mk, productType, it.attrs);
    }
    if (r.errors.some(aboutSize)) {
      const shown = [...new Set(size.alts.map((a) => String(a.size)))].join(", ");
      throw new Error(`Amazon did not take the size "${size.raw}" written any of the ways it lists (${shown}). Amazon said: ${r.errors.filter(aboutSize).map((e) => e.message).join("; ")}`);
    }
    if (tried > 1 && !(it.attrs[size.key] as Record<string, unknown>[])[0].size_to) remember("amazon", productType, `${size.key}.size`, size.raw, String((it.attrs[size.key] as Record<string, unknown>[])[0].size));
  }
  for (let round = 0; round < 2 && r.errors.length; round++) {
    const fix = refusedFields(ctx, it, r.errors);
    // The size detail is set from the variation's own Size above, never rewritten by the AI.
    if (size) delete fix[size.key];
    if (!Object.keys(fix).length) break;
    // Missing here but already filled for the family (a value for every variation, or one for all): use it.
    // Anything else, or anything Amazon refused, is asked again for this item.
    const store = loadFill(p.productId, productType);
    const reuse = round === 0 ? Object.keys(fix).filter((n) => ctx.refilled.has(n) && !(n in it.attrs) && (store.per_sku[it.key]?.[n] ?? store.common[n]) !== undefined) : [];
    for (const n of reuse) delete fix[n];
    for (const n of Object.keys(fix)) ctx.refilled.add(n);
    await completeItems(ctx, [it], Object.keys(fix).length ? { [it.key]: fix } : {}, reuse);
    r = await putItem(p.accountId, it.sku, mk, productType, it.attrs);
  }
  if (r.status !== "ACCEPTED" || r.errors.length) throw new Error(r.errors.map((e) => e.message).join("; ") || r.status);
  return r.submissionId;
}

/** A product without variations whose listing gives its Size as one size ("One Size", "One Size (UK 4-6.5)"). */
function isOneSize(p: PublishInput): boolean {
  const attributes = Array.isArray(p.listing.attributes) ? (p.listing.attributes as { name: string; value: string }[]) : [];
  return attributes.some((x) => /^size$/i.test(String(x.name).trim()) && /^one[ -]?size\b/i.test(String(x.value).trim()));
}

export async function amazonPublish(p: PublishInput): Promise<PublishResult> {
  if (p.variants?.length) return amazonPublishFamily(p);
  const mk = market(p.accountId);
  if (p.price == null) throw new Error("Set a selling price first.");
  const { productType, ts } = await resolveProductType(p, mk);
  const ctx: Ctx = { p, mk, productType, ts, refilled: new Set() };
  const item: Item = {
    key: "item",
    sku: p.sku,
    attrs: {
      ...textAttrs(p, mk),
      ...offerAttrs(p, mk, { price: p.price, quantity: p.quantity, ean: p.ean ?? (p.master?.gtin as string | null | undefined), images: p.imageUrls }),
    },
  };
  let submissionId: string;
  let sizeProblem = "";
  try {
    // "One Size" is sent as Amazon's own code for it, looked up in its lists like a variation's Size. The AI does not
    // see those lists (they are too long), so it would write the words, which Amazon refuses.
    if (isOneSize(p)) {
      await completeItems(ctx, [item]);
      const { problems } = await setSizeDetails(ctx, [{ sku: p.sku, options: { Size: "One Size" }, price: p.price, quantity: p.quantity } as NonNullable<PublishInput["variants"]>[number]], [item]);
      sizeProblem = problems[p.sku] ?? "";
    }
    submissionId = await sendItem(ctx, item);
  } catch (e) {
    throw new Error(`Amazon needs changes: ${e instanceof Error ? e.message : e}${sizeProblem ? ` ${sizeProblem}` : ""} (Amazon product type sent: ${productType})`);
  }
  return { externalId: submissionId, url: `https://sellercentral.amazon.co.uk/inventory?search=${encodeURIComponent(p.sku)}`, offerId: productType };
}

// ---------- Variations (parent and child items) ----------

/** Amazon's name for each kind of variation ListFlow uses. */
const DIMENSION: Record<string, string> = {
  size: "SIZE", colour: "COLOR", color: "COLOR", style: "STYLE", material: "MATERIAL", pattern: "PATTERN", flavour: "FLAVOR", flavor: "FLAVOR",
  scent: "SCENT", pack: "ITEM_PACKAGE_QUANTITY", pack_size: "ITEM_PACKAGE_QUANTITY", quantity: "ITEM_PACKAGE_QUANTITY", number_of_items: "NUMBER_OF_ITEMS",
  capacity: "CAPACITY", length: "LENGTH", width: "WIDTH", wattage: "WATTAGE", shape: "SHAPE", model: "MODEL",
};
const dimOf = (name: string) => {
  const k = name.toLowerCase().trim().replace(/[^a-z0-9]+/g, "_");
  return DIMENSION[k] ?? k.toUpperCase();
};
/** The attribute that carries one variation value on the item (e.g. Size → size, Colour → color). */
const ATTR_FOR: Record<string, string> = { SIZE: "size", COLOR: "color", STYLE: "style", MATERIAL: "material", PATTERN: "pattern", FLAVOR: "flavor", SCENT: "scent", ITEM_PACKAGE_QUANTITY: "item_package_quantity", NUMBER_OF_ITEMS: "number_of_items" };
const NUMERIC = new Set(["ITEM_PACKAGE_QUANTITY", "NUMBER_OF_ITEMS"]);
const norm = (t: string) => t.toUpperCase().replace(/_NAME\b/g, "").replace(/COLOUR/g, "COLOR");

/** Picks the allowed theme whose parts match the product's variation names (Size and Colour → SIZE/COLOR). */
export function pickTheme(dims: string[], allowed: string[]): string | null {
  const want = [...new Set(dims)].sort().join("|");
  const exact = allowed.find((t) => [...new Set(norm(t).split("/"))].sort().join("|") === want);
  if (exact) return exact;
  if (allowed.length) return null;
  // No schema to check against: Amazon's common names.
  const order = ["SIZE", "COLOR"];
  return [...dims].sort((a, b) => (order.indexOf(a) + 1 || 9) - (order.indexOf(b) + 1 || 9)).join("/");
}

const WAIST = /^waist( size)?$/i;
const LEG = /^(inside |inner )?leg( length)?$|^inseam( length)?$/i;
/** "30W x 29L": the waist and the leg. Null for any other size. */
export function waistLeg(size: string): { waist: string; leg: string } | null {
  const m = size.trim().match(/^(\d+(?:\.\d+)?)W x (\d+(?:\.\d+)?)L$/i);
  return m ? { waist: m[1], leg: m[2] } : null;
}
/**
 * Amazon's trousers vary by Colour and Size, with the waist and leg both inside Size. A product with a Waist and a
 * Leg choice is sent with one Size, "30W x 29L". Every other product is left as it is.
 */
export function joinWaistLeg<T extends { options: Record<string, string> }>(variants: T[]): T[] {
  const names = [...new Set(variants.flatMap((v) => Object.keys(v.options)))];
  const w = names.find((n) => WAIST.test(n.trim()));
  const l = names.find((n) => LEG.test(n.trim()));
  if (!w || !l || names.some((n) => dimOf(n) === "SIZE")) return variants;
  const num = (x: string) => x.match(/\d+(?:\.\d+)?/)?.[0];
  if (!variants.every((v) => num(v.options[w] ?? "") && num(v.options[l] ?? ""))) return variants;
  return variants.map((v) => {
    const { [w]: waist, [l]: leg, ...rest } = v.options;
    return { ...v, options: { ...rest, Size: `${num(waist)}W x ${num(leg)}L` } };
  });
}

type SizeProp = { items?: { properties?: Record<string, { enum?: string[]; enumNames?: string[] }> } };

/**
 * Sets the size inside every size detail with a list of sizes (apparel_size, footwear_size...) from each variation's Size.
 * Amazon allows only some sizes for each size system, size class, age range and gender (its rules in the schema),
 * so the size is matched against the list that applies to that child; where the Size is not on it, another
 * size system or class whose list has it is used. Returns, by SKU, the children whose Size Amazon has no value for.
 */
/**
 * A size that covers two sizes (a hat in "S/M (58-59cm)") goes to Amazon as from S (size) to M (size_to). Every way its
 * lists have it, letter sizes and the size system set first. Empty when this detail has no "to" part or not these sizes.
 */
export function pairSizes(root: unknown, attrs: Record<string, unknown>, key: string, props: Record<string, { enum?: string[]; enumNames?: string[] }>, raw: string, base: Record<string, unknown>): Record<string, unknown>[] {
  const pair = props.size_to ? sizePair(raw) : null;
  if (!pair) return [];
  const find = (el: Record<string, unknown>, field: string, want: string): string | null => {
    const all = props[field]?.enum ?? [];
    const rule = root ? allowedFor(root, { ...attrs, [key]: [el] }, key, field) : null;
    const shown = props[field]?.enumNames?.length === all.length ? props[field]!.enumNames! : all;
    return (rule?.codes ?? all).find((c) => sameSize(want, c) || sameSize(want, rule?.names[c] ?? shown[all.indexOf(c)] ?? c)) ?? null;
  };
  const first = <T,>(list: T[], front: (x: T) => boolean) => [...list.filter(front), ...list.filter((x) => !front(x))];
  const systems = props.size_system?.enum ?? [];
  const classes = props.size_class?.enum ?? [];
  const out: Record<string, unknown>[] = [];
  for (const sys of systems.length ? first(first(systems, (x) => /uk|as4/i.test(x)), (x) => x === base.size_system) : [undefined]) {
    for (const cls of classes.length ? first(classes, (x) => x === "alpha") : [undefined]) {
      const el: Record<string, unknown> = { ...base, ...(sys ? { size_system: sys } : {}), ...(cls ? { size_class: cls } : {}) };
      const okClasses = cls && root ? allowedFor(root, { ...attrs, [key]: [el] }, key, "size_class")?.codes : null;
      if (okClasses && !okClasses.includes(cls!)) continue;
      const from = find(el, "size", pair[0]);
      if (!from) continue;
      const to = find({ ...el, size: from }, "size_to", pair[1]);
      if (to) out.push({ ...el, size: from, size_to: to });
    }
  }
  return out;
}

type SizeResult = { problems: Record<string, string>; checks: ValueCheck[] };
async function setSizeDetails(ctx: Ctx, variants: NonNullable<PublishInput["variants"]>, children: Item[]): Promise<SizeResult> {
  const { ts, mk, productType } = ctx;
  const problems: Record<string, string> = {};
  const checks: ValueCheck[] = [];
  const sizeName = Object.keys(variants[0]?.options ?? {}).find((n) => dimOf(n) === "SIZE");
  if (!sizeName) return { problems, checks };
  const keys = Object.entries(ts.props)
    .filter(([k, v]) => k !== "size" && (v as SizeProp).items?.properties?.size)
    .map(([k]) => k)
    .filter((k) => ts.required.includes(k) || children.some((c) => k in c.attrs));
  for (const key of keys) {
    const props = (ts.props[key] as SizeProp).items!.properties!;
    const codes = props.size!.enum ?? [];
    const names = props.size!.enumNames?.length === codes.length ? props.size!.enumNames! : codes;
    const nameOf = (c: string, extra: Record<string, string>) => extra[c] ?? names[codes.indexOf(c)] ?? c;
    const values = [...new Set(variants.map((v) => v.options[sizeName]).filter(Boolean).map((x) => waistLeg(x)?.waist ?? x))];
    // Match against the names Amazon shows ("XX-Large", "5-6 Years") and the codes ("xx_l", "5_6_years").
    const byName = codes.length ? await toAccepted("amazon", productType, `${key}.size`, values, [...names, ...codes]) : {};
    const classes = props.size_class?.enum ?? [];
    const systems = props.size_system?.enum ?? [];
    for (const [i, v] of variants.entries()) {
      const full = v.options[sizeName];
      if (!full) continue;
      // A waist and leg size: the waist is matched as the size, the leg goes in its own part.
      const wl = waistLeg(full);
      const raw = wl?.waist ?? full;
      const hit = byName[raw];
      const idx = names.indexOf(hit) >= 0 ? names.indexOf(hit) : codes.indexOf(hit);
      const old = ((children[i].attrs[key] as Record<string, unknown>[] | undefined)?.[0] ?? {}) as Record<string, unknown>;
      const label = idx >= 0 ? names[idx] + codes[idx] : raw;
      const cls = wl ? (classes.find((x) => /waist.*inseam/i.test(x)) ?? classes.find((x) => /waist/i.test(x)) ?? "numeric") : /year|month|age/i.test(label) ? "age" : /^(uk\s*)?\d+(\.\d+)?$/i.test(String(raw).trim()) ? "numeric" : "alpha";
      const next: Record<string, unknown> = { ...old, marketplace_id: mk.id };
      delete next.size;
      delete next.size_to;
      if (classes.includes(cls)) next.size_class = cls;
      else if (classes.length && !classes.includes(String(next.size_class))) next.size_class = classes[0];
      if (systems.length && !systems.includes(String(next.size_system))) next.size_system = systems.find((x) => /uk|as4/i.test(x)) ?? systems[0];
      if (props.body_type?.enum?.length && !props.body_type.enum.includes(String(old.body_type))) next.body_type = props.body_type.enum.includes("regular") ? "regular" : props.body_type.enum[0];
      if (props.height_type?.enum?.length && !props.height_type.enum.includes(String(old.height_type))) next.height_type = props.height_type.enum.includes("regular") ? "regular" : props.height_type.enum[0];

      const field = String((ts.props[key] as { title?: string }).title || key);
      const check = { field, value: raw, mustMatch: true, channel: "amazon", category: productType, aspect: `${key}.size` };
      const pairs = pairSizes(ts.root, children[i].attrs, key, props, raw, next);
      if (pairs.length) {
        children[i].attrs[key] = [pairs[0]];
        (ctx.sizeAlts ??= new Map()).set(v.sku, { key, raw, alts: pairs.slice(0, 8) });
        const sent = `${pairs[0].size} to ${pairs[0].size_to}`;
        if (!checks.some((c) => c.value === raw && c.aspect === check.aspect)) checks.push({ ...check, sentAs: sent, options: [sent] });
        continue;
      }

      // The size system and class as set first, then the others (UK ones first), until one's list has this Size.
      const sysTry = [...new Set([next.size_system, ...systems.filter((x) => /uk|as4/i.test(x)), ...systems].filter(Boolean))] as (string | undefined)[];
      const clsTry = [...new Set([next.size_class, cls, ...classes].filter((x) => !classes.length || classes.includes(String(x))))] as (string | undefined)[];
      if (!sysTry.length) sysTry.push(undefined);
      if (!clsTry.length) clsTry.push(undefined);
      const listFor = (sys?: string, c?: string) => {
        const tryItem = { ...next, ...(sys ? { size_system: sys } : {}), ...(c ? { size_class: c } : {}) };
        const rule = ts.root ? allowedFor(ts.root, { ...children[i].attrs, [key]: [tryItem] }, key, "size") : null;
        return { tryItem, allowed: rule?.codes ?? codes, extra: rule?.names ?? {} };
      };
      let chosen: Record<string, unknown> | null = null;
      let first: ReturnType<typeof listFor> | null = null;
      for (const sys of sysTry) {
        for (const c of clsTry) {
          const { tryItem, allowed, extra } = listFor(sys, c);
          first ??= { tryItem, allowed, extra };
          if (!allowed.length) continue;
          let code = idx >= 0 && allowed.includes(codes[idx]) ? codes[idx] : null;
          if (!code && hit && allowed.includes(hit)) code = hit;
          if (!code) {
            const labels = allowed.map((x) => nameOf(x, extra));
            if (hit && labels.includes(hit)) code = allowed[labels.indexOf(hit)];
          }
          if (!code) {
            const labels = allowed.map((x) => nameOf(x, extra));
            const m = matchByRules(raw, [...labels, ...allowed], false);
            if (m) code = allowed.includes(m) ? m : allowed[labels.indexOf(m)];
          }
          if (code) {
            chosen = { ...tryItem, size: code };
            break;
          }
        }
        if (chosen) break;
      }
      // Nothing by rules: the AI picks from the list for the size system and class set first.
      if (!chosen && first?.allowed.length) {
        const { tryItem, allowed, extra } = first;
        const labels = allowed.map((x) => nameOf(x, extra));
        const got = (await toAccepted("amazon", productType, `${key}.size ${tryItem.size_system ?? ""} ${tryItem.size_class ?? ""}`.trim(), [raw], [...labels, ...allowed]))[raw];
        const code = allowed.includes(got) ? got : labels.includes(got) ? allowed[labels.indexOf(got)] : null;
        if (code) chosen = { ...tryItem, size: code };
      }
      // Every other size code that is the same Size (4XL: 4x_l, 4x...), with each size system and class, in case
      // Amazon refuses the first: its rules can depend on details only it knows, so the next one is tried then.
      if (chosen && wl && props.inseam_size) {
        const all = props.inseam_size.enum ?? [];
        const shown = props.inseam_size.enumNames?.length === all.length ? props.inseam_size.enumNames! : all;
        const rule = ts.root ? allowedFor(ts.root, { ...children[i].attrs, [key]: [chosen] }, key, "inseam_size") : null;
        const list = rule?.codes ?? all;
        const labels = list.map((x) => rule?.names?.[x] ?? shown[all.indexOf(x)] ?? x);
        const m = matchByRules(wl.leg, [...labels, ...list], false);
        const leg = !list.length ? wl.leg : m === null ? null : list.includes(m) ? m : list[labels.indexOf(m)];
        if (leg) chosen = { ...chosen, inseam_size: leg };
        else {
          problems[v.sku] = `Amazon has no leg length "${wl.leg}" for this item. It takes: ${labels.slice(0, 30).join(", ")}.`;
          const aspect = `${key}.inseam_size`;
          if (!checks.some((c) => c.value === wl.leg && c.aspect === aspect)) checks.push({ ...check, field: "Leg", value: wl.leg, aspect, sentAs: null, options: labels });
        }
      }
      if (chosen) {
        const alts = [chosen];
        const seen = new Set([JSON.stringify(chosen)]);
        const add = (x: Record<string, unknown>) => {
          const k = JSON.stringify(x);
          if (!seen.has(k)) (seen.add(k), alts.push(x));
        };
        for (const sys of sysTry) {
          for (const c of clsTry) {
            const { tryItem, allowed, extra } = listFor(sys, c);
            for (const code of allowed) if (sameSize(raw, code) || sameSize(raw, nameOf(code, extra))) add({ ...tryItem, size: code, ...(chosen.inseam_size ? { inseam_size: chosen.inseam_size } : {}) });
          }
        }
        for (const code of codes) if (sameSize(raw, code) || sameSize(raw, nameOf(code, {}))) add({ ...(chosen as Record<string, unknown>), size: code });
        (ctx.sizeAlts ??= new Map()).set(v.sku, { key, raw, alts: alts.slice(0, 8) });
      }
      if (chosen) {
        children[i].attrs[key] = [chosen];
        // Parts this size class does not take (e.g. Body Type for a waist size) are left out, or Amazon refuses the child.
        if (ts.root) for (const part of notAllowedParts(ts.root, children[i].attrs, key)) delete chosen[part];
        const sent = nameOf(String(chosen.size), listFor(chosen.size_system as string, chosen.size_class as string).extra);
        if (sent !== raw && !checks.some((c) => c.value === raw && c.aspect === check.aspect)) {
          const l = listFor(chosen.size_system as string, chosen.size_class as string);
          checks.push({ ...check, sentAs: sent, options: l.allowed.map((x) => nameOf(x, l.extra)) });
        }
      } else if (first?.allowed.length) {
        const shown = first.allowed.map((x) => nameOf(x, first!.extra));
        problems[v.sku] = `Amazon has no size "${raw}" for this item. Change the Size to one Amazon takes, e.g. ${shown.slice(0, 30).join(", ")}${shown.length > 30 ? "..." : ""}.`;
        if (!checks.some((c) => c.value === raw && c.aspect === check.aspect)) checks.push({ ...check, sentAs: null, options: shown });
      }
    }
  }
  return { problems, checks };
}

/** The parent and child items of a variation family, with every detail worked out, ready to send. */
async function buildFamily(input: PublishInput) {
  const p = { ...input, variants: joinWaistLeg(input.variants!) };
  const mk = market(p.accountId);
  const mp = mk.id;
  const variants = p.variants;
  const names = [...new Set(variants.flatMap((x) => Object.keys(x.options)))];
  const { productType, ts } = await resolveProductType(p, mk, names.map(dimOf));
  const theme = pickTheme(names.map(dimOf), ts.themes);
  if (!theme) {
    throw new Error(
      `Amazon's ${productType} category does not allow variations by ${names.join(" and ")}. It allows: ${ts.themes.join(", ") || "none"}. Change the variation names or the Amazon category.`,
    );
  }
  for (const x of variants) if (x.price == null && p.price == null) throw new Error(`Set a price for variation ${x.sku}.`);
  const ctx: Ctx = { p, mk, productType, ts, refilled: new Set() };

  const base = textAttrs(p, mk);
  const themeAttr = { variation_theme: [{ name: theme }] };
  const parentSku = p.sku;

  // The parent holds the title, text and photos; it is never bought itself, so no price, stock or barcode.
  const parent: Item = { key: "_parent", sku: parentSku, parent: true, attrs: { ...base, ...imageAttrs(p.imageUrls, mp), ...themeAttr, parentage_level: [{ value: "parent", marketplace_id: mp }] } };
  // One child per variation, linked to the parent, with its own price, stock, barcode and colour photos.
  // Where Amazon's category has a list of values for a variation detail, use its value (e.g. Gray → Grey).
  const accepted: Record<string, Record<string, string>> = {};
  for (const n of names) {
    const attr = ATTR_FOR[dimOf(n)] ?? n.toLowerCase().replace(/[^a-z0-9]+/g, "_");
    const vp = (ts.props[attr] as { items?: { properties?: { value?: { enum?: unknown[] } } } } | undefined)?.items?.properties?.value;
    const list = (vp?.enum ?? []).map(String);
    if (list.length) accepted[n] = await toAccepted("amazon", productType, attr, [...new Set(variants.map((x) => x.options[n]).filter(Boolean))], list);
  }
  const children: Item[] = variants.map((x) => {
    const own: Record<string, unknown> = {};
    for (const [n, raw] of Object.entries(x.options)) {
      const val = accepted[n]?.[raw] ?? raw;
      const d = dimOf(n);
      const attr = ATTR_FOR[d] ?? n.toLowerCase().replace(/[^a-z0-9]+/g, "_");
      own[attr] = NUMERIC.has(d) ? [{ value: Number(val) || val, marketplace_id: mp }] : [{ value: val, language_tag: mk.lang, marketplace_id: mp }];
    }
    const label = Object.values(x.options).filter(Boolean).join(", ");
    return {
      key: optionsKey(x.options),
      sku: x.sku,
      attrs: {
        ...base,
        item_name: [{ value: `${String(p.listing.title)}${label ? ` (${label})` : ""}`.slice(0, 200), language_tag: mk.lang, marketplace_id: mp }],
        ...own,
        ...offerAttrs(p, mk, { price: (x.price ?? p.price)!, quantity: x.quantity, ean: x.ean, images: x.imageUrls?.length ? x.imageUrls : x.imageUrl ? [x.imageUrl, ...p.imageUrls] : p.imageUrls }),
        ...themeAttr,
        parentage_level: [{ value: "child", marketplace_id: mp }],
        child_parent_sku_relationship: [{ child_relationship_type: "variation", parent_sku: parentSku, marketplace_id: mp }],
      },
    };
  });

  // Every required detail for the whole family is worked out in one go, before anything is sent.
  await completeItems(ctx, [parent, ...children]);
  // Each child's size details (apparel_size and the like) come from its own Size, never from a guess:
  // two children with the same size and colour are shown by Amazon as one, hiding the others.
  // One size in several colours: every child gets Amazon's code for One Size.
  const oneSize = !names.some((n) => dimOf(n) === "SIZE") && isOneSize(p);
  const sizes = await setSizeDetails(ctx, oneSize ? variants.map((v) => ({ ...v, options: { Size: "One Size", ...v.options } })) : variants, children);
  return { ctx, parent, children, sizes, accepted, names, parentSku, productType, ts };
}

async function amazonPublishFamily(p: PublishInput): Promise<PublishResult> {
  const variants = p.variants!;
  const { ctx, parent, children, sizes, parentSku, productType } = await buildFamily(p);
  const sizeProblems = sizes.problems;

  let parentId = "";
  try {
    parentId = await sendItem(ctx, parent);
  } catch (e) {
    throw new Error(`Amazon needs changes on the main (parent) listing: ${e instanceof Error ? e.message : e} (Amazon product type sent: ${productType})`);
  }
  const problems: string[] = [];
  for (const c of children) {
    if (sizeProblems[c.sku]) {
      problems.push(`${c.sku} (${c.key}): ${sizeProblems[c.sku]}`);
      continue;
    }
    try {
      await sendItem(ctx, c);
    } catch (e) {
      problems.push(`${c.sku} (${c.key}): ${e instanceof Error ? e.message : e}`);
    }
  }
  if (problems.length) {
    throw new Error(`Amazon took the main listing but ${problems.length} of ${variants.length} variations need changes. ${problems.join(" | ")}`.slice(0, 1500));
  }
  return { externalId: parentId, url: `https://sellercentral.amazon.co.uk/inventory?search=${encodeURIComponent(parentSku)}`, offerId: productType };
}


/** The product's variation values Amazon's category does not take as they are: what is sent instead, or that nothing matches. */
export async function amazonCheckValues(p: PublishInput): Promise<ValueCheck[]> {
  if (!p.variants?.length) return [];
  const { accepted, names, sizes, productType, ts } = await buildFamily(p);
  const rows: ValueCheck[] = [];
  for (const n of names) {
    const map = accepted[n];
    if (!map) continue;
    const attr = ATTR_FOR[dimOf(n)] ?? n.toLowerCase().replace(/[^a-z0-9]+/g, "_");
    const list = ((ts.props[attr] as { items?: { properties?: { value?: { enum?: unknown[] } } } } | undefined)?.items?.properties?.value?.enum ?? []).map(String);
    for (const [v, to] of Object.entries(map)) {
      if (to === v && list.includes(v)) continue;
      rows.push({ field: n, value: v, sentAs: list.includes(to) ? to : null, mustMatch: true, channel: "amazon", category: productType, aspect: attr, options: list.slice(0, 500) });
    }
  }
  return [...rows, ...sizes.checks];
}

// ---------- Checking a variation family on Amazon ----------

type ItemView = {
  sku: string;
  summaries?: { asin?: string; status?: string[]; itemName?: string }[];
  issues?: Issue[];
  relationships?: { relationships?: { type?: string; parentSkus?: string[]; childSkus?: string[]; variationTheme?: { theme?: string } }[] }[];
  attributes?: Record<string, { value?: unknown }[]>;
};

async function getItem(accountId: number, sku: string): Promise<ItemView | null> {
  const mk = market(accountId);
  try {
    return await call<ItemView>(
      accountId,
      `/listings/2021-08-01/items/${seller(accountId)}/${encodeURIComponent(sku)}?marketplaceIds=${mk.id}&issueLocale=${mk.lang}&includedData=summaries,issues,relationships,attributes`,
    );
  } catch (e) {
    if ((e as { status?: number }).status === 404) return null;
    throw e;
  }
}

/** What Amazon holds now for a parent and its children: ASINs, links to the parent, the theme and any problems. */
export async function amazonCheckFamily(accountId: number, parentSku: string, children: { sku: string; label: string }[]) {
  const lines: string[] = [];
  const parent = await getItem(accountId, parentSku);
  if (!parent) return `Amazon has no listing with the main SKU ${parentSku} yet. Press Publish again.`;
  const rel = parent.relationships?.flatMap((r) => r.relationships ?? []) ?? [];
  const theme = rel.find((r) => r.variationTheme?.theme)?.variationTheme?.theme ?? (parent.attributes?.variation_theme?.[0] as { name?: string } | undefined)?.name;
  const pAsin = parent.summaries?.[0]?.asin;
  const pErr = (parent.issues ?? []).filter((i) => i.severity === "ERROR");
  lines.push(`Main listing ${parentSku}: ${pAsin ? `ASIN ${pAsin}` : "no ASIN yet (still being processed)"}${theme ? `, variation theme ${theme}` : ", no variation theme"}${pErr.length ? `. Problems: ${pErr.map((i) => i.message).join("; ")}` : ""}.`);
  let linked = 0;
  let withAsin = 0;
  const missing: string[] = [];
  const notLinked: string[] = [];
  const problems = new Map<string, string[]>();
  const shown = new Map<string, string[]>();
  for (const c of children) {
    const it = await getItem(accountId, c.sku);
    if (!it) {
      missing.push(c.label);
      continue;
    }
    if (it.summaries?.[0]?.asin) withAsin++;
    const parents = (it.relationships ?? []).flatMap((r) => r.relationships ?? []).flatMap((r) => r.parentSkus ?? []);
    if (parents.includes(parentSku)) linked++;
    else notLinked.push(c.label);
    for (const i of (it.issues ?? []).filter((x) => x.severity === "ERROR")) problems.set(i.message, [...(problems.get(i.message) ?? []), c.label]);
    // What Amazon tells the variations apart by: colour and size as they are stored there.
    const a = it.attributes ?? {};
    const first = (k: string) => {
      const x = a[k]?.[0] as Record<string, unknown> | undefined;
      return x ? String(x.value ?? x.size ?? "") : "";
    };
    const sig = [first("color"), first("apparel_size") || first("size"), first("style")].join(" / ");
    shown.set(sig, [...(shown.get(sig) ?? []), c.label]);
  }
  for (const [sig, who] of shown) if (who.length > 1) lines.push(`Amazon has the same colour and size (${sig}) for ${who.join(", ")}, so it shows only one of them. Press Publish again to send each its own size.`);
  lines.push(`${children.length} variations: ${withAsin} have an ASIN, ${linked} are linked to the main listing.`);
  if (missing.length) lines.push(`Not on Amazon: ${missing.slice(0, 8).join(", ")}${missing.length > 8 ? ` and ${missing.length - 8} more` : ""}.`);
  if (notLinked.length && notLinked.length !== missing.length) lines.push(`Not linked yet: ${notLinked.filter((x) => !missing.includes(x)).slice(0, 8).join(", ")}.`);
  for (const [m, who] of problems) lines.push(`${m} (${who.length === children.length ? "all variations" : who.slice(0, 5).join(", ") + (who.length > 5 ? "..." : "")})`);
  if (!problems.size && !pErr.length && linked < children.length && !missing.length) lines.push("No problems reported: Amazon is usually still linking them. Check again in an hour.");
  return lines.join(" ");
}

// ---------- Stock ----------

export async function amazonUpdateStock(accountId: number, items: { sku: string; quantity: number; productType?: string | null }[]) {
  for (const it of items) {
    await call(accountId, `/listings/2021-08-01/items/${seller(accountId)}/${encodeURIComponent(it.sku)}?marketplaceIds=${market(accountId).id}`, {
      method: "PATCH",
      json: {
        productType: it.productType || "PRODUCT",
        patches: [{ op: "replace", path: "/attributes/fulfillment_availability", value: [{ fulfillment_channel_code: "DEFAULT", quantity: Math.max(0, it.quantity) }] }],
      },
    });
  }
}

// ---------- Orders ----------

type AmzOrder = { AmazonOrderId: string; PurchaseDate: string; OrderStatus: string; OrderTotal?: { Amount: string }; FulfillmentChannel?: string; ShipServiceLevel?: string; LatestShipDate?: string };
type AmzItem = { OrderItemId: string; SellerSKU?: string; Title?: string; QuantityOrdered: number; ItemPrice?: { Amount: string } };
type AmzAddress = { Name?: string; AddressLine1?: string; AddressLine2?: string; AddressLine3?: string; City?: string; County?: string; StateOrRegion?: string; PostalCode?: string; CountryCode?: string; Phone?: string };

/** Orders to send placed since then. Ones already in ListFlow come back without items or address, for their dispatch-by time only. */
export async function amazonFetchOrders(accountId: number, since: Date): Promise<NormalOrder[]> {
  const out: NormalOrder[] = [];
  const seen = db().prepare(`SELECT 1 FROM orders o LEFT JOIN accounts a ON a.id = o.account_id WHERE o.order_ref = ? AND (a.channel = 'amazon' OR o.account_id IS NULL) LIMIT 1`);
  let next: string | undefined;
  for (let page = 0; page < 20; page++) {
    const q = next
      ? `NextToken=${encodeURIComponent(next)}&MarketplaceIds=${market(accountId).id}`
      : `MarketplaceIds=${market(accountId).id}&CreatedAfter=${encodeURIComponent(since.toISOString())}&OrderStatuses=Unshipped,PartiallyShipped`;
    const r = await call<{ payload: { Orders: AmzOrder[]; NextToken?: string } }>(accountId, `/orders/v0/orders?${q}`);
    for (const o of r.payload.Orders) {
      if (o.FulfillmentChannel === "AFN") continue; // Fulfilled by Amazon: nothing for you to ship
      if (seen.get(o.AmazonOrderId)) {
        out.push({ order_ref: o.AmazonOrderId, order_date: o.PurchaseDate, ship_by: o.LatestShipDate, items: [] });
        continue;
      }
      const items = await call<{ payload: { OrderItems: AmzItem[] } }>(accountId, `/orders/v0/orders/${o.AmazonOrderId}/orderItems`);
      // The address needs Amazon's approval for buyer data (the "Direct-to-Consumer Shipping" role).
      const addr = await call<{ payload: { ShippingAddress?: AmzAddress } }>(accountId, `/orders/v0/orders/${o.AmazonOrderId}/address`).catch(() => ({ payload: {} as { ShippingAddress?: AmzAddress } }));
      const a = addr.payload.ShippingAddress ?? {};
      out.push({
        order_ref: o.AmazonOrderId,
        order_date: o.PurchaseDate,
        buyer_name: a.Name,
        address1: a.AddressLine1,
        address2: a.AddressLine2,
        address3: a.AddressLine3,
        city: a.City,
        county: a.County || a.StateOrRegion,
        postcode: a.PostalCode,
        country: a.CountryCode,
        phone: a.Phone,
        shipping_service: o.ShipServiceLevel,
        total: o.OrderTotal ? Number(o.OrderTotal.Amount) : null,
        ship_by: o.LatestShipDate,
        items: items.payload.OrderItems.map((i) => ({
          sku: i.SellerSKU,
          title: i.Title,
          qty: i.QuantityOrdered,
          price: i.ItemPrice ? Number(i.ItemPrice.Amount) / Math.max(1, i.QuantityOrdered) : null,
          external_line_id: i.OrderItemId,
        })),
      });
    }
    next = r.payload.NextToken;
    if (!next) break;
  }
  return out;
}

// ---------- Dispatched on the marketplace itself ----------

/** Which of these orders Amazon already shows as fully dispatched or cancelled. The older Orders API has no tracking numbers; the 2026 one gives them per order. */
export async function amazonDispatched(accountId: number, orders: OpenOrder[]): Promise<Dispatched[]> {
  const refs = orders.map((o) => o.order_ref).filter((r) => /^\d{3}-\d{7}-\d{7}$/.test(r));
  const done = (await inGroups(refs, 50, async (g) => (await call<{ payload: { Orders?: AmzOrder[] } }>(accountId, `/orders/v0/orders?MarketplaceIds=${market(accountId).id}&AmazonOrderIds=${g.join(",")}`)).payload.Orders ?? []))
    .filter((o) => o.OrderStatus === "Shipped" || o.OrderStatus === "Canceled");
  type Package = { trackingNumber?: string; carrier?: string; shipTime?: string; packageStatus?: { status?: string } };
  const out: Dispatched[] = [];
  for (const o of done) {
    if (o.OrderStatus === "Canceled") {
      out.push({ order_ref: o.AmazonOrderId, state: "cancelled" });
      continue;
    }
    try {
      const r = await call<{ order?: { packages?: Package[] } }>(accountId, `/orders/2026-01-01/orders/${o.AmazonOrderId}?includedData=PACKAGES`);
      const sent = (r.order?.packages ?? []).filter((p) => p.packageStatus?.status !== "CANCELLED");
      const p = sent.find((x) => x.trackingNumber) ?? sent[0];
      out.push({ order_ref: o.AmazonOrderId, shipped_at: p?.shipTime, tracking: p?.trackingNumber, carrier: p?.carrier });
    } catch (e) {
      out.push({ order_ref: o.AmazonOrderId, problem: e instanceof Error ? e.message : String(e) });
    }
  }
  return out;
}

// ---------- Tracking ----------

export async function amazonSendTracking(
  accountId: number,
  order: { order_ref: string; tracking_number: string; carrier: string | null; shipped_at: string | null },
  lines: { external_line_id: string | null; qty: number }[],
) {
  const orderItems = lines.filter((l) => l.external_line_id).map((l) => ({ orderItemId: l.external_line_id!, quantity: l.qty }));
  if (!orderItems.length) throw new Error("This order has no Amazon item numbers (it was imported from a file).");
  await call(accountId, `/orders/v0/orders/${order.order_ref}/shipmentConfirmation`, {
    method: "POST",
    json: {
      marketplaceId: market(accountId).id,
      packageDetail: {
        packageReferenceId: "1",
        carrierCode: carrierFor("amazon", order.carrier),
        trackingNumber: order.tracking_number,
        shipDate: new Date(order.shipped_at ? order.shipped_at.replace(" ", "T") + "Z" : Date.now()).toISOString(),
        orderItems,
      },
    },
  });
}


// ---------- Category search ----------

/** Amazon product types that match some words. */
export async function amazonFindProductTypes(accountId: number, q: string) {
  const mp = market(accountId).id;
  const r = await call<{ productTypes?: { name: string; displayName?: string }[] }>(
    accountId,
    `/definitions/2020-09-01/productTypes?marketplaceIds=${mp}&keywords=${encodeURIComponent(q.split(/[^A-Za-z0-9]+/).filter(Boolean).join(","))}`,
  );
  return (r.productTypes ?? []).slice(0, 10).map((t) => ({ value: t.name, label: t.displayName ? `${t.displayName} (${t.name})` : t.name }));
}

// ---------- Deleting a listing ----------

/** Deletes the listing for each SKU (variations first, then the parent). A SKU Amazon no longer holds counts as gone. */
export async function amazonRemove(accountId: number, skus: string[]) {
  const mk = market(accountId);
  for (const sku of skus) {
    await call(accountId, `/listings/2021-08-01/items/${seller(accountId)}/${encodeURIComponent(sku)}?marketplaceIds=${mk.id}`, { method: "DELETE" }).catch((e) => {
      if ((e as { status?: number }).status === 404) return null;
      throw new Error(`Amazon refused deleting ${sku}: ${e instanceof Error ? e.message : e}`);
    });
  }
}

/** Items in Amazon's catalogue for these words, best match first, and their brands. */
export async function amazonSearch(accountId: number, query: string): Promise<{ items: { title: string; url: string; seller: string }[]; brands: string[] }> {
  const mk = market(accountId);
  const words = query.replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  if (!words) return { items: [], brands: [] };
  const r = await call<{ items?: { asin?: string; summaries?: { itemName?: string; brand?: string }[] }[] }>(
    accountId, `/catalog/2022-04-01/items?marketplaceIds=${mk.id}&keywords=${encodeURIComponent(words)}&includedData=summaries&pageSize=20`);
  const items = (r.items ?? []).map((i) => ({ asin: String(i.asin ?? ""), title: String(i.summaries?.[0]?.itemName ?? ""), brand: String(i.summaries?.[0]?.brand ?? "") }));
  return {
    // The brand stands for the seller, so one brand's many listings count once.
    items: items.map((i) => ({ title: i.title, url: i.asin ? `https://www.amazon.co.uk/dp/${i.asin}` : "", seller: i.brand.toLowerCase() })),
    brands: [...new Set(items.map((i) => i.brand).filter(Boolean))],
  };
}

// ---------- Shared with the A+ content connector ----------

export const amazonMarket = market;
export const amazonCall = call;
export const amazonToken = token;

/** ASIN of each SKU on this account (null while Amazon has not given one yet). */
export async function amazonAsins(accountId: number, skus: string[]): Promise<Record<string, string | null>> {
  const out: Record<string, string | null> = {};
  for (const sku of skus) out[sku] = (await getItem(accountId, sku))?.summaries?.[0]?.asin ?? null;
  return out;
}
