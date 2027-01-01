import crypto from "node:crypto";
import { getSettings } from "../settings";
import { matchByRules, toAccepted } from "../valueMatch";
import { audiencesIn, sameAudience } from "../audience";
import { api, ApiError, carrierFor, ebayPackage, inGroups, type Dispatched, type OpenOrder, readCreds, saveCreds, type ChannelField, type PublishInput, type ValueCheck, type PublishResult } from "./common";
import type { NormalOrder } from "../orders";
import { db } from "../db";
import { eanFor } from "../skus";
import { ebayKeys } from "../ebayKeys";
import { COLOUR_PHOTO_MAX } from "../colourPhotos";
import { packOf, samePack } from "../packSize";

// eBay Sell APIs (Inventory, Fulfillment, Account, Taxonomy), eBay UK.
// App keys: Settings → Channels and integration → eBay keys (stored encrypted), or Railway Variables.
// Each eBay account signs in once (OAuth); its refresh token is stored encrypted.

const SANDBOX = process.env.EBAY_ENV === "sandbox";
const API = SANDBOX ? "https://api.sandbox.ebay.com" : "https://api.ebay.com";
const AUTH = SANDBOX ? "https://auth.sandbox.ebay.com" : "https://auth.ebay.com";
const MARKETPLACE = "EBAY_GB";
const SCOPES = [
  "https://api.ebay.com/oauth/api_scope",
  "https://api.ebay.com/oauth/api_scope/sell.inventory",
  "https://api.ebay.com/oauth/api_scope/sell.account",
  "https://api.ebay.com/oauth/api_scope/sell.fulfillment",
  "https://api.ebay.com/oauth/api_scope/sell.stores",
  "https://api.ebay.com/oauth/api_scope/sell.marketing",
];
// Accounts connected before Store categories were added only granted these; asking for more on refresh would fail.
const OLD_SCOPES = SCOPES.slice(0, 4);
const grantedScopes = (c: Record<string, unknown>) => (typeof c.scopes === "string" && c.scopes ? c.scopes : OLD_SCOPES.join(" "));

export function ebayConfigured() {
  const k = ebayKeys();
  return !!(k.client_id && k.client_secret && k.runame);
}

const basic = () => "Basic " + Buffer.from(`${ebayKeys().client_id}:${ebayKeys().client_secret}`).toString("base64");

export function ebayAuthUrl(state: string) {
  const q = new URLSearchParams({
    client_id: ebayKeys().client_id,
    redirect_uri: ebayKeys().runame,
    response_type: "code",
    scope: SCOPES.join(" "),
    state,
    prompt: "login", // always asks who is signing in: otherwise eBay takes whoever used this browser last
  });
  return `${AUTH}/oauth2/authorize?${q}`;
}

export async function ebayFinishAuth(accountId: number, code: string) {
  const t = await api<{ access_token: string; expires_in: number; refresh_token: string; refresh_token_expires_in: number }>(
    `${API}/identity/v1/oauth2/token`,
    {
      method: "POST",
      headers: { authorization: basic(), "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: ebayKeys().runame }).toString(),
    },
  );
  const { checkNewLogin, moveListingsToOwner, shopSharingListings, shopWithLogin } = await import("../ebayStores");
  const { before, now } = await checkNewLogin(accountId, t.access_token);
  // The shop whose eBay account this one was signed in to until now (after Disconnect, its listings still tell).
  const owner = !now || before === now ? null : before ? await shopWithLogin(before, accountId) : shopSharingListings(accountId);
  saveCreds(accountId, {
    ...(now ? { login: now } : {}),
    access_token: t.access_token,
    access_expires: Date.now() + (t.expires_in - 120) * 1000,
    refresh_token: t.refresh_token,
    refresh_expires: Date.now() + t.refresh_token_expires_in * 1000,
    scopes: SCOPES.join(" "),
  });
  if (owner) return moveListingsToOwner(accountId, owner);
  const same = now ? await shopWithLogin(now, accountId) : null;
  return same ? `Warning: this shop and ${same.name} are both signed in to the eBay account "${now}", so they share one listing for each product. If that is not right, press Connect again on the shop that is wrong and sign in with its own eBay login.` : null;
}

/** The eBay username behind an access token (Trading API GetUser, which takes the same sign-in). */
export async function ebayLoginOfToken(accessToken: string): Promise<string | null> {
  const xml = await api<unknown>(`${API}/ws/api.dll`, {
    method: "POST",
    headers: { "content-type": "text/xml", "x-ebay-api-call-name": "GetUser", "x-ebay-api-siteid": "3", "x-ebay-api-compatibility-level": "1193", "x-ebay-api-iaf-token": accessToken },
    body: `<?xml version="1.0" encoding="utf-8"?><GetUserRequest xmlns="urn:ebay:apis:eBLBaseComponents"/>`,
  });
  return (typeof xml === "string" && xml.match(/<UserID>([^<]+)<\/UserID>/)?.[1].trim()) || null;
}
export const ebayLoginOf = async (accountId: number) => ebayLoginOfToken(await token(accountId));

async function token(accountId: number): Promise<string> {
  const c = readCreds(accountId);
  if (!c.refresh_token) throw new Error("This eBay account is not connected. Press Connect on the Accounts page.");
  if (c.access_token && Number(c.access_expires) > Date.now()) return String(c.access_token);
  const t = await api<{ access_token: string; expires_in: number }>(`${API}/identity/v1/oauth2/token`, {
    method: "POST",
    headers: { authorization: basic(), "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: String(c.refresh_token), scope: grantedScopes(c) }).toString(),
  });
  saveCreds(accountId, { ...c, access_token: t.access_token, access_expires: Date.now() + (t.expires_in - 120) * 1000 });
  return t.access_token;
}

async function call<T>(accountId: number, path: string, init: RequestInit & { json?: unknown } = {}) {
  const headers = new Headers(init.headers);
  headers.set("authorization", `Bearer ${await token(accountId)}`);
  headers.set("content-language", "en-GB");
  headers.set("accept-language", "en-GB");
  headers.set("x-ebay-c-marketplace-id", MARKETPLACE);
  try {
    // eBay's "A system error has occurred" (25001) and server errors are usually passing: wait and try again, up to 3 times.
    for (let attempt = 0; ; attempt++) {
      try {
        return await api<T>(`${API}${path}`, { ...init, headers });
      } catch (e) {
        const ids = e instanceof ApiError ? ((e.body as { errors?: { errorId?: number }[] } | null)?.errors ?? []).map((x) => x.errorId) : [];
        const passing = e instanceof ApiError && (ids.includes(25001) || (e.status ?? 0) >= 500 || e.status === 429);
        if (!passing || attempt >= 3) throw e;
        await new Promise((r) => setTimeout(r, [2000, 5000, 10000][attempt]));
      }
    }
  } catch (e) {
    // Say which call eBay refused, with eBay's error number, so a general "The request has errors" can be traced.
    if (e instanceof ApiError) {
      const ids = (((e.body as { errors?: { errorId?: number }[] } | null)?.errors ?? []).map((x) => x.errorId).filter(Boolean) as number[]);
      const what = whatCall(init.method ?? "GET", path);
      const err = new ApiError(`${what}: ${e.message}${ids.length ? ` [eBay error ${ids.join(", ")}]` : ""}`, e.status, e.body);
      console.error(`eBay ${init.method ?? "GET"} ${path} -> ${e.status}`, JSON.stringify(e.body)?.slice(0, 2000));
      throw err;
    }
    throw e;
  }
}

/** Plain words for an eBay API call, for error messages. */
function whatCall(method: string, path: string) {
  const p = path.split("?")[0];
  const id = decodeURIComponent(p.split("/").pop() ?? "");
  if (p.includes("withdraw")) return "eBay refused ending the listing";
  if (method === "DELETE" && p.includes("/inventory_item")) return `eBay refused deleting ${id}`;
  if (p.includes("/inventory_item_group/")) return `eBay refused the variation group ${id}`;
  if (p.includes("/inventory_item/")) return `eBay refused the item ${id}`;
  if (p.includes("publish_by_inventory_item_group")) return "eBay refused publishing the listing";
  if (p.endsWith("/publish")) return "eBay refused publishing the listing";
  if (p.includes("/offer")) return method === "GET" ? "eBay could not look up the offer" : "eBay refused the offer (price, policies, category or location)";
  if (p.includes("/location")) return "eBay refused the stock location (check the item location and postcode in the account's default settings)";
  if (p.includes("_policy")) return "eBay could not read the business policies";
  if (p.includes("/taxonomy/")) return "eBay could not read the category";
  return `eBay ${method} ${p}`;
}

// ---------- Publishing ----------

// eBay's Inventory API condition names (ConditionEnum). It has no NEW_WITH_TAGS / NEW_WITHOUT_TAGS:
// in clothing "New with tags" is NEW (1000), "New without tags" is NEW_OTHER (1500) and
// "New with defects" is NEW_WITH_DEFECTS (1750); used clothing starts at USED_EXCELLENT (3000).
const CONDITIONS: [RegExp, string][] = [
  [/new with (defects|imperfections)/i, "NEW_WITH_DEFECTS"],
  [/new without tags|new without box|open box|new other|\bother\b/i, "NEW_OTHER"],
  [/new with tags|new with box/i, "NEW"],
  [/refurb/i, "SELLER_REFURBISHED"],
  [/parts|not working/i, "FOR_PARTS_OR_NOT_WORKING"],
  [/like new|used.*excellent/i, "USED_EXCELLENT"],
  [/used.*very good/i, "USED_VERY_GOOD"],
  [/used.*acceptable/i, "USED_ACCEPTABLE"],
  [/used|pre-?owned/i, "USED_GOOD"],
  [/new/i, "NEW"],
];
export const conditionEnum = (s: unknown) => CONDITIONS.find(([re]) => re.test(String(s ?? "")))?.[1] ?? "NEW";

async function categoryId(accountId: number, listing: Record<string, unknown>, extra: Record<string, string | number>, mapped?: string): Promise<string> {
  const direct = [listing.category_id, mapped, extra.Category].map((v) => String(v ?? "").trim()).find((v) => /^\d+$/.test(v));
  if (direct) return direct;
  const q = String(listing.category_suggestion || listing.title || "").split(">").pop()!.trim() || String(listing.title);
  const r = await call<{ categorySuggestions?: { category: { categoryId: string; categoryName: string } }[] }>(
    accountId,
    `/commerce/taxonomy/v1/category_tree/3/get_category_suggestions?q=${encodeURIComponent(q.slice(0, 100))}`,
  );
  const id = r.categorySuggestions?.[0]?.category.categoryId;
  if (!id) throw new Error(`eBay found no category for "${q}". Put an eBay category number in the account's default category.`);
  return id;
}

/** The product's Department (Men, Women, Boys...): typed on Add product, else the AI's item specific. */
function departmentOf(p: PublishInput): string {
  const typed = Object.entries(p.channelFields?.ebay ?? {}).find(([k, v]) => /^department$/i.test(k) && String(v).trim());
  if (typed) return String(typed[1]).trim();
  const specifics = (Array.isArray(p.listing.item_specifics) ? p.listing.item_specifics : []) as { name: string; value: string }[];
  return String(specifics.find((x) => /^department$/i.test(String(x.name)) && x.value)?.value ?? "").trim();
}

/** Whether eBay's category takes this Department (it has no Department list, or the value is on it). */
const takesDepartment = (meta: EbayAspect[], dept: string) => {
  const m = meta.find((a) => sameName(a.localizedAspectName, "Department"));
  const allowed = m?.aspectValues?.map((x) => x.localizedValue) ?? [];
  return !allowed.length || !!matchByRules(dept, allowed, false) || allowed.some((a) => sameAudience(dept, a));
};

const fitCache = new Map<string, { at: number; cat: string }>();

/**
 * The eBay category to list in, with its item specifics. A category the AI or eBay's search picked can be
 * for other people than the product (a men's product in a women's category: Department "Men" has no match),
 * so then eBay's suggestions for the product with its Department are tried, and the first whose Department
 * list has it is used. A category you set yourself on Categories is kept: the problem then says what to change.
 */
async function fitCategory(p: PublishInput): Promise<{ cat: string; meta: EbayAspect[]; moved?: string }> {
  const cat = await categoryId(p.accountId, p.listing, p.extra, p.category?.marketplace);
  const meta = await categoryAspects(p.accountId, cat).catch(() => [] as EbayAspect[]);
  const dept = departmentOf(p);
  if (!dept || !audiencesIn(dept).length || takesDepartment(meta, dept)) return { cat, meta };
  if (/^\d+$/.test(String(p.category?.marketplace ?? "").trim())) return { cat, meta };
  const what = String(p.listing.category_suggestion || p.listing.title || "").split(">").pop()!.trim();
  const key = `${p.accountId}|${dept}|${what}`;
  const hit = fitCache.get(key);
  if (hit && Date.now() - hit.at < 86_400_000) return { cat: hit.cat, meta: await categoryAspects(p.accountId, hit.cat).catch(() => meta), moved: cat };
  for (const q of [`${dept} ${what}`, `${dept} ${String(p.listing.title ?? "")}`]) {
    const r = await call<{ categorySuggestions?: { category: { categoryId: string } }[] }>(
      p.accountId,
      `/commerce/taxonomy/v1/category_tree/3/get_category_suggestions?q=${encodeURIComponent(q.slice(0, 100))}`,
    ).catch(() => ({ categorySuggestions: [] }));
    for (const s of (r.categorySuggestions ?? []).slice(0, 6)) {
      const id = s.category.categoryId;
      if (id === cat) continue;
      const m = await categoryAspects(p.accountId, id).catch(() => [] as EbayAspect[]);
      if (m.length && takesDepartment(m, dept)) {
        fitCache.set(key, { at: Date.now(), cat: id });
        console.log(`eBay: ${p.sku} moved from category ${cat} to ${id}, which takes Department "${dept}".`);
        return { cat: id, meta: m, moved: cat };
      }
    }
  }
  return { cat, meta };
}

/** The eBay Store category made from the product's ListFlow category, e.g. "/Men/T-shirts". */
const storeCategory = (p: PublishInput) => (p.category?.storePath?.length ? { storeCategoryNames: ["/" + p.category.storePath.join("/")] } : {});

type Policy = { name: string; id: string };
async function policies(accountId: number) {
  const get = async (kind: "fulfillment" | "payment" | "return") => {
    const r = await call<Record<string, { name: string; fulfillmentPolicyId?: string; paymentPolicyId?: string; returnPolicyId?: string }[]>>(
      accountId,
      `/sell/account/v1/${kind}_policy?marketplace_id=${MARKETPLACE}`,
    );
    const list = r[`${kind}Policies`] ?? [];
    return list.map((p) => ({ name: p.name, id: (p.fulfillmentPolicyId || p.paymentPolicyId || p.returnPolicyId)! })) as Policy[];
  };
  return { fulfillment: await get("fulfillment"), payment: await get("payment"), return: await get("return") };
}
const pick = (list: Policy[], name: unknown, kind: string) => {
  const n = String(name ?? "").trim().toLowerCase();
  const p = (n && list.find((x) => x.name.toLowerCase() === n)) || list[0];
  if (!p) throw new Error(`This eBay account has no ${kind} policy. Create one in eBay Seller Hub (Account > Business policies).`);
  return p.id;
};

/** UK postcode and town from an address like "Unit 2, 10 High St, Birmingham, B10 0AA". */
export function parseUkLocation(text: string): { postcode: string; city: string } | null {
  const flat = text.replace(/\s*\n\s*/g, ", ").trim();
  const m = flat.match(/\b([A-Z]{1,2}\d[A-Z\d]?)\s*(\d[A-Z]{2})\b/i) ?? flat.match(/\b[A-Z]{1,2}\d[A-Z\d]?\b/i);
  if (!m) return null;
  const postcode = (m[2] ? `${m[1]} ${m[2]}` : m[0]).toUpperCase();
  // The town is the last part before the postcode that is not a number or a street line.
  const parts = flat.slice(0, m.index).split(",").map((x) => x.trim()).filter((x) => x && !/\d/.test(x) && !/^(uk|united kingdom|england|gb)$/i.test(x));
  return { postcode, city: parts.pop() || "" };
}

type EbayLocation = {
  merchantLocationKey: string;
  merchantLocationStatus?: string;
  location?: { address?: { postalCode?: string; city?: string; stateOrProvince?: string; country?: string } };
};
const flatPostcode = (x?: string) => String(x ?? "").replace(/\s+/g, "").toUpperCase();

/** Where this account's items are sent from: its Item location, else the trading or returns address. */
function shipFrom(extra: Record<string, string | number>) {
  const s = getSettings();
  const found = [String(extra["Item location"] || ""), s.business_address || "", s.return_address || ""].map(parseUkLocation).find(Boolean);
  if (!found) {
    throw new Error(
      "eBay needs the address your items are sent from. Open Settings → Channels and integration → this eBay account → Default settings → Item location and type the town and postcode (e.g. Birmingham, B10 0AA), or fill in your trading address in Settings → Company address. Then press Publish again.",
    );
  }
  return found;
}

/** ListFlow's own stock location ("main") on this account, made or brought up to date from the ship-from address, and switched on. */
async function ownLocation(accountId: number, extra: Record<string, string | number>, known?: EbayLocation[]): Promise<string> {
  const found = shipFrom(extra);
  const address = { postalCode: found.postcode, country: "GB", ...(found.city ? { city: found.city } : {}) };
  const list = known ?? (await call<{ locations?: EbayLocation[] }>(accountId, `/sell/inventory/v1/location?limit=100`)).locations ?? [];
  const main = list.find((l) => l.merchantLocationKey === "main");
  if (!main) {
    await call(accountId, `/sell/inventory/v1/location/main`, {
      method: "POST",
      json: { location: { address }, locationTypes: ["WAREHOUSE"], merchantLocationStatus: "ENABLED", name: "Main" },
    });
    return "main";
  }
  const a = main.location?.address ?? {};
  if (flatPostcode(a.postalCode) !== flatPostcode(address.postalCode) || a.country !== "GB") {
    await call(accountId, `/sell/inventory/v1/location/main/update_location_details`, { method: "POST", json: { location: { address }, name: "Main" } });
  }
  if (main.merchantLocationStatus === "DISABLED") await call(accountId, `/sell/inventory/v1/location/main/enable`, { method: "POST", json: {} });
  return "main";
}

/**
 * The stock location for this account's offers. Only a location eBay can use is picked: switched on, with a
 * country and a postcode (or town and county); the one with the Item location's postcode first. With none,
 * ListFlow's own location is made from the ship-from address.
 */
async function locationKey(accountId: number, extra: Record<string, string | number>): Promise<string> {
  const r = await call<{ locations?: EbayLocation[] }>(accountId, `/sell/inventory/v1/location?limit=100`);
  const all = r.locations ?? [];
  const usable = all.filter((l) => {
    const a = l.location?.address;
    return l.merchantLocationStatus !== "DISABLED" && a?.country && (a.postalCode || (a.city && a.stateOrProvince));
  });
  const want = parseUkLocation(String(extra["Item location"] || ""));
  const same = want && usable.find((l) => flatPostcode(l.location?.address?.postalCode) === flatPostcode(want.postcode));
  if (same) return same.merchantLocationKey;
  if (usable.length && !want) return usable[0].merchantLocationKey;
  return ownLocation(accountId, extra, all);
}

/** eBay's "Location information not found": the offer names a stock location eBay cannot use. */
const isLocationError = (e: unknown) => e instanceof Error && /location information not found|merchantlocationkey/i.test(e.message);

/** Saves the offer; when eBay cannot use its stock location, ListFlow's own location is set up and the offer saved again with it. */
async function saveOfferWithLocation(accountId: number, sku: string, offer: Record<string, unknown>, extra: Record<string, string | number>, knownId?: string | null) {
  try {
    return { offerId: await saveOffer(accountId, sku, offer, knownId), location: String(offer.merchantLocationKey) };
  } catch (e) {
    if (!isLocationError(e)) throw e;
    const location = await ownLocation(accountId, extra);
    return { offerId: await saveOffer(accountId, sku, { ...offer, merchantLocationKey: location }, knownId), location };
  }
}

export async function ebayPublish(p: PublishInput): Promise<PublishResult> {
  if (p.variants?.length) {
    try {
      return await ebayPublishGroup(p);
    } catch (e) {
      // eBay now takes only its own values for a detail (error 25129): remember that, match the values, and try once more.
      const m = e instanceof Error ? e.message : "";
      const cat = await fitCategory(p).then((f) => f.cat).catch(() => "");
      if (cat && /25129/.test(m) && learnStrict(cat, m)) return ebayPublishGroup(p);
      throw e;
    }
  }
  const l = p.listing;
  const specifics = (Array.isArray(l.item_specifics) ? l.item_specifics : []) as { name: string; value: string }[];
  const aspects: Record<string, string[]> = {};
  for (const s of specifics) if (s.name && s.value) aspects[s.name] = [s.value];
  // Required item specifics typed on Add product win over the AI's.
  for (const [k, v] of Object.entries(p.channelFields?.ebay ?? {})) if (String(v).trim()) aspects[k] = [String(v).trim()];
  if (p.price == null) throw new Error("Set a selling price first.");
  if (!p.imageUrls.length) throw new Error("eBay needs at least one photo.");
  const master = p.master ?? {};
  const { cat: catId, meta } = await fitCategory(p);
  const fixedAspects = cleanAspects(await acceptedAspects(meta, catId, aspects));

  await call(p.accountId, `/sell/inventory/v1/inventory_item/${encodeURIComponent(p.sku)}`, {
    method: "PUT",
    json: {
      availability: { shipToLocationAvailability: { quantity: Math.max(0, p.quantity) } },
      condition: conditionEnum(l.condition ?? p.extra.Condition),
      ...ebayPackage(p.weightG, p.packageCm),
      product: {
        title: String(l.title).slice(0, 80),
        description: itemDescription(String(l.description_html ?? "")),
        aspects: fixedAspects,
        imageUrls: p.imageUrls.slice(0, 24),
        ...(p.extra.Brand ? { brand: String(p.extra.Brand) } : {}),
        // eBay takes the brand only together with a part number (error 25002 "BrandMPN" without one).
        ...(master.mpn || p.extra.Brand ? { mpn: String(master.mpn || "Does not apply") } : {}),
        ean: [eanFor(p.ean, master.gtin as string | null)],
      },
    },
  });

  const pol = await policies(p.accountId);
  const offer = {
    sku: p.sku,
    marketplaceId: MARKETPLACE,
    format: "FIXED_PRICE",
    availableQuantity: Math.max(0, p.quantity),
    categoryId: catId,
    ...storeCategory(p),
    listingDescription: String(l.description_html ?? ""),
    listingPolicies: {
      fulfillmentPolicyId: pick(pol.fulfillment, p.extra["Postage policy"], "postage"),
      paymentPolicyId: pick(pol.payment, p.extra["Payment policy"], "payment"),
      returnPolicyId: pick(pol.return, p.extra["Returns policy"], "returns"),
      ...(p.extra["Best offer"] === "Yes" ? { bestOfferTerms: { bestOfferEnabled: true } } : {}),
    },
    pricingSummary: { price: { value: p.price.toFixed(2), currency: "GBP" } },
    merchantLocationKey: await locationKey(p.accountId, p.extra),
    ...(p.extra["VAT %"] ? { tax: { vatPercentage: Number(p.extra["VAT %"]), applyTax: true } } : {}),
  };

  const { offerId } = await saveOfferWithLocation(p.accountId, p.sku, offer, p.extra, p.offerId);

  const pub = await call<{ listingId: string }>(p.accountId, `/sell/inventory/v1/offer/${offerId}/publish`, { method: "POST" });
  return { externalId: pub.listingId, offerId, url: `https://www.ebay.co.uk/itm/${pub.listingId}` };
}

/** An inventory item's own description may be at most 4,000 characters (the listing itself takes the full one,
 *  from the offer or the variation group). Long ones, e.g. with a size guide table, go as plain text, shortened. */
export function itemDescription(html: string) {
  if (html.length <= 4000) return html;
  const text = html.replace(/<(br|\/p|\/li|\/tr|\/h\d)[^>]*>/gi, "\n").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();
  return text.length <= 4000 ? text : text.slice(0, 3990).replace(/\s+\S*$/, "") + "...";
}

/** Create the offer for a SKU, or update the one eBay already holds. The SKU's offer is looked up first;
 *  if eBay still answers "Offer entity already exists" (25002), the offerId in that error is updated instead,
 *  and a stored offerId eBay no longer knows is dropped. Returns the offerId. */
export async function saveOffer(accountId: number, sku: string, offer: unknown, knownId?: string | null): Promise<string> {
  const put = async (id: string) => {
    await call(accountId, `/sell/inventory/v1/offer/${id}`, { method: "PUT", json: offer });
    return id;
  };
  if (knownId && knownId !== "group") {
    try {
      return await put(knownId);
    } catch (e) {
      if (!(e instanceof ApiError && noOffer(e))) throw e;
    }
  }
  const existing = await call<{ offers?: { offerId: string; marketplaceId?: string }[] }>(accountId, `/sell/inventory/v1/offer?sku=${encodeURIComponent(sku)}&marketplace_id=${MARKETPLACE}`).catch(
    (e: ApiError) => (noOffer(e) ? { offers: [] } : Promise.reject(e)),
  );
  const found = existing.offers?.find((o) => !o.marketplaceId || o.marketplaceId === MARKETPLACE)?.offerId ?? existing.offers?.[0]?.offerId;
  if (found) return put(found);
  try {
    return (await call<{ offerId: string }>(accountId, `/sell/inventory/v1/offer`, { method: "POST", json: offer })).offerId;
  } catch (e) {
    const id = e instanceof ApiError ? existingOfferId(e) : null;
    if (id) return put(id);
    throw e;
  }
}

/** The offerId in eBay's "Offer entity already exists" (25002) error, from its parameters or its message. */
export function existingOfferId(e: ApiError): string | null {
  const errors = ((e.body as { errors?: { errorId?: number; message?: string; parameters?: { name?: string; value?: string }[] }[] } | null)?.errors ?? []);
  const err = errors.find((x) => x.errorId === 25002);
  if (!err) return null;
  const param = err.parameters?.find((x) => /offer/i.test(x.name ?? "") && /^\d+$/.test(x.value ?? ""))?.value;
  return param ?? (err.message ?? e.message).match(/offerId[^\d]*(\d+)/i)?.[1] ?? null;
}

/** eBay answers "no offer for this SKU yet" with 404, or 400 and error 25713. */
function noOffer(e: ApiError) {
  const ids = ((e.body as { errors?: { errorId?: number }[] } | null)?.errors ?? []).map((x) => x.errorId);
  return e.status === 404 || ids.includes(25713) || ids.includes(25702);
}

/** Says which part of the listing eBay refused (e.g. "variation SW-1-BLK-S: ..."). */
async function step<T>(what: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    throw new Error(m.startsWith("eBay ") ? m : `eBay refused ${what}: ${m}`);
  }
}

/** eBay's limits on item specifics: names up to 65 characters, values up to 65, no empty ones. */
export function cleanAspects(a: Record<string, string[]>): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [k, vals] of Object.entries(a)) {
    const name = k.trim().slice(0, 65);
    const v = [...new Set(vals.map((x) => String(x ?? "").trim()).filter(Boolean).map((x) => (x.length > 65 ? x.slice(0, 65).replace(/[\s,;/]+\S*$/, "").trim() || x.slice(0, 65) : x)))];
    if (name && v.length) out[name] = v.slice(0, 30);
  }
  return out;
}

/**
 * The photos eBay gets for each variation, and the choice they change with (its name for Colour).
 * eBay shows a variation's photos only when the group says which choice they belong to, and then adds them to the
 * listing's own photos. So a variation sends its main photo, then only photos the listing does not show already.
 * Without a colour, or with the same main photo for every colour, there is nothing to change between.
 */
export function variationPhotos(shared: string[], variants: NonNullable<PublishInput["variants"]>, options: Record<string, string>[]): { variesBy: string | null; photos: string[][] } {
  const all = variants.map((v) => (v.imageUrls?.length ? v.imageUrls : v.imageUrl ? [v.imageUrl] : shared));
  const colour = options.flatMap((o) => Object.keys(o)).find((n) => /colou?r/i.test(n)) ?? null;
  const variesBy = colour && new Set(all.map((x) => x[0])).size > 1 ? colour : null;
  return { variesBy, photos: all.map((x) => (variesBy ? x.filter((u, i) => i === 0 || !shared.includes(u)).slice(0, COLOUR_PHOTO_MAX) : x.slice(0, 24))) };
}

/** A product with variations: one inventory item per variation, grouped, then published as one listing. */
async function ebayPublishGroup(p: PublishInput): Promise<PublishResult> {
  const l = p.listing;
  const variants = p.variants!;
  if (!p.imageUrls.length) throw new Error("eBay needs at least one photo.");
  // Sizes, colours and other details as eBay's category accepts them (XXL → 2XL, Age 5-6 → 5-6 Years).
  const { cat: categoryIdValue, meta } = await fitCategory(p);
  const ebayOpts = await acceptedOptions(meta, categoryIdValue, variants);
  const names = [...new Set(ebayOpts.flatMap((o) => Object.keys(o)))];
  const isOption = (k: string) => names.some((n) => sameName(n, k)) || Object.keys(variants[0]?.options ?? {}).some((n) => sameName(n, k));
  const specifics = (Array.isArray(l.item_specifics) ? l.item_specifics : []) as { name: string; value: string }[];
  const aspects: Record<string, string[]> = {};
  for (const s of specifics) if (s.name && s.value && !isOption(s.name)) aspects[s.name] = [s.value];
  if (p.extra.Brand && !aspects.Brand) aspects.Brand = [String(p.extra.Brand)];
  for (const [k, v] of Object.entries(p.channelFields?.ebay ?? {})) if (String(v).trim() && !isOption(k)) aspects[k] = [String(v).trim()];
  const fixed = cleanAspects(await acceptedAspects(meta, categoryIdValue, aspects));
  const condition = conditionEnum(l.condition ?? p.extra.Condition);
  const title = String(l.title).slice(0, 80);
  const description = String(l.description_html ?? "");
  const shared = p.imageUrls.slice(0, 24);
  const { variesBy, photos } = variationPhotos(shared, variants, ebayOpts);

  for (const [i, v] of variants.entries()) {
    if (v.price == null) throw new Error(`Set a price for variation ${v.sku}.`);
    await step(`variation ${v.sku}`, () => call(p.accountId, `/sell/inventory/v1/inventory_item/${encodeURIComponent(v.sku)}`, {
      method: "PUT",
      json: {
        availability: { shipToLocationAvailability: { quantity: Math.max(0, v.quantity) } },
        condition,
        ...ebayPackage(v.weightG ?? p.weightG, p.packageCm),
        product: {
          title,
          description: itemDescription(description),
          imageUrls: photos[i],
          aspects: cleanAspects({ ...fixed, ...Object.fromEntries(Object.entries(ebayOpts[i]).map(([k, x]) => [k, [x]])) }),
          ean: [eanFor(v.ean ?? p.ean, null)],
        },
      },
    }));
  }
  await step("the variation group", () => call(p.accountId, `/sell/inventory/v1/inventory_item_group/${encodeURIComponent(p.sku)}`, {
    method: "PUT",
    json: {
      title,
      description,
      imageUrls: shared,
      aspects: fixed,
      variantSKUs: variants.map((v) => v.sku),
      variesBy: { ...(variesBy ? { aspectsImageVariesBy: [variesBy] } : {}), specifications: names.map((n) => ({ name: n, values: [...new Set(ebayOpts.map((o) => o[n]).filter(Boolean))] })) },
    },
  }));

  const pol = await policies(p.accountId);
  let location = await locationKey(p.accountId, p.extra);
  for (const v of variants) {
    const offer = {
      sku: v.sku,
      marketplaceId: MARKETPLACE,
      format: "FIXED_PRICE",
      availableQuantity: Math.max(0, v.quantity),
      categoryId: categoryIdValue,
      ...storeCategory(p),
      listingDescription: description,
      listingPolicies: {
        fulfillmentPolicyId: pick(pol.fulfillment, p.extra["Postage policy"], "postage"),
        paymentPolicyId: pick(pol.payment, p.extra["Payment policy"], "payment"),
        returnPolicyId: pick(pol.return, p.extra["Returns policy"], "returns"),
        ...(p.extra["Best offer"] === "Yes" ? { bestOfferTerms: { bestOfferEnabled: true } } : {}),
      },
      pricingSummary: { price: { value: v.price!.toFixed(2), currency: "GBP" } },
      merchantLocationKey: location,
      ...(p.extra["VAT %"] ? { tax: { vatPercentage: Number(p.extra["VAT %"]), applyTax: true } } : {}),
    };
    await step(`the offer for ${v.sku}`, async () => {
      location = (await saveOfferWithLocation(p.accountId, v.sku, offer, p.extra)).location;
    });
  }
  const pub = await step("publishing", () => call<{ listingId: string }>(p.accountId, `/sell/inventory/v1/offer/publish_by_inventory_item_group`, {
    method: "POST",
    json: { inventoryItemGroupKey: p.sku, marketplaceId: MARKETPLACE },
  }));
  return { externalId: pub.listingId, offerId: "group", url: `https://www.ebay.co.uk/itm/${pub.listingId}` };
}

// ---------- Stock ----------

export async function ebayUpdateStock(accountId: number, items: { sku: string; quantity: number; offerId?: string | null }[]) {
  for (let i = 0; i < items.length; i += 25) {
    const batch = items.slice(i, i + 25);
    await call(accountId, `/sell/inventory/v1/bulk_update_price_quantity`, {
      method: "POST",
      json: {
        requests: batch.map((b) => ({
          sku: b.sku,
          shipToLocationAvailability: { quantity: Math.max(0, b.quantity) },
          ...(b.offerId ? { offers: [{ offerId: b.offerId, availableQuantity: Math.max(0, b.quantity) }] } : {}),
        })),
      },
    });
  }
}

// ---------- Orders ----------

type EbayOrder = {
  orderId: string;
  creationDate: string;
  orderFulfillmentStatus: string;
  cancelStatus?: { cancelState?: string };
  pricingSummary?: { total?: { value: string } };
  buyer?: { username?: string; buyerRegistrationAddress?: { email?: string } };
  fulfillmentStartInstructions?: {
    shippingStep?: {
      shippingServiceCode?: string;
      shipTo?: {
        fullName?: string;
        email?: string;
        primaryPhone?: { phoneNumber?: string };
        contactAddress?: { addressLine1?: string; addressLine2?: string; city?: string; stateOrProvince?: string; postalCode?: string; countryCode?: string };
      };
    };
  }[];
  lineItems: { lineItemFulfillmentInstructions?: { shipByDate?: string }; lineItemId: string; legacyItemId?: string; legacyVariationId?: string; sku?: string; title: string; quantity: number; lineItemCost?: { value: string } }[];
};

/**
 * Orders placed since then. waiting: every order not dispatched yet instead, whatever its date (eBay keeps 90 days). eBay leaves
 * an order out until it is paid, with the date it was placed, so one paid late is only found this way.
 */
export async function ebayFetchOrders(accountId: number, since: Date, waiting = false): Promise<NormalOrder[]> {
  const out: NormalOrder[] = [];
  const filter = waiting ? "orderfulfillmentstatus:{NOT_STARTED|IN_PROGRESS}" : `creationdate:[${since.toISOString()}..]`;
  let path = `/sell/fulfillment/v1/order?limit=200&filter=${encodeURIComponent(filter)}`;
  for (let page = 0; page < 20 && path; page++) {
    const r = await call<{ orders?: EbayOrder[]; next?: string }>(accountId, path);
    for (const o of r.orders ?? []) {
      if (o.cancelStatus?.cancelState === "CANCELED") continue;
      const ship = o.fulfillmentStartInstructions?.[0]?.shippingStep;
      const a = ship?.shipTo?.contactAddress ?? {};
      out.push({
        order_ref: o.orderId,
        order_date: o.creationDate,
        buyer_name: ship?.shipTo?.fullName ?? o.buyer?.username ?? null,
        address1: a.addressLine1,
        address2: a.addressLine2,
        city: a.city,
        county: a.stateOrProvince,
        postcode: a.postalCode,
        country: a.countryCode,
        phone: ship?.shipTo?.primaryPhone?.phoneNumber,
        email: ship?.shipTo?.email ?? o.buyer?.buyerRegistrationAddress?.email,
        shipping_service: ship?.shippingServiceCode,
        total: o.pricingSummary?.total ? Number(o.pricingSummary.total.value) : null,
        // The soonest of its items.
        ship_by: o.lineItems.map((li) => li.lineItemFulfillmentInstructions?.shipByDate).filter(Boolean).sort()[0] ?? null,
        items: o.lineItems.map((li) => ({
          sku: li.sku ?? null,
          title: li.title,
          qty: li.quantity,
          price: li.lineItemCost ? Number(li.lineItemCost.value) / Math.max(1, li.quantity) : null,
          external_line_id: li.lineItemId,
          item_ref: li.legacyItemId ?? null,
          image_url: null,
        })),
      });
    }
    path = r.next ? r.next.replace(API, "") : "";
  }
  return out;
}

// ---------- Dispatched on the marketplace itself ----------

/** What eBay says about these orders: fully dispatched (with the tracking number added there), cancelled, or still waiting. Another seller's orders are left out. */
export async function ebayDispatched(accountId: number, orders: OpenOrder[]): Promise<Dispatched[]> {
  const refs = orders.map((o) => o.order_ref).filter((r) => /^[\d-]+$/.test(r));
  const done = (await inGroups(refs, 50, async (g) => (await call<{ orders?: EbayOrder[] }>(accountId, `/sell/fulfillment/v1/order?orderIds=${g.map(encodeURIComponent).join(",")}`)).orders ?? []));
  const out: Dispatched[] = [];
  for (const o of done) {
    if (o.cancelStatus?.cancelState === "CANCELED" || o.orderFulfillmentStatus !== "FULFILLED") {
      out.push({ order_ref: o.orderId, state: o.cancelStatus?.cancelState === "CANCELED" ? "cancelled" : "waiting" });
      continue;
    }
    try {
      const r = await call<{ fulfillments?: { shipmentTrackingNumber?: string; shippingCarrierCode?: string; shippedDate?: string }[] }>(accountId, `/sell/fulfillment/v1/order/${encodeURIComponent(o.orderId)}/shipping_fulfillment`);
      const f = r.fulfillments?.find((x) => x.shipmentTrackingNumber) ?? r.fulfillments?.[0];
      out.push({ order_ref: o.orderId, shipped_at: f?.shippedDate, tracking: f?.shipmentTrackingNumber, carrier: f?.shippingCarrierCode });
    } catch (e) {
      out.push({ order_ref: o.orderId, problem: e instanceof Error ? e.message : String(e) });
    }
  }
  return out;
}

// ---------- Tracking ----------

export async function ebaySendTracking(
  accountId: number,
  order: { order_ref: string; tracking_number: string; carrier: string | null; shipped_at: string | null },
  lines: { external_line_id: string | null; qty: number }[],
) {
  const lineItems = lines.filter((l) => l.external_line_id).map((l) => ({ lineItemId: l.external_line_id!, quantity: l.qty }));
  if (!lineItems.length) throw new Error("This order has no eBay line numbers (it was imported from a file).");
  await call(accountId, `/sell/fulfillment/v1/order/${encodeURIComponent(order.order_ref)}/shipping_fulfillment`, {
    method: "POST",
    json: {
      lineItems,
      shippedDate: new Date(order.shipped_at ? order.shipped_at.replace(" ", "T") + "Z" : Date.now()).toISOString(),
      shippingCarrierCode: carrierFor("ebay", order.carrier),
      trackingNumber: order.tracking_number,
    },
  });
}

export const ebayState = () => crypto.randomBytes(16).toString("hex");

// ---------- Order photos ----------

const imageCache = new Map<string, string>();

/** The main photo of an eBay listing (by its item number), from eBay's Browse API. Empty string if none. */
export async function ebayItemImage(accountId: number, itemId: string, variationId?: string | null): Promise<string> {
  const key = `${itemId}:${variationId ?? ""}`;
  if (imageCache.has(key)) return imageCache.get(key)!;
  type Item = { image?: { imageUrl?: string }; additionalImages?: { imageUrl?: string }[] };
  let url = "";
  try {
    const q = `legacy_item_id=${encodeURIComponent(itemId)}${variationId ? `&legacy_variation_id=${encodeURIComponent(variationId)}` : ""}`;
    const r = await call<Item>(accountId, `/buy/browse/v1/item/get_item_by_legacy_id?${q}`);
    url = r.image?.imageUrl ?? r.additionalImages?.[0]?.imageUrl ?? "";
  } catch {
    // A listing with variations needs the group call instead.
    try {
      const g = await call<{ items?: Item[]; commonDescriptions?: unknown }>(accountId, `/buy/browse/v1/item/get_items_by_item_group?item_group_id=${encodeURIComponent(itemId)}`);
      url = g.items?.[0]?.image?.imageUrl ?? "";
    } catch {}
  }
  imageCache.set(key, url);
  return url;
}

/**
 * Fills in the photo for recent eBay order lines that have none: finds each line's item number
 * (asking eBay for the order when it was not saved), then the listing's photo. A few per run.
 */
export async function ebayFillOrderImages(accountId: number, max = 40) {
  const rows = db()
    .prepare(
      `SELECT oi.id, oi.item_ref, oi.external_line_id, o.order_ref FROM order_items oi JOIN orders o ON o.id = oi.order_id
       WHERE o.account_id = ? AND oi.image_url IS NULL AND o.order_date >= datetime('now', '-120 days') ORDER BY o.order_date DESC LIMIT ?`,
    )
    .all(accountId, max) as { id: number; item_ref: string | null; external_line_id: string | null; order_ref: string }[];
  const orderLines = new Map<string, EbayOrder["lineItems"]>();
  let n = 0;
  for (const r of rows) {
    let ref = r.item_ref;
    let variation: string | undefined;
    if (!ref) {
      if (!orderLines.has(r.order_ref)) {
        const o = await call<EbayOrder>(accountId, `/sell/fulfillment/v1/order/${encodeURIComponent(r.order_ref)}`).catch(() => null);
        orderLines.set(r.order_ref, o?.lineItems ?? []);
      }
      const li = orderLines.get(r.order_ref)!.find((x) => x.lineItemId === r.external_line_id) ?? orderLines.get(r.order_ref)![0];
      ref = li?.legacyItemId ?? null;
      variation = li?.legacyVariationId;
    }
    const url = ref ? await ebayItemImage(accountId, ref, variation) : "";
    db().prepare(`UPDATE order_items SET item_ref = COALESCE(item_ref, ?), image_url = ? WHERE id = ?`).run(ref, url, r.id);
    if (url) n++;
  }
  return n;
}

/** Checks the App ID and Cert ID with eBay (an application token; no seller sign-in needed). */
export async function ebayTestKeys(): Promise<string> {
  const k = ebayKeys();
  if (!k.client_id || !k.client_secret) throw new Error("Enter the App ID and Cert ID first.");
  await api<{ access_token: string }>(`${API}/identity/v1/oauth2/token`, {
    method: "POST",
    headers: { authorization: basic(), "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "client_credentials", scope: "https://api.ebay.com/oauth/api_scope" }).toString(),
  });
  return SANDBOX ? "Sandbox keys work." : "Production keys work.";
}


// ---------- Category search and eBay Store categories ----------

/** eBay's own categories that match some words, best first. */
export async function ebayFindCategories(accountId: number, q: string) {
  type Node = { category: { categoryId: string; categoryName: string }; categoryTreeNodeAncestors?: { categoryName: string; categoryTreeNodeLevel: number }[] };
  const r = await call<{ categorySuggestions?: Node[] }>(accountId, `/commerce/taxonomy/v1/category_tree/3/get_category_suggestions?q=${encodeURIComponent(q.slice(0, 100))}`);
  return (r.categorySuggestions ?? []).slice(0, 10).map((n) => {
    const up = [...(n.categoryTreeNodeAncestors ?? [])].sort((a, b) => a.categoryTreeNodeLevel - b.categoryTreeNodeLevel).map((a) => a.categoryName);
    return { value: n.category.categoryId, label: [...up, n.category.categoryName].join(" > ") };
  });
}

const STORES = "/sell/stores/v1/store";
const needsStoresScope = (c: Record<string, unknown>) => !grantedScopes(c).includes("sell.stores");

function storesError(e: unknown): never {
  const msg = e instanceof Error ? e.message : String(e);
  if (/^40[13]\b/.test(msg) || /scope|insufficient/i.test(msg)) throw new Error(`eBay refused (${msg}). Press Connect again on this eBay account so ListFlow may manage your Store categories; an eBay Store subscription is needed.`);
  throw e instanceof Error ? e : new Error(msg);
}

export type StoreCategory = { id: string; name: string; path: string[] };

/** Every custom category in the account's eBay Store, flattened, with its full path. */
export async function ebayStoreCategories(accountId: number): Promise<StoreCategory[]> {
  if (needsStoresScope(readCreds(accountId))) throw new Error("Press Connect again on this eBay account first, so ListFlow may manage your Store categories.");
  type C = { categoryId: string; categoryName: string; childrenCategories?: C[] };
  const r = await call<{ storeCategories?: C[] }>(accountId, `${STORES}/categories`).catch(storesError);
  const out: StoreCategory[] = [];
  const walk = (xs: C[] | undefined, path: string[]) => {
    for (const c of xs ?? []) {
      out.push({ id: String(c.categoryId), name: c.categoryName, path: [...path, c.categoryName] });
      walk(c.childrenCategories, [...path, c.categoryName]);
    }
  };
  walk(r.storeCategories, []);
  return out;
}

/** eBay makes Store category changes one at a time, in the background: wait for the change to finish. */
async function waitForTask(accountId: number, location: string | null) {
  const id = location?.split("/").pop();
  if (!id) return;
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    const t = await call<{ task?: { status?: string; message?: string } }>(accountId, `${STORES}/tasks/${encodeURIComponent(id)}`).catch(() => null);
    const st = String(t?.task?.status ?? "").toUpperCase();
    if (st === "COMPLETED") return;
    if (st === "FAILED") throw new Error(`eBay could not make the Store category: ${t?.task?.message || "no reason given"}`);
  }
  throw new Error("eBay is still making the Store category. Try again in a few minutes.");
}

/** Adds one Store category (under parentId, or at the top) and returns its new id. */
export async function ebayAddStoreCategory(accountId: number, name: string, parentId: string | null): Promise<string> {
  const res = await fetch(`${API}${STORES}/categories`, {
    method: "POST",
    headers: { authorization: `Bearer ${await token(accountId)}`, "content-type": "application/json", accept: "application/json", "x-ebay-c-marketplace-id": MARKETPLACE },
    body: JSON.stringify({ categoryName: name.slice(0, 35), destinationParentCategoryId: parentId ?? "-999" }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) {
    const body = await res.text();
    let data: unknown = body;
    try { data = JSON.parse(body); } catch { /* text */ }
    storesError(new ApiError(`${res.status} ${summariseText(data)}`, res.status, data));
  }
  await waitForTask(accountId, res.headers.get("location"));
  const all = await ebayStoreCategories(accountId);
  const parent = parentId ? all.find((c) => c.id === parentId) : null;
  const made = all.find((c) => c.name.toLowerCase() === name.slice(0, 35).toLowerCase() && c.path.length === (parent ? parent.path.length + 1 : 1) && (!parent || c.path.slice(0, -1).join("/") === parent.path.join("/")));
  if (!made) throw new Error(`eBay finished but the Store category "${name}" was not found.`);
  return made.id;
}

export async function ebayRenameStoreCategory(accountId: number, id: string, name: string) {
  await call(accountId, `${STORES}/categories/${encodeURIComponent(id)}`, { method: "PUT", json: { categoryName: name.slice(0, 35) } }).catch(storesError);
}

const summariseText = (d: unknown) => {
  const e = (d as { errors?: { message?: string; longMessage?: string }[] })?.errors?.[0];
  return e?.longMessage || e?.message || (typeof d === "string" ? d.slice(0, 200) : "");
};

// ---------- Required item specifics ----------

type EbayAspect = {
  localizedAspectName: string;
  aspectConstraint?: { aspectRequired?: boolean; aspectMode?: "FREE_TEXT" | "SELECTION_ONLY"; aspectEnabledForVariations?: boolean; aspectUsage?: string };
  aspectValues?: { localizedValue: string }[];
};
const aspectCache = new Map<string, { at: number; aspects: EbayAspect[] }>();

/** Every item specific of an eBay category, with its accepted values (cached for a day). */
async function categoryAspects(accountId: number, categoryIdValue: string): Promise<EbayAspect[]> {
  const hit = aspectCache.get(categoryIdValue);
  if (hit && Date.now() - hit.at < 86_400_000) return hit.aspects;
  const r = await call<{ aspects?: EbayAspect[] }>(accountId, `/commerce/taxonomy/v1/category_tree/3/get_item_aspects_for_category?category_id=${encodeURIComponent(categoryIdValue)}`);
  aspectCache.set(categoryIdValue, { at: Date.now(), aspects: r.aspects ?? [] });
  return r.aspects ?? [];
}

const sameName = (a: string, b: string) => {
  const n = (x: string) => x.toLowerCase().replace(/colou?r/g, "colour").replace(/[^a-z0-9]+/g, "");
  return n(a) === n(b);
};
/** eBay's detail for a name. A product's "Size" is "UK Shoe Size" in eBay's shoe categories, which have no plain Size. */
const aspectFor = (meta: EbayAspect[], name: string) =>
  meta.find((a) => sameName(a.localizedAspectName, name)) ??
  (/^(shoe )?size$/i.test(name.trim()) ? meta.find((a) => /^uk (shoe )?size$/i.test(a.localizedAspectName)) : undefined);
/** Values eBay wants from its list only: selection-only details, and sizes (eBay no longer takes custom sizes in many categories). */
const strictAspect = (a: EbayAspect, cat: string) =>
  a.aspectConstraint?.aspectMode === "SELECTION_ONLY" || /\bsize\b/i.test(a.localizedAspectName) || strictLearned(cat).includes(a.localizedAspectName.toLowerCase());

/** Details eBay refused custom values for in a category (error 25129), kept so they always use eBay's list. */
function strictLearned(cat: string): string[] {
  return (db().prepare(`SELECT aspect FROM value_maps WHERE channel = 'ebay-strict' AND category = ?`).all(cat) as { aspect: string }[]).map((r) => r.aspect);
}
function learnStrict(cat: string, message: string) {
  const names = [...message.matchAll(/custom values for ([^.]+)\./gi)].map((m) => m[1].trim().toLowerCase());
  for (const n of names) db().prepare(`INSERT OR IGNORE INTO value_maps (channel, category, aspect, value, mapped) VALUES ('ebay-strict', ?, ?, '', '')`).run(cat, n);
  return names.length > 0;
}

/** A detail eBay takes only from its list (selection only): stops, in plain words, when a value has no match there. */
function onlyListed(m: EbayAspect, allowed: string[], vals: string[], map: Record<string, string>) {
  if (m.aspectConstraint?.aspectMode !== "SELECTION_ONLY" || !allowed.length) return;
  const bad = vals.filter((v) => !allowed.includes(map[v] ?? v));
  if (!bad.length) return;
  if (/^department$/i.test(m.localizedAspectName)) {
    throw new Error(
      `eBay's category for this listing is for ${allowed.slice(0, 6).join(", ")}, not "${bad[0]}", so it is the wrong category for this product. Pick the right category on Add product (or set the eBay category for it on Categories), or open "Check values for each channel" under Publish if the Department itself is wrong.`,
    );
  }
  throw new Error(
    `eBay takes only its own values for ${m.localizedAspectName}, and ${bad.map((v) => `"${v}"`).join(", ")} ${bad.length > 1 ? "have" : "has"} no match. Open "Check values for each channel" under Publish and pick one, e.g. ${allowed.slice(0, 12).join(", ")}.`,
  );
}

/** Item specifics with eBay's own names and accepted values (XXL → 2XL, Age 5-6 → 5-6 Years). */
async function acceptedAspects(meta: EbayAspect[], cat: string, aspects: Record<string, string[]>): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {};
  for (const [name, vals] of Object.entries(aspects)) {
    const m = aspectFor(meta, name);
    const allowed = m?.aspectValues?.map((x) => x.localizedValue) ?? [];
    if (!m || !allowed.length) {
      out[name] = vals;
      continue;
    }
    const map = await toAccepted("ebay", cat, m.localizedAspectName, vals, allowed, strictAspect(m, cat));
    onlyListed(m, allowed, vals, map);
    out[m.localizedAspectName] = [...new Set(vals.map((v) => map[v] ?? v))];
  }
  return out;
}

/** eBay's detail for a variation name. Where eBay needs a Size and the product has a Waist instead, the waist is the Size. */
function optionAspect(meta: EbayAspect[], names: string[], n: string): EbayAspect | undefined {
  const size = meta.find((a) => sameName(a.localizedAspectName, "Size"));
  if (size?.aspectConstraint?.aspectRequired && /^waist( size)?$/i.test(n.trim()) && !names.some((x) => sameName(x, "Size"))) return size;
  return aspectFor(meta, n);
}

/** Variation options with eBay's names and accepted values. Two variations never end up the same. */
async function acceptedOptions(meta: EbayAspect[], cat: string, variants: { options: Record<string, string> }[]): Promise<Record<string, string>[]> {
  const names = [...new Set(variants.flatMap((v) => Object.keys(v.options)))];
  const maps: Record<string, { to: string; values: Record<string, string> }> = {};
  for (const n of names) {
    const m = optionAspect(meta, names, n);
    const allowed = m?.aspectValues?.map((x) => x.localizedValue) ?? [];
    const vals = [...new Set(variants.map((v) => v.options[n]).filter(Boolean))];
    maps[n] = { to: m?.localizedAspectName ?? n, values: m && allowed.length ? await toAccepted("ebay", cat, m.localizedAspectName, vals, allowed, strictAspect(m, cat)) : {} };
    if (m) onlyListed(m, allowed, vals, maps[n].values);
  }
  const seen = new Set<string>();
  return variants.map((v) => {
    const mapped = Object.fromEntries(Object.entries(v.options).map(([n, x]) => [maps[n].to, maps[n].values[x] ?? x]));
    const key = JSON.stringify(mapped);
    if (seen.has(key)) return Object.fromEntries(Object.entries(v.options).map(([n, x]) => [maps[n].to, x]));
    seen.add(key);
    return mapped;
  });
}

/** The product's values this account's eBay category does not take as they are: what is sent instead, or that nothing matches. */
export async function ebayCheckValues(p: PublishInput): Promise<ValueCheck[]> {
  const l = p.listing;
  const { cat, meta } = await fitCategory(p);
  const variants = p.variants ?? [];
  const optionNames = [...new Set(variants.flatMap((v) => Object.keys(v.options)))];
  const isOption = (k: string) => optionNames.some((n) => sameName(n, k) || sameName(optionAspect(meta, optionNames, n)?.localizedAspectName ?? n, k));
  const fields: Record<string, string[]> = {};
  for (const n of optionNames) fields[n] = [...new Set(variants.map((v) => v.options[n]).filter(Boolean))];
  const specifics = (Array.isArray(l.item_specifics) ? l.item_specifics : []) as { name: string; value: string }[];
  for (const s of specifics) if (s.name && s.value && !isOption(s.name)) fields[s.name] = [String(s.value)];
  for (const [k, v] of Object.entries(p.channelFields?.ebay ?? {})) if (String(v).trim() && !isOption(k)) fields[k] = [String(v).trim()];
  const rows: ValueCheck[] = [];
  for (const [name, vals] of Object.entries(fields)) {
    const m = optionNames.includes(name) ? optionAspect(meta, optionNames, name) : aspectFor(meta, name);
    const allowed = m?.aspectValues?.map((x) => x.localizedValue) ?? [];
    if (!m || !allowed.length) continue;
    const strict = strictAspect(m, cat);
    const map = await toAccepted("ebay", cat, m.localizedAspectName, vals, allowed, strict);
    for (const v of vals) {
      const to = map[v] ?? v;
      if (to === v && allowed.includes(v)) continue;
      const ok = allowed.includes(to);
      if (!ok && !strict) continue; // eBay takes its own wording here too
      rows.push({ field: m.localizedAspectName, value: v, sentAs: ok ? to : null, mustMatch: strict, channel: "ebay", category: cat, aspect: m.localizedAspectName, options: allowed.slice(0, 500) });
    }
  }
  return rows;
}

/** The item specifics eBay requires in a category (Department, Size Type...), for Add product. Brand comes from the account defaults. */
export async function ebayRequiredAspects(accountId: number, categoryIdValue: string): Promise<ChannelField[]> {
  const fields = (await categoryAspects(accountId, categoryIdValue))
    .filter((a) => a.aspectConstraint?.aspectRequired && a.localizedAspectName !== "Brand")
    .map((a) => ({
      key: a.localizedAspectName,
      label: a.localizedAspectName,
      options: a.aspectValues?.slice(0, 400).map((v) => ({ value: v.localizedValue, label: v.localizedValue })),
      free: a.aspectConstraint?.aspectMode !== "SELECTION_ONLY",
      ...(a.aspectConstraint?.aspectEnabledForVariations && /size|colou?r|style/i.test(a.localizedAspectName) ? { byVariation: true } : {}),
    }));
  return fields;
}

// ---------- Multi-buy offers (Marketing API, Discounts Manager) ----------
// Volume pricing ("Buy 2, save 5%; 3, save 10%; 4+, save 15%") is eBay's multi-buy: tiers for 2, 3 and 4 items.
// Bigger tiers (e.g. buy 6, save 20%) go in an order discount. eBay gives the buyer only the best one of the two.

/** True when this eBay account was connected with permission to manage discounts. */
export function ebayCanManageOffers(accountId: number) {
  const c = readCreds(accountId);
  return !!c.refresh_token && grantedScopes(c).includes("sell.marketing");
}

export type EbayPromo = {
  kind: "VOLUME_DISCOUNT" | "ORDER_DISCOUNT";
  name: string;
  description?: string;
  /** Listing IDs, or null for every fixed-price listing in the shop. */
  listingIds: string[] | null;
  rules: { minQuantity: number; pct: number }[];
  imageUrl?: string | null;
};

function promoBody(p: EbayPromo, start: Date, end: Date) {
  return {
    name: p.name.slice(0, 90),
    ...(p.description ? { description: p.description.slice(0, 50) } : {}),
    marketplaceId: MARKETPLACE,
    promotionStatus: "SCHEDULED",
    promotionType: p.kind,
    startDate: start.toISOString(),
    endDate: end.toISOString(),
    ...(p.imageUrl ? { promotionImageUrl: p.imageUrl } : {}),
    // Any mix of items counts ("Save 5% on any 2 qualifying items").
    ...(p.kind === "VOLUME_DISCOUNT" ? { applyDiscountToSingleItemOnly: false } : {}),
    inventoryCriterion: p.listingIds ? { inventoryCriterionType: "INVENTORY_BY_VALUE", listingIds: p.listingIds } : { inventoryCriterionType: "INVENTORY_ANY" },
    discountRules: p.rules.map((r, i) => ({
      discountSpecification: { minQuantity: r.minQuantity },
      discountBenefit: { percentageOffOrder: String(r.pct) },
      ruleOrder: i + 1,
    })),
  };
}

type PromoSummary = { promotionId: string; name: string; promotionStatus: string; promotionType?: string; endDate?: string };

/** The shop's discounts made by ListFlow (by name), newest first. */
export async function ebayListPromotions(accountId: number): Promise<PromoSummary[]> {
  const out: PromoSummary[] = [];
  for (let offset = 0; offset < 1000; offset += 200) {
    const r = await call<{ promotions?: PromoSummary[]; total?: number }>(accountId, `/sell/marketing/v1/promotion?marketplace_id=${MARKETPLACE}&limit=200&offset=${offset}`);
    out.push(...(r?.promotions ?? []));
    if (!r?.promotions?.length || out.length >= (r.total ?? 0)) break;
  }
  return out;
}

/** Creates or updates one discount. Returns its eBay promotion ID. A running discount whose tiers eBay will not
 *  let us change is ended and made again. */
export async function ebaySavePromotion(accountId: number, p: EbayPromo, knownId?: string | null): Promise<string> {
  const start = new Date(Date.now() + 5 * 60_000);
  // A year ahead; the daily check moves it on, so the offer never runs out.
  const end = new Date(Date.now() + 365 * 864e5);
  if (knownId) {
    try {
      const cur = await call<{ startDate?: string; promotionStatus?: string }>(accountId, `/sell/marketing/v1/item_promotion/${encodeURIComponent(knownId)}`);
      const running = cur?.promotionStatus === "RUNNING" || cur?.promotionStatus === "PAUSED";
      const s = running && cur?.startDate ? new Date(cur.startDate) : start;
      await call(accountId, `/sell/marketing/v1/item_promotion/${encodeURIComponent(knownId)}`, { method: "PUT", json: promoBody(p, s, end) });
      if (cur?.promotionStatus === "PAUSED") await ebayResumePromotion(accountId, knownId);
      return knownId;
    } catch (e) {
      // Gone, ended, or not changeable while running: end it and make a new one below.
      await ebayEndPromotion(accountId, knownId).catch(() => {});
      if (!(e instanceof ApiError)) throw e;
    }
  }
  await call(accountId, `/sell/marketing/v1/item_promotion`, { method: "POST", json: promoBody(p, start, end) });
  // eBay gives the new ID only in a header; find it by its name instead.
  const found = (await ebayListPromotions(accountId)).find((x) => x.name === p.name.slice(0, 90) && x.promotionId !== knownId && ["SCHEDULED", "RUNNING", "DRAFT"].includes(x.promotionStatus));
  if (!found) throw new Error(`eBay accepted the discount "${p.name}" but did not list it yet. It is checked again in a few minutes.`);
  return found.promotionId;
}

export async function ebayResumePromotion(accountId: number, id: string) {
  await call(accountId, `/sell/marketing/v1/promotion/${encodeURIComponent(id)}/resume`, { method: "POST" });
}

/** Stops a discount: pauses it when running, deletes it when it has not started. */
export async function ebayEndPromotion(accountId: number, id: string) {
  try {
    await call(accountId, `/sell/marketing/v1/promotion/${encodeURIComponent(id)}/pause`, { method: "POST" });
  } catch {
    await call(accountId, `/sell/marketing/v1/item_promotion/${encodeURIComponent(id)}`, { method: "DELETE" });
  }
}

// ---------- Ending a listing ----------

/** Ends the eBay listing and deletes the items behind it (each variation, then the variation group).
 *  Anything eBay no longer holds counts as already gone. */
export async function ebayRemove(accountId: number, sku: string, variantSkus: string[]) {
  // 25725: "InventoryItemGroup not found or no offers found" (already ended, e.g. by another account signed in to the same eBay store).
  const gone = (e: unknown) => e instanceof ApiError && (noOffer(e) || e.status === 404 || /25710|25702|25713|25725/.test(e.message));
  if (variantSkus.length) {
    await call(accountId, `/sell/inventory/v1/offer/withdraw_by_inventory_item_group`, {
      method: "POST",
      json: { inventoryItemGroupKey: sku, marketplaceId: MARKETPLACE },
    }).catch((e) => (gone(e) ? null : Promise.reject(e)));
    for (const v of variantSkus) {
      await call(accountId, `/sell/inventory/v1/inventory_item/${encodeURIComponent(v)}`, { method: "DELETE" }).catch((e) => (gone(e) ? null : Promise.reject(e)));
    }
    await call(accountId, `/sell/inventory/v1/inventory_item_group/${encodeURIComponent(sku)}`, { method: "DELETE" }).catch((e) => (gone(e) ? null : Promise.reject(e)));
    // A listing first published before the variations were added is a single item under the main SKU.
    await call(accountId, `/sell/inventory/v1/inventory_item/${encodeURIComponent(sku)}`, { method: "DELETE" }).catch((e) => (gone(e) ? null : Promise.reject(e)));
    return;
  }
  // Deleting the inventory item also deletes its offer and ends the live listing.
  await call(accountId, `/sell/inventory/v1/inventory_item/${encodeURIComponent(sku)}`, { method: "DELETE" }).catch((e) => (gone(e) ? null : Promise.reject(e)));
}

// ---------- Similar items ----------

/** New fixed-price items on eBay UK for these words, best match first, and the brands among them. */
export async function ebaySearch(accountId: number, query: string, excludeItemIds: string[] = []): Promise<{ items: { title: string; url: string; seller: string }[]; brands: string[] }> {
  type Found = {
    itemSummaries?: { legacyItemId?: string; title?: string; itemWebUrl?: string; seller?: { username?: string } }[];
    refinement?: { aspectDistributions?: { localizedAspectName?: string; aspectValueDistributions?: { localizedAspectValue?: string }[] }[] };
  };
  const q = query.replace(/[^\p{L}\p{N}\s'&-]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 100);
  if (!q) return { items: [], brands: [] };
  const filter = encodeURIComponent("buyingOptions:{FIXED_PRICE},conditions:{NEW},itemLocationCountry:GB");
  const r = await call<Found>(accountId, `/buy/browse/v1/item_summary/search?q=${encodeURIComponent(q)}&filter=${filter}&fieldgroups=MATCHING_ITEMS,ASPECT_REFINEMENTS&limit=100`);
  return {
    items: (r.itemSummaries ?? []).filter((i) => !excludeItemIds.includes(String(i.legacyItemId ?? ""))).map((i) => ({ title: String(i.title ?? ""), url: String(i.itemWebUrl ?? ""), seller: String(i.seller?.username ?? "") })),
    brands: (r.refinement?.aspectDistributions ?? []).filter((a) => a.localizedAspectName === "Brand").flatMap((a) => a.aspectValueDistributions ?? []).map((v) => String(v.localizedAspectValue ?? "")).filter(Boolean),
  };
}

// ---------- Prices of similar items ----------

export type MarketPrices = { count: number; low: number; middle: number; high: number; examples: { title: string; price: number; url: string }[] };

/**
 * What similar new items sell for on eBay UK now (item price plus postage), from eBay's Browse search:
 * the cheapest quarter, the middle and the dearest quarter, ignoring the far ends. Null when too few are found.
 */
export async function ebayMarketPrices(accountId: number, query: string, excludeItemIds: string[] = [], product = query): Promise<MarketPrices | null> {
  type Summary = { legacyItemId?: string; title?: string; price?: { value?: string; currency?: string }; shippingOptions?: { shippingCost?: { value?: string } }[]; itemWebUrl?: string };
  const pack = packOf(product);
  const words = query.replace(/[^\p{L}\p{N}\s'&-]+/gu, " ").replace(/\s+/g, " ").trim();
  const q = (pack && packOf(words)?.count !== pack.count ? `${pack.words} ${words}` : words).slice(0, 100);
  if (!words) return null;
  const filter = encodeURIComponent("buyingOptions:{FIXED_PRICE},conditions:{NEW},itemLocationCountry:GB,priceCurrency:GBP");
  const r = await call<{ itemSummaries?: Summary[] }>(accountId, `/buy/browse/v1/item_summary/search?q=${encodeURIComponent(q)}&filter=${filter}&limit=60`);
  const items = (r.itemSummaries ?? [])
    .filter((i) => i.price?.currency === "GBP" && Number(i.price.value) > 0 && !excludeItemIds.includes(String(i.legacyItemId ?? "")))
    .filter((i) => !pack || samePack(String(i.title ?? ""), pack.count))
    .map((i) => ({ title: String(i.title ?? ""), price: Math.round((Number(i.price!.value) + (Number(i.shippingOptions?.[0]?.shippingCost?.value) || 0)) * 100) / 100, url: String(i.itemWebUrl ?? "") }));
  if (items.length < 4) return null;
  const sorted = [...items].sort((a, b) => a.price - b.price);
  const at = (f: number) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round((sorted.length - 1) * f)))].price;
  const middle = at(0.5);
  return {
    count: items.length,
    low: at(0.25),
    middle,
    high: at(0.75),
    examples: sorted.filter((i) => i.price >= at(0.25) && i.price <= at(0.75)).slice(0, 3),
  };
}
