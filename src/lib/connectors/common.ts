import { db, type Account } from "../db";
import { decrypt, encrypt } from "../secrets";

export class ApiError extends Error {
  constructor(message: string, public status?: number, public body?: unknown) {
    super(message);
  }
}

/** fetch + JSON with readable errors. */
export async function api<T = unknown>(url: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const headers = new Headers(init.headers);
  let body = init.body;
  if (init.json !== undefined) {
    headers.set("content-type", "application/json");
    body = JSON.stringify(init.json);
  }
  if (!headers.has("accept")) headers.set("accept", "application/json");
  const res = await fetch(url, { ...init, headers, body, signal: init.signal ?? AbortSignal.timeout(60_000) });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!res.ok) {
    throw new ApiError(`${res.status} ${summarise(data) || res.statusText}`, res.status, data);
  }
  return data as T;
}

/** Pulls the human-readable part out of marketplace error bodies. */
export function summarise(data: unknown): string {
  if (!data) return "";
  if (typeof data === "string") return data.slice(0, 300);
  const d = data as Record<string, unknown>;
  const errs = (d.errors ?? d.Errors ?? d.issues) as { message?: string; longMessage?: string; Message?: string; parameters?: { name?: string; value?: string }[] }[] | undefined;
  if (Array.isArray(errs) && errs.length) {
    // eBay's general "The request has errors" names the faulty field only in its parameters.
    return errs
      .map((e) => {
        const text = e.longMessage || e.message || e.Message || "";
        const params = (e.parameters ?? []).map((x) => [x.name, x.value].filter(Boolean).join(": ")).filter(Boolean);
        return params.length ? `${text} (${params.join("; ")})` : text;
      })
      .filter(Boolean)
      .join("; ")
      .slice(0, 800);
  }
  if (typeof d.error_description === "string") return d.error_description;
  if (typeof d.error === "string") return d.error;
  if (typeof d.message === "string") return d.message;
  return JSON.stringify(d).slice(0, 300);
}

export type Creds = Record<string, string | number | undefined>;

export function getAccount(id: number): Account & { credentials: string | null } {
  return db().prepare(`SELECT * FROM accounts WHERE id = ?`).get(id) as Account & { credentials: string | null };
}

export function readCreds(accountId: number): Creds {
  return decrypt<Creds>(getAccount(accountId)?.credentials) ?? {};
}

export function saveCreds(accountId: number, creds: Creds, connected = true) {
  db().prepare(`UPDATE accounts SET credentials = ?, connected = ?, sync_error = NULL WHERE id = ?`).run(encrypt(creds), connected ? 1 : 0, accountId);
}

/** Keeps the marketplace username with the sign-in, without touching anything else about the account. */
export function setLogin(accountId: number, login: string) {
  db().prepare(`UPDATE accounts SET credentials = ? WHERE id = ?`).run(encrypt({ ...readCreds(accountId), login }), accountId);
}

export function log(accountId: number | null, kind: string, message: string, ok = true) {
  db().prepare(`INSERT INTO sync_log (account_id, kind, message, ok) VALUES (?, ?, ?, ?)`).run(accountId, kind, message.slice(0, 1000), ok ? 1 : 0);
  if (!ok && accountId) db().prepare(`UPDATE accounts SET sync_error = ? WHERE id = ?`).run(message.slice(0, 500), accountId);
}

export function appUrl() {
  const u = process.env.APP_URL;
  if (!u) throw new Error("Set APP_URL (your app's web address) in your hosting settings.");
  return u.replace(/\/$/, "");
}

/** What a connector needs to publish one product to one account. */
/** One value of a product as a marketplace category takes it. sentAs null: nothing on the category's list matches. */
export type ValueCheck = {
  field: string;
  value: string;
  sentAs: string | null;
  /** The category takes only values from its list. */
  mustMatch: boolean;
  /** Where a picked value is kept (value_maps), so it is used from then on. */
  channel: string;
  category: string;
  aspect: string;
  options: string[];
};
export type AccountValues = { accountId: number; account: string; rows: ValueCheck[]; error?: string };

export type PublishInput = {
  accountId: number;
  productId: number;
  sku: string;
  quantity: number;
  price: number | null;
  listing: Record<string, unknown>; // already has account defaults applied
  extra: Record<string, string | number>;
  master: Record<string, unknown> | null;
  imageUrls: string[];
  offerId?: string | null;
  externalId?: string | null;
  weightG?: number | null;
  /** Parcel size in cm, from the product's Shipping & compliance size. */
  packageCm?: { l: number; w: number; h: number } | null;
  /** Variations, when the product has them. */
  variants?: { sku: string; quantity: number; price: number | null; options: Record<string, string>; ean?: string | null; /** This variation's shipping weight in grams (its own, else the product's). */ weightG?: number | null; imageUrl?: string | null; /** This variation's own photo first, then the product's general photos (infographics), never other colours' photos. */ imageUrls?: string[] }[];
  /** Product basics (material, country of origin, care...), with Settings → Product defaults for any left empty. */
  basics?: { material?: string; origin?: string; care?: string; target?: string; features?: string; size?: unknown } | null;
  /** Required marketplace details typed on Add product: {amazon: {fabric_type: "Cotton"}, ebay: {Department: "Men"}, tiktok: {"100392": "1000059"}}. */
  channelFields?: Record<string, Record<string, string>>;
  /** The product's own EAN (or "Does not apply"); empty means use the default. */
  ean?: string | null;
  /** From the product's ListFlow category: the marketplace's own category, and the shop's matching category. */
  category?: { marketplace?: string; /** ListFlow filled the marketplace category in itself, from another product. */ found?: boolean; storePath?: string[]; shopSectionId?: string; /** The product's own (deepest) ListFlow category. */ categoryId?: number; /** "Men > Vests". */ path?: string };
};

/** eBay's package weight and size for one inventory item: shipping compliance only, never shown in the listing text. */
export function ebayPackage(weightG: number | null | undefined, cm: { l: number; w: number; h: number } | null | undefined) {
  const w = weightG && weightG > 0 ? { weight: { value: Math.round(weightG), unit: "GRAM" } } : {};
  const d = cm && cm.l > 0 && cm.w > 0 && cm.h > 0 ? { dimensions: { length: cm.l, width: cm.w, height: cm.h, unit: "CENTIMETER" } } : {};
  return Object.keys(w).length || Object.keys(d).length ? { packageWeightAndSize: { ...d, ...w } } : {};
}

export type PublishResult = { externalId: string; offerId?: string; url?: string };

/** eBay/Amazon/Etsy carrier names for common UK couriers. */
export function carrierFor(channel: "ebay" | "etsy" | "amazon" | "tiktok", carrier: string | null): string {
  if (channel === "tiktok") channel = "amazon";
  const c = (carrier || "Royal Mail").toLowerCase();
  const table: Record<string, Record<string, string>> = {
    ebay: { "royal mail": "RoyalMail", evri: "Evri", hermes: "Evri", dpd: "DPD", parcelforce: "Parcelforce", yodel: "Yodel", dhl: "DHL", ups: "UPS", fedex: "FedEx" },
    etsy: { "royal mail": "royal-mail", evri: "evri", hermes: "evri", dpd: "dpd-uk", parcelforce: "parcelforce", yodel: "yodel", dhl: "dhl", ups: "ups", fedex: "fedex" },
    amazon: { "royal mail": "Royal Mail", evri: "Evri", hermes: "Evri", dpd: "DPD UK", parcelforce: "Parcelforce", yodel: "Yodel", dhl: "DHL", ups: "UPS", fedex: "FedEx" },
  };
  for (const [k, v] of Object.entries(table[channel])) if (c.includes(k)) return v;
  return carrier || "Other";
}

/** An order the marketplace already shows as fully dispatched. */
export type Dispatched = {
  order_ref: string;
  shipped_at?: string | null;
  tracking?: string | null;
  carrier?: string | null;
  /** Dispatched for certain, but its tracking number could not be read this time. */
  problem?: string;
  /** Anything but dispatched: cancelled there, or (eBay) still waiting, which shows that this login knows the order. */
  state?: "cancelled" | "waiting";
};
/** An order still to ship in ListFlow, to look up on its marketplace. */
export type OpenOrder = { order_ref: string; order_date: string };

/** Runs a lookup on groups of order numbers. One the marketplace refuses (400 or 404) is split, so a single wrong number holds up only itself. */
export async function inGroups<T>(refs: string[], size: number, get: (group: string[]) => Promise<T[]>): Promise<T[]> {
  const out: T[] = [];
  const run = async (g: string[]): Promise<void> => {
    try {
      out.push(...(await get(g)));
    } catch (e) {
      if (!(e instanceof ApiError) || (e.status !== 400 && e.status !== 404)) throw e;
      if (g.length === 1) return;
      const half = Math.ceil(g.length / 2);
      await run(g.slice(0, half));
      await run(g.slice(half));
    }
  };
  for (let i = 0; i < refs.length; i += size) await run(refs.slice(i, i + size));
  return out;
}

/** Marketplace courier codes ("RoyalMail", "DPD_UK") as ListFlow writes them. */
export function carrierName(code: string | null | undefined): string | null {
  const c = code?.trim();
  if (!c) return null;
  const k = c.toLowerCase().replace(/[^a-z]/g, "");
  const known: [RegExp, string][] = [[/^royalmail/, "Royal Mail"], [/^(evri|hermes|myhermes)/, "Evri"], [/^dpd/, "DPD"], [/^parcelforce/, "Parcelforce"], [/^yodel/, "Yodel"], [/^dhl/, "DHL"], [/^ups/, "UPS"], [/^fedex/, "FedEx"]];
  return known.find(([re]) => re.test(k))?.[1] ?? c;
}

/** One detail a marketplace category requires, for the Add product page. */
export type ChannelField = {
  key: string;
  label: string;
  hint?: string;
  /** Values the marketplace allows (value sent, label shown). */
  options?: { value: string; label: string }[];
  /** Options are suggestions: any text is allowed. */
  free?: boolean;
  /** Comes from the variations (size, colour...): needed only for a product without them. */
  byVariation?: boolean;
  /** Not typed here: ListFlow fills it (from the variations or the AI). */
  auto?: string;
};
