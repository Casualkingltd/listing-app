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
export type Package = { l: string; w: string; h: string; unit: string; weight: string; weight_unit: string };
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
  if (l || w || h) b.size = { l, w, h, unit: str(f, "b_size_unit") || "cm" };
  const iw = str(f, "b_weight");
  if (iw) b.item_weight = { value: iw, unit: str(f, "b_weight_unit") || "g" };
  return b;
}

export function readPackage(f: FormData): Package | null {
  const p = { l: str(f, "pkg_l"), w: str(f, "pkg_w"), h: str(f, "pkg_h"), unit: str(f, "pkg_unit") || "cm", weight: str(f, "pkg_weight"), weight_unit: str(f, "pkg_weight_unit") || "g" };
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
  if (b?.item_weight) lines.push(`Item weight: ${b.item_weight.value} ${b.item_weight.unit}`);
  if (b?.target) lines.push(`Target customer: ${b.target}`);
  if (b?.features) lines.push(`Key features:\n${b.features}`);
  if (b?.care) lines.push(`Care: ${b.care}`);
  if (b?.origin) lines.push(`Country of origin: ${b.origin}`);
  if (pkg && (pkg.l || pkg.weight)) lines.push(`Package (for postage, not the product): ${[pkg.l, pkg.w, pkg.h].filter(Boolean).join(" × ")} ${pkg.l ? pkg.unit : ""}${pkg.weight ? `, ${pkg.weight} ${pkg.weight_unit}` : ""}`.trim());
  return lines.length ? `PRODUCT BASICS FROM THE SELLER (facts: use them, and put condition, material, size, weight, care and country of origin into item specifics and attributes where the channel has them):\n${lines.join("\n")}` : "";
}

export const parseJson = <T,>(s: string | null | undefined): T | null => {
  if (!s) return null;
  try {
    return JSON.parse(s) as T;
  } catch {
    return null;
  }
};
