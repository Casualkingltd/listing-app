import { db } from "./db";
import { isWeightName, listingKeyFor } from "./channels";
import { storedTitle, titleMax } from "./titleVariants";

// Default settings for each selling account, applied to every product listed
// on it. Any of them can be changed for one product on one account.

export const ACCOUNT_FIELDS = [
  { key: "brand", label: "Brand name", hint: "Used when the product has no brand of its own" },
  { key: "manufacturer", label: "Manufacturer", hint: "Sent as the manufacturer on every listing" },
  { key: "brand_force", label: "Always use this brand", hint: "Use the brand above even when the product has one", type: "checkbox" },
  { key: "price_markup_pct", label: "Price markup (%)", hint: "Added to your selling price, e.g. 10 for fees on this account", type: "number" },
  { key: "price_add", label: "Add to price (£)", hint: "Fixed amount added after the markup", type: "number" },
  { key: "price_ending", label: "Price ending", type: "select", options: ["", ".99", ".95", ".49", ".00"], hint: "Round the price up to this ending" },
  { key: "condition", label: "Condition", hint: "Used when Add product is left on Account default" },
  { key: "handling_days", label: "Handling time (working days)", type: "number", hint: "Used when Add product is left on Account default" },
  { key: "postage_policy", label: "Postage policy or service", hint: "Name of the policy on that marketplace, e.g. Free 48h" },
  { key: "returns_policy", label: "Returns policy", hint: "Name of the policy, e.g. 30 days free returns" },
  { key: "payment_policy", label: "Payment policy" },
  { key: "item_location", label: "Item location", hint: "Town and postcode, e.g. Birmingham, B10 0AA" },
  { key: "vat_rate", label: "VAT rate (%)", type: "number" },
  { key: "vat_inclusive", label: "Prices include VAT", type: "select", options: ["", "Yes", "No"], hint: "No: VAT is added on top of your price for this account" },
  { key: "sku_prefix", label: "SKU prefix", hint: "Put in front of every SKU on this account, e.g. A2-. Changing it later only affects new listings" },
  { key: "stock_buffer", label: "Stock buffer", type: "number", hint: "Show this many fewer than you hold, e.g. 1" },
  { key: "amazon_fulfilment", label: "Amazon fulfilment", type: "select", options: ["", "Merchant (FBM)", "Amazon (FBA)"], hint: "FBA: Amazon holds the stock, so the app does not send stock counts", channel: "amazon" },
  { key: "ebay_best_offer", label: "eBay Best Offer", type: "select", options: ["", "On", "Off"], hint: "Let buyers send offers", channel: "ebay" },
  { key: "category", label: "Default category", hint: "Used when no category is set on the listing" },
  { key: "title_prefix", label: "Title starts with" },
  { key: "title_suffix", label: "Title ends with" },
  { key: "description_header", label: "Description header", type: "textarea", hint: "Added above every description" },
  { key: "description_footer", label: "Description footer", type: "textarea", hint: "Added below every description, e.g. shop info, returns note" },
] as const;

/** The settings shown in the "Default settings for each account" table on Selling accounts. */
export const TABLE_KEYS = [
  "brand", "manufacturer", "condition", "handling_days", "postage_policy", "returns_policy", "payment_policy", "item_location",
  "vat_rate", "vat_inclusive", "sku_prefix", "price_markup_pct", "price_add", "stock_buffer", "amazon_fulfilment", "ebay_best_offer", "description_footer",
] as const;

export function fieldFor(key: string) {
  return ACCOUNT_FIELDS.find((f) => f.key === key)!;
}

/** Shown for this marketplace? Some settings only exist on Amazon or eBay. */
export function fieldApplies(key: string, channel: string) {
  const f = fieldFor(key);
  return !("channel" in f) || f.channel === channel;
}

/** The SKU as it is on this account: the account's SKU prefix in front. */
export function accountSku(sku: string, prefix?: string | null) {
  const pre = (prefix ?? "").trim();
  return pre && !sku.toUpperCase().startsWith(pre.toUpperCase()) ? pre + sku : sku;
}

/** The stock count shown on this account: what we hold, less the account's stock buffer. */
export function bufferedQty(qty: number, s: AccountSettings) {
  return Math.max(0, qty - Math.max(0, Math.floor(Number(s.stock_buffer) || 0)));
}

export function isFba(s: AccountSettings) {
  return s.amazon_fulfilment === "Amazon (FBA)";
}

export type AccountSettings = Partial<Record<(typeof ACCOUNT_FIELDS)[number]["key"], string>>;

export function getAccountSettings(accountId: number): AccountSettings {
  const r = db().prepare(`SELECT defaults FROM accounts WHERE id = ?`).get(accountId) as { defaults: string | null } | undefined;
  return r?.defaults ? JSON.parse(r.defaults) : {};
}

export function getTargetOverrides(productId: number, accountId: number): AccountSettings & { price?: string; title?: string } {
  const r = db().prepare(`SELECT overrides FROM listing_targets WHERE product_id = ? AND account_id = ?`).get(productId, accountId) as { overrides: string | null } | undefined;
  return r?.overrides ? JSON.parse(r.overrides) : {};
}

/** A £ price typed for this product on this account (Price and profit, "Price £"), or null. Price check never changes it. */
export function typedPrice(productId: number, accountId: number): number | null {
  const o = getTargetOverrides(productId, accountId) as { price?: string; target_pct?: string; target_gbp?: string };
  return o.price && !o.target_pct && !o.target_gbp && Number(o.price) > 0 ? Number(o.price) : null;
}

/** Saves a new typed £ price for this product on this account (when you press Use on a Price check suggestion). */
export function setTypedPrice(productId: number, accountId: number, price: number) {
  const o = getTargetOverrides(productId, accountId) as Record<string, string>;
  delete o.target_pct;
  delete o.target_gbp;
  o.price = price.toFixed(2);
  db().prepare(`UPDATE listing_targets SET overrides = ? WHERE product_id = ? AND account_id = ?`).run(JSON.stringify(o), productId, accountId);
}

export function readSettingsForm(f: FormData, extra: string[] = []): Record<string, string> {
  const out: Record<string, string> = {};
  for (const fd of ACCOUNT_FIELDS) {
    if ("type" in fd && fd.type === "checkbox") {
      if (f.get(fd.key) === "on") out[fd.key] = "1";
      continue;
    }
    const v = String(f.get(fd.key) ?? "").trim();
    if (v) out[fd.key] = v;
  }
  for (const k of extra) {
    const v = String(f.get(k) ?? "").trim();
    if (v) out[k] = v;
  }
  return out;
}

export function applyPrice(base: number | null, s: AccountSettings): number | null {
  if (base == null) return null;
  let p = base * (1 + (Number(s.price_markup_pct) || 0) / 100) + (Number(s.price_add) || 0);
  // Prices typed without VAT for this account: add it on top.
  if (s.vat_inclusive === "No" && Number(s.vat_rate) > 0) p *= 1 + Number(s.vat_rate) / 100;
  const end = s.price_ending;
  if (end) {
    const cents = Number(end);
    const whole = Math.floor(p);
    p = whole + cents >= p - 1e-9 ? whole + cents : whole + 1 + cents;
  }
  return Math.round(p * 100) / 100;
}

type Listing = Record<string, unknown>;

/**
 * The listing as it goes to one account: channel listing + account defaults +
 * this product's changes for that account.
 */
export function listingForAccount(opts: {
  accountId: number;
  accountChannel: string;
  productId: number;
  sellPrice: number | null;
  masterBrand: string | null;
  listing: Listing;
}) {
  const s = { ...getAccountSettings(opts.accountId), ...getTargetOverrides(opts.productId, opts.accountId) } as AccountSettings & { price?: string; title?: string };
  const key = listingKeyFor(opts.accountChannel);
  const out: Listing = { ...opts.listing };

  // Title: product override, else prefix + title + suffix, kept within the channel limit.
  // With "different title on each account" on, the account's own wording replaces the listing title.
  const max = titleMax(key);
  const listingTitle = String(out.title ?? "");
  const own = storedTitle(opts.productId, opts.accountId, listingTitle.trim());
  let title = s.title || [s.title_prefix, own ?? listingTitle, s.title_suffix].filter(Boolean).join(" ");
  if ([...title].length > max) title = [...title].slice(0, max).join("").replace(/\s+\S*$/, "");
  out.title = title;
  const titleSource: "account" | "varied" | "listing" = s.title ? "account" : own ? "varied" : "listing";

  // Description header/footer
  const descKey = "description_html" in out ? "description_html" : "description" in out ? "description" : null;
  if (descKey && (s.description_header || s.description_footer)) {
    const html = descKey === "description_html";
    const wrap = (t?: string) => (t ? (html ? `<p>${t.replace(/\n/g, "<br>")}</p>` : t) : "");
    out[descKey] = [wrap(s.description_header), String(out[descKey] ?? ""), wrap(s.description_footer)].filter(Boolean).join(html ? "\n" : "\n\n");
  }

  // Brand
  // Amazon: every account uses the brand the GTIN exemption is for (Settings → Listing defaults),
  // unless this product on this account has its own brand typed in.
  const amazonBrand = opts.accountChannel === "amazon" ? ((db().prepare(`SELECT value FROM settings WHERE key = 'amazon_brand'`).get() as { value: string } | undefined)?.value?.trim() || "") : "";
  const mine = getTargetOverrides(opts.productId, opts.accountId) as { condition?: string; handling_days?: string };
  // Amazon: the account's own brand (its GTIN exemption brand), else the one in Settings.
  const brand = opts.accountChannel === "amazon" && (s.brand || amazonBrand) ? s.brand || amazonBrand : s.brand_force === "1" ? s.brand : opts.masterBrand || s.brand;
  for (const listKey of ["item_specifics", "attributes"]) {
    // Weight is for postage only: never an item specific or attribute (also for listings written before this rule).
    if (Array.isArray(out[listKey])) out[listKey] = (out[listKey] as { name: string; value: string }[]).filter((x) => !isWeightName(String(x.name ?? "")));
    const arr = out[listKey];
    if (brand && Array.isArray(arr)) {
      const rest = (arr as { name: string; value: string }[]).filter((x) => x.name.toLowerCase() !== "brand");
      out[listKey] = [{ name: "Brand", value: brand }, ...rest];
    }
    const arr2 = out[listKey];
    if (s.manufacturer && Array.isArray(arr2)) {
      const rest = (arr2 as { name: string; value: string }[]).filter((x) => x.name.toLowerCase() !== "manufacturer");
      out[listKey] = [...rest, { name: "Manufacturer", value: s.manufacturer }];
    }
  }

  // Product basics (typed on Add product) beat the account defaults; a change for this product on this account beats both.
  const prod = db().prepare(`SELECT basics FROM products WHERE id = ?`).get(opts.productId) as { basics: string | null } | undefined;
  const basics = prod?.basics ? (JSON.parse(prod.basics) as { condition?: string; handling_days?: string }) : {};
  if (basics.condition && !mine.condition) s.condition = basics.condition;
  if (basics.handling_days && !mine.handling_days) s.handling_days = basics.handling_days;
  if (s.condition && "condition" in out) out.condition = s.condition;
  if (s.category && "category_suggestion" in out && !out.category_suggestion) out.category_suggestion = s.category;

  const price = s.price ? Number(s.price) : applyPrice(opts.sellPrice, s);
  return {
    listing: out,
    titleSource,
    extra: {
      Brand: brand ?? "",
      Price: price ?? "",
      Condition: s.condition ?? String(out.condition ?? ""),
      "Dispatch days": s.handling_days ?? "",
      "Postage policy": s.postage_policy ?? "",
      "Returns policy": s.returns_policy ?? "",
      "Payment policy": s.payment_policy ?? "",
      "Item location": s.item_location ?? "",
      "VAT %": s.vat_rate ?? "",
      "Prices include VAT": s.vat_inclusive ?? "",
      Manufacturer: s.manufacturer ?? "",
      ...(opts.accountChannel === "amazon" ? { Fulfilment: isFba(s) ? "FBA" : "Merchant" } : {}),
      ...(opts.accountChannel === "ebay" ? { "Best offer": s.ebay_best_offer === "On" ? "Yes" : "No" } : {}),
      Category: (out.category_suggestion as string) || s.category || "",
    },
  };
}
