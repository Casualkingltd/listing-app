// Pure helpers (no database) so the product page table and the server build SKUs the same way.

const COLOURS: Record<string, string> = {
  black: "BLK", grey: "GRY", gray: "GRY", white: "WHT", navy: "NVY", blue: "BLU", red: "RED", green: "GRN", pink: "PNK",
  purple: "PUR", yellow: "YEL", orange: "ORG", brown: "BRN", beige: "BGE", cream: "CRM", khaki: "KHK", charcoal: "CHR",
  burgundy: "BRG", maroon: "MRN", "light grey": "LGRY", "dark grey": "DGRY", "light blue": "LBLU", "sky blue": "SBLU", multi: "MIX", multicolour: "MIX",
};
const CODES = new Set(Object.values(COLOURS));

/** One option value as it appears in a SKU: Black → BLK, "5-6 Years" → 5-6, "Small" → Small. */
export function skuPart(value: string, optionName = ""): string {
  const v = value.trim();
  if (/colou?r/i.test(optionName) || COLOURS[v.toLowerCase()]) {
    const c = COLOURS[v.toLowerCase()];
    if (c) return c;
  }
  return v.replace(/\s*(years?|yrs?|months?|mths?)\b\s*/gi, "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

/** Base SKU + each option: SW-Hoodie + {Colour: Black, Size: 5-6 Years} → SW-Hoodie-BLK-5-6. */
export function variantSku(base: string, options: Record<string, string>, names = Object.keys(options)): string {
  // If the colour varies, a colour code at the end of the base (from the AI) is dropped: SW-Hoodie-BLK → SW-Hoodie.
  const hasColour = names.some((n) => /colou?r/i.test(n));
  const m = base.match(/^(.*)-([A-Z]{3,4})$/);
  const b = hasColour && m && CODES.has(m[2]) ? m[1] : base;
  return [b, ...names.map((n) => skuPart(options[n] ?? "", n)).filter(Boolean)].join("-");
}
