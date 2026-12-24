// Product basics: facts common to every channel, typed once on Add product.

export const CONDITIONS = ["New", "New with tags", "New without tags", "New other (see details)", "Used – like new", "Used – good", "Refurbished"];
export const HANDLING_DAYS = ["0", "1", "2", "3", "5", "10"].map((d) => [d, d === "0" ? "Same day" : `${d} working day${d === "1" ? "" : "s"}`] as const);
export const VARIATION_TYPES = [
  ["", "No – single product"],
  ["size", "Size"],
  ["colour", "Colour"],
  ["size_colour", "Size + Colour"],
  ["pack", "Pack size (e.g. 1, 2, 3 pack)"],
  ["style", "Style / pattern"],
  ["material", "Material"],
  ["other", "Something else"],
] as const;
export const PHOTO_DRAFT_KINDS = [
  ["lifestyle", "Lifestyle scene"],
  ["infographic", "Infographic"],
  ["features", "Features callouts"],
  ["inbox", "What's in the box"],
  ["dimensions", "Dimensions"],
  ["closeup", "Close-up"],
  ["care", "Care"],
  ["variants", "All variants"],
] as const;
export type DraftKind = (typeof PHOTO_DRAFT_KINDS)[number][0];

/** Royal Mail's parcel types: the largest size (cm, L × W × H) and weight (g) each one takes. */
export const PARCEL_TYPES = [
  { key: "letter", label: "Letter", cm: [24, 16.5, 0.5], maxG: 100 },
  { key: "large_letter", label: "Large Letter", cm: [35.3, 25, 2.5], maxG: 750 },
  { key: "small_parcel", label: "Small Parcel", cm: [45, 35, 16], maxG: 2000 },
  { key: "medium_parcel", label: "Medium Parcel", cm: [61, 46, 46], maxG: 20000 },
] as const;
export type ParcelType = (typeof PARCEL_TYPES)[number];
export type ParcelTypeKey = ParcelType["key"];
export const parcelType = (key: string | null | undefined): ParcelType | null => PARCEL_TYPES.find((t) => t.key === key) ?? null;
/** Whether a parcel (cm, any order) is within a type's largest size. */
export const fitsParcelType = (t: ParcelType, cm: number[]) => [...cm].sort((a, b) => b - a).every((x, i) => x <= t.cm[i] + 1e-9);

/** The parcel type whose size is exactly this one, or null for any other size. */
export function parcelTypeOf(size: { l: string; w: string; h: string; unit: string }) {
  if (size.unit !== "cm") return null;
  const d = [size.l, size.w, size.h].map(Number);
  return PARCEL_TYPES.find((t) => t.cm.every((x, i) => x === d[i])) ?? null;
}

export type Basics = {
  condition?: string;
  material?: string;
  size?: { l: string; w: string; h: string; unit: string };
  item_weight?: { value: string; unit: string };
  target?: string;
  features?: string;
  care?: string;
  origin?: string;
  handling_days?: string;
};
export type Package = { l: string; w: string; h: string; unit: string; weight: string; weight_unit: string; /** Royal Mail parcel type picked: its postage is Royal Mail's, not Evri's. */ type?: ParcelTypeKey };
export type PhotoDrafts = { count: number; include: DraftKind[] };

const str = (f: FormData, k: string) => {
  const v = f.get(k);
  return typeof v === "string" ? v.trim() : "";
};

export function readBasics(f: FormData): Basics {
  const b: Basics = {};
  for (const k of ["condition", "material", "target", "features", "care", "origin", "handling_days"] as const) {
    const v = str(f, `b_${k}`);
    if (v) b[k] = v;
  }
  const [l, w, h] = ["l", "w", "h"].map((x) => str(f, `b_size_${x}`));
  const size = { l, w, h, unit: str(f, "b_size_unit") || "cm" };
  // With a parcel type picked the size is the packet's, not the product's: it is kept for shipping (readPackage) only,
  // so listings and pictures never give it as the product's measurements.
  if ((l || w || h) && !parcelType(str(f, "pkg_type")) && !parcelTypeOf(size)) b.size = size;
  const iw = str(f, "b_weight");
  if (iw) b.item_weight = { value: iw, unit: str(f, "b_weight_unit") || "g" };
  return b;
}

export function readPackage(f: FormData): Package | null {
  const type = parcelType(str(f, "pkg_type"))?.key;
  const p = { l: str(f, "pkg_l"), w: str(f, "pkg_w"), h: str(f, "pkg_h"), unit: str(f, "pkg_unit") || "cm", weight: str(f, "pkg_weight"), weight_unit: str(f, "pkg_weight_unit") || "g", ...(type ? { type } : {}) };
  return p.l || p.w || p.h || p.weight ? p : null;
}

export function readPhotoDrafts(f: FormData): PhotoDrafts | null {
  const count = Math.max(0, Math.min(9, Number(str(f, "drafts_count")) || 0));
  const include = f.getAll("drafts_include").map(String).filter((k) => PHOTO_DRAFT_KINDS.some(([x]) => x === k)) as DraftKind[];
  return count > 0 && include.length ? { count, include } : null;
}

/** Grams from a weight in g, kg, oz or lb. */
export function toGrams(value: string, unit: string): number | null {
  const n = Number(value.replace(",", "."));
  if (!Number.isFinite(n) || n <= 0) return null;
  const f = unit === "kg" ? 1000 : unit === "lb" ? 453.592 : unit === "oz" ? 28.3495 : 1;
  return Math.round(n * f);
}

/** The variation options from the dropdown and its value boxes, ready for createVariants. */
export function readVariation(f: FormData): { name: string; values: string[] }[] {
  const type = str(f, "var_type");
  const list = (k: string) => str(f, k).split(/[,\n]/).map((x) => x.trim()).filter(Boolean);
  const out: { name: string; values: string[] }[] = [];
  if (type === "size" || type === "size_colour") out.push({ name: "Size", values: list("var_sizes") });
  if (type === "colour" || type === "size_colour") out.unshift({ name: "Colour", values: list("var_colours") });
  if (type === "pack") out.push({ name: "Pack size", values: list("var_values") });
  if (type === "style") out.push({ name: "Style", values: list("var_values") });
  if (type === "material") out.push({ name: "Material", values: list("var_values") });
  if (type === "other") out.push({ name: str(f, "var_name") || "Option", values: list("var_values") });
  return out.filter((o) => o.values.length);
}

/** The basics as plain lines for the AI, which treats them as facts. */
export function basicsForAi(b: Basics | null, pkg: Package | null): string {
  if (!b && !pkg) return "";
  const lines: string[] = [];
  if (b?.condition) lines.push(`Condition: ${b.condition}`);
  if (b?.material) lines.push(`Material: ${b.material}`);
  if (b?.size && (b.size.l || b.size.w || b.size.h)) lines.push(`Product size (L × W × H): ${[b.size.l, b.size.w, b.size.h].map((x) => x || "?").join(" × ")} ${b.size.unit}`);
  // Weight is for postage and shipping compliance only: it is never given to the AI, so it never appears in a listing.
  if (b?.target) {
    lines.push(`Target customer: ${b.target}`);
    // Unisex has its own Department on each channel; say which, so the AI never picks Men or Women for it.
    if (/unisex/i.test(b.target)) {
      const kids = /kid|child|boy|girl|baby|junior|year/i.test(b.target);
      lines.push(`Department / gender on every channel: Unisex (eBay Department "${kids ? "Unisex Kids" : "Unisex Adults"}", Amazon department "${kids ? "Unisex Kids" : "Unisex Adults"}", target gender Unisex). Never Men or Women.`);
    }
  }
  if (b?.features) lines.push(`Key features:\n${b.features}`);
  if (b?.care) lines.push(`Care: ${b.care}`);
  if (b?.origin) lines.push(`Country of origin: ${b.origin}`);
  return lines.length ? `PRODUCT BASICS FROM THE SELLER (facts: use them, and put condition, material, size, care and country of origin into item specifics and attributes where the channel has them):\n${lines.join("\n")}` : "";
}

export const parseJson = <T,>(s: string | null | undefined): T | null => {
  if (!s) return null;
  try {
    return JSON.parse(s) as T;
  } catch {
    return null;
  }
};
