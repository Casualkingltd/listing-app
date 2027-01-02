import { db } from "./db";
import { getSettings } from "./settings";
import { getAccountSettings, getTargetOverrides } from "./accountSettings";
import { marketplaceLabel } from "./channels";

// Brand and barcode (GTIN/EAN) come from the seller's own defaults:
// - Brand: each account's "Brand name" (Channels → Default settings); Amazon accounts
//   fall back to the GTIN exemption brand in Settings → Listing defaults.
// - Barcode: Amazon uses the GTIN exemption when no real EAN is typed; every other
//   channel sends the "EAN on other channels" default ("Does not apply").
// So the AI need not ask for them, and notes asking for them are hidden.

type Acc = { id: number; channel: string; name: string };

/** The accounts this product goes to; all active accounts while none are picked yet. */
function accountsFor(productId?: number | null): Acc[] {
  const d = db();
  const picked = productId
    ? (d.prepare(`SELECT a.id, a.channel, a.name FROM listing_targets t JOIN accounts a ON a.id = t.account_id WHERE t.product_id = ?`).all(productId) as Acc[])
    : [];
  return picked.length ? picked : (d.prepare(`SELECT id, channel, name FROM accounts WHERE active = 1`).all() as Acc[]);
}

export type DefaultsCover = {
  brand: boolean;
  gtin: boolean;
  /** Brand used on each account, e.g. [{ account: "Main eBay", channel: "eBay", brand: "Unbranded" }]. */
  brands: { account: string; channel: string; brand: string }[];
  amazonBrand: string;
  eanDefault: string;
  hasAmazon: boolean;
};

export function defaultsCover(productId?: number | null): DefaultsCover {
  const s = getSettings();
  const amazonBrand = s.amazon_brand?.trim() || "";
  const eanDefault = s.ean_default?.trim() || "Does not apply";
  const accs = accountsFor(productId);
  const brands = accs.map((a) => {
    const own = (productId ? getTargetOverrides(productId, a.id).brand : "")?.trim() || getAccountSettings(a.id).brand?.trim() || "";
    return { account: a.name, channel: marketplaceLabel(a.channel), brand: own || (a.channel === "amazon" ? amazonBrand : "") };
  });
  const hasAmazon = accs.some((a) => a.channel === "amazon");
  const brand = accs.length ? brands.every((b) => b.brand) : !!amazonBrand;
  // Amazon needs a brand for the GTIN exemption; the other channels always get the EAN default.
  const gtin = accs.length ? accs.every((a, i) => a.channel !== "amazon" || !!brands[i].brand) : !!amazonBrand;
  return { brand, gtin, brands: brands.filter((b) => b.brand), amazonBrand, eanDefault, hasAmazon };
}

/** Every brand that is the seller's own: account defaults, this product's account settings, Settings and prompts. */
export function ownBrandNames(productId?: number | null): string[] {
  const covers = [defaultsCover(), ...(productId ? [defaultsCover(productId)] : [])];
  const prompts = (db().prepare(`SELECT defaults FROM prompts`).all() as { defaults: string | null }[]).map((r) => (r.defaults ? String(JSON.parse(r.defaults).brand ?? "") : ""));
  return [...new Set([...covers.flatMap((c) => [c.amazonBrand, ...c.brands.map((b) => b.brand)]), ...prompts].map((b) => b.trim()).filter(Boolean))];
}

/** Tells the AI which details the seller's defaults already fill, so it does not ask for them. */
export function defaultsForAi(productId?: number | null): string {
  const c = defaultsCover(productId);
  const lines: string[] = [];
  if (c.brand) {
    const list = [...new Set(c.brands.map((b) => `${b.channel} (${b.account}): ${b.brand}`))].join("; ");
    lines.push(
      `- Brand: already set in the seller's account defaults and added to every listing by the app${list ? ` (${list})` : ""}.` +
        ` Set master.brand only to a brand the seller's notes give for this product, otherwise null. Do not add any note about brand, brand name or brand rights to master.needs_checking.`,
    );
  }
  if (c.gtin) {
    lines.push(
      `- Barcode (GTIN/EAN/UPC): already handled by the seller's defaults.${c.hasAmazon ? ` Amazon listings use the seller's GTIN exemption${c.amazonBrand ? ` for the brand ${c.amazonBrand}` : ""}, so no EAN is needed.` : ""}` +
        ` Other channels send "${c.eanDefault}" when there is no barcode. Put a barcode in master.gtin only if one is in the sources. Do not add any note about barcodes, GTIN, EAN, UPC or GTIN exemptions to master.needs_checking.`,
    );
  }
  return lines.length ? `SELLER'S CHANNEL DEFAULTS (these win over any instruction to ask about these details):\n${lines.join("\n")}` : "";
}

const BRAND_RE = /\bbrand(s|ed|ing)?\b|brand registry/i;
const GTIN_RE = /\b(gtin|ean|upc|barcode|bar code)s?\b/i;

/** True when a "check before publishing" note only asks for a brand or barcode that the defaults already cover. */
export function coveredNote(note: string, c: Pick<DefaultsCover, "brand" | "gtin">): boolean {
  const b = BRAND_RE.test(note);
  const g = GTIN_RE.test(note);
  if (!b && !g) return false;
  return (!b || c.brand) && (!g || c.gtin);
}

/** True for a "must fill" detail (from a category prompt) that the defaults fill in. */
export function coveredField(name: string, c: Pick<DefaultsCover, "brand" | "gtin">): boolean {
  const n = name.trim().toLowerCase();
  if (c.brand && /^brand( name)?$/.test(n)) return true;
  if (c.gtin && /^(gtin|ean|upc|barcode|gtin\/ean|ean\/gtin|ean\/upc)$/.test(n)) return true;
  return false;
}
