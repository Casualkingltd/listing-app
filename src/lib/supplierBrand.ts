import type { Generation } from "./channels";

// The brand on a supplier's page, label or screenshot ("BRAND: KAPTON") is the supplier's, not the seller's:
// it is read so that it can be recognised, then kept out of every listing. The channels' Brand field uses the
// seller's own brand instead (account defaults, prompt, or one typed in the notes).

/** How Add product writes the brand it read into the notes. Changing the line to "Brand: X" uses that brand. */
export const SUPPLIER_BRAND_LABEL = "Supplier's brand (kept out of listings)";

export const READ_BRAND_RULE =
  "SUPPLIER'S BRAND: put a brand shown on the page, label, screenshots or product in the brand field only. Never write it in the product name, features, care, pack contents, other details, search words, option values or anything else.";

export const WRITE_BRAND_RULE = `SUPPLIER'S BRAND: a brand name seen in the photos, screenshots, labels, pasted text or page is the supplier's. Never write it anywhere: not in a title, summary, feature, bullet point, description, item specific, attribute, material, tag or search term. A notes line starting "${SUPPLIER_BRAND_LABEL}" names one to leave out. Use a brand only when the seller's own notes, instructions or defaults give it; otherwise master.brand is null, the eBay Brand item specific is "Unbranded", and titles start with the product type. Names of things the product fits ("compatible with ...") may stay.`;

const LINE = /^[ \t]*Supplier['’]s brand \(kept out of listings\)[ \t]*:[ \t]*(.*)$/gim;

export function supplierBrandsIn(notes: string | null | undefined): string[] {
  return [...(notes ?? "").matchAll(LINE)].map((m) => m[1].trim()).filter(Boolean);
}
/** Notes for an AI that has no use for the supplier's brand (pictures, A+). */
export const withoutSupplierBrand = (notes: string) => notes.replace(LINE, "").replace(/\n{2,}/g, "\n").trim();

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const GENERIC = /^(unbranded|generic|does not apply|not applicable|n a|na|none|no brand|unknown|own brand|not (specified|stated|known))( |$)/;
const isName = (b: string) => norm(b).length > 1 && !GENERIC.test(norm(b));

/** Where the seller's own brands are found: a list of names, and text the seller wrote (notes). */
export type OwnBrands = { names: string[]; text: string };

export function isOwnBrand(brand: string, own: OwnBrands): boolean {
  const b = norm(brand);
  return own.names.some((n) => norm(n) === b) || ` ${norm(own.text.replace(LINE, ""))} `.includes(` ${b} `);
}

export const isSupplierBrand = (brand: string, own: OwnBrands) => isName(brand) && !isOwnBrand(brand, own);

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
const titled = (s: string) => s.toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (_, a: string, c: string) => a + c.toUpperCase());

/**
 * Takes a brand name out of text. Only the name written as a name (KAPTON, Kapton) is removed, so a brand that is
 * also a word ("Next") does not break sentences; anyCase is for search words, which are all lower case.
 */
export function removeBrand(text: string, brand: string, anyCase = false): string {
  const names = [...new Set([brand.trim(), brand.trim().toUpperCase(), titled(brand.trim())])].map(esc).join("|");
  const flags = anyCase ? "giu" : "gu";
  const word = `(?<![\\p{L}\\p{N}])(?:${names})(?![\\p{L}\\p{N}])[®™]?(?:['’]s(?![\\p{L}]))?`;
  if (!new RegExp(word, flags).test(text)) return text;
  return text
    .split("\n")
    .flatMap((line) => {
      if (!new RegExp(word, flags).test(line)) return [line];
      // "Brand: KAPTON" says nothing else.
      if (new RegExp(`^[\\s\\-•*]*brand( name)?\\s*[:\\-–]?\\s*(${names})[®™]?[\\s.]*$`, "iu").test(line)) return [];
      const kept = line
        .replace(new RegExp(`(^[\\s\\-•*]*|[.!?]\\s+)${word}\\s+(\\p{L})`, flags), (_, a: string, c: string) => a + c.toUpperCase())
        .replace(new RegExp(`(?:^|\\s+)(?:[Bb]y|[Ff]rom)\\s+${word}`, flags), "")
        .replace(new RegExp(word, flags), "")
        .replace(/\(\s*\)|\[\s*\]/g, "")
        .replace(/(\S)[ \t]{2,}/g, "$1 ")
        .replace(/[ \t]+([,.;:!?])/g, "$1")
        .replace(/([-–—|,:])(\s*[-–—|,:])+/g, "$1")
        .replace(/^\s*[|,:–—]\s*|\s*[-–—|,:]\s*$/g, "");
      return /[\p{L}\p{N}]/u.test(kept) ? [kept] : [];
    })
    .join("\n");
}

export const removeBrands = (text: string, brands: string[], anyCase = false) => brands.reduce((t, b) => removeBrand(t, b, anyCase), text);

function removeFromHtml(html: string, brands: string[]): string {
  const flat = (s: string) => norm(s.replace(/<[^>]+>/g, " "));
  return html
    .replace(/<(li|tr|p)\b[^>]*>(?:(?!<(?:li|tr|p|ul|ol|table)\b)[\s\S])*?<\/\1>/gi, (block) =>
      brands.some((b) => [`brand ${norm(b)}`, `brand name ${norm(b)}`, norm(b)].includes(flat(block))) ? "" : block,
    )
    .replace(/(^|>)([^<]+)(?=<|$)/g, (m, start: string, t: string) => {
      const kept = removeBrands(t, brands);
      if (kept === t) return m;
      // Keep the space next to a tag: "Soft <b>fleece</b>".
      return start + (/^\s/.test(t) && !/^\s/.test(kept) ? " " : "") + kept + (/\s$/.test(t) && !/\s$/.test(kept) ? " " : "");
    });
}

/** Takes every brand that is not the seller's own out of what the AI wrote. `known` are the ones Add product read. */
export function stripSupplierBrand(g: Generation, own: OwnBrands, known: string[] = []): Generation {
  const pairs = [g.master.specifications, g.ebay.item_specifics, g.amazon.attributes, g.tiktok.attributes, ...g.custom_channels.map((c) => c.attributes)].flat();
  const found = [...known, g.master.brand ?? "", ...pairs.filter((x) => /^brand( name)?$/i.test(x.name.trim())).map((x) => x.value)];
  // Longest first, so "Kapton Workwear" goes before "Kapton".
  const brands = [...new Set(found.map((b) => b.trim()))].filter((b) => isSupplierBrand(b, own)).sort((a, b) => b.length - a.length);
  if (!brands.length) return g;
  const bad = (v: string) => brands.some((b) => norm(b) === norm(v));
  const text = (s: string) => removeBrands(s, brands);
  const title = (s: string) => text(s).trim() || s;
  const list = (l: string[]) => l.map(text).filter((x) => x.trim());
  const clean = <T extends { name: string; value: string }>(l: T[]) => l.filter((x) => !bad(x.value)).map((x) => ({ ...x, value: text(x.value) })).filter((x) => x.value.trim());
  const specifics = g.ebay.item_specifics.map((x) => (/^brand$/i.test(x.name.trim()) && bad(x.value) ? { ...x, value: "Unbranded" } : x));
  return {
    ...g,
    master: {
      ...g.master,
      brand: g.master.brand && bad(g.master.brand) ? null : g.master.brand,
      product_name: title(g.master.product_name),
      summary: text(g.master.summary),
      key_features: list(g.master.key_features),
      specifications: clean(g.master.specifications),
      package_contents: list(g.master.package_contents),
    },
    ebay: { ...g.ebay, title: title(g.ebay.title), item_specifics: clean(specifics), description_html: removeFromHtml(g.ebay.description_html, brands) },
    amazon: {
      ...g.amazon,
      title: title(g.amazon.title),
      bullet_points: list(g.amazon.bullet_points),
      description: text(g.amazon.description),
      search_terms: removeBrands(g.amazon.search_terms, brands, true).trim(),
      attributes: clean(g.amazon.attributes),
    },
    etsy: { ...g.etsy, title: title(g.etsy.title), tags: g.etsy.tags.map((x) => removeBrands(x, brands, true).trim()).filter(Boolean), materials: list(g.etsy.materials), description: text(g.etsy.description) },
    tiktok: { ...g.tiktok, title: title(g.tiktok.title), description: text(g.tiktok.description), attributes: clean(g.tiktok.attributes) },
    other: { ...g.other, title: title(g.other.title), bullet_points: list(g.other.bullet_points), description: text(g.other.description) },
    custom_channels: g.custom_channels.map((c) => ({ ...c, title: title(c.title), bullet_points: list(c.bullet_points), description: text(c.description), attributes: clean(c.attributes) })),
  };
}
