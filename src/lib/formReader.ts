import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { aiKey } from "./aiKey";
import { SITE_TEXT_RULE, cleanSiteList, cleanSiteText, cleanSiteTitle } from "./siteText";
import { READ_BRAND_RULE, isSupplierBrand, removeBrand, type OwnBrands } from "./supplierBrand";
import { CONDITIONS } from "./basics";

// Add product → step 1: reads the product photos and the screenshots of the supplier's page,
// label, size chart or listing once, and gives back every Add product field it can see, so the
// seller only checks and edits. Anything not shown is left null (never guessed).

const MODEL = process.env.AI_MODEL || "claude-opus-5-5";

// No nullable fields: the API allows only a few union-typed (nullable) fields in one schema, so
// "not shown" is an empty string here and is turned into null below.
const t = (d: string) => z.string().describe(`${d}. Empty string if not shown.`);

export const RawSchema = z.object({
  product_name: t("What the product is, in plain words, e.g. 'Kids zip hoodie with brushed fleece lining'"),
  brand: t("Brand printed on the product, label or page"),
  supplier_name: t("The seller/shop/wholesaler whose page or invoice this is"),
  supplier_sku: t("The supplier's own code for this product (SKU, item code, style or product number) as printed on their page, label or invoice, for the whole product rather than one colour or size"),
  cost_gbp: t("Wholesale/trade/buy price per item in GBP as a plain number like 6.50, as shown on a supplier page or invoice (per item, not per pack)"),
  price_gbp: t("Retail/RRP/selling price per item in GBP as a plain number like 14.99, only if shown separately"),
  quantity: t("Stock quantity available as a whole number, if shown"),
  condition: t(`Only if it is clear (e.g. a 'new with tags' photo or the page says so), one of: ${CONDITIONS.join(" | ")}`),
  material: t("Material composition exactly as on the label or page, e.g. '80% cotton, 20% polyester'"),
  size_l: t("Item (or package) length as a number, if printed"),
  size_w: t("Width as a number, if printed"),
  size_h: t("Height as a number, if printed"),
  size_unit: t("Unit of the size: cm, mm or in"),
  weight: t("Item weight as a number, if printed"),
  weight_unit: t("Unit of the weight: g, kg, oz or lb"),
  target: t("Who it is for, e.g. 'Boys', 'Girls', 'Unisex Kids', 'Men', 'Women', 'Unisex Adults', 'Baby', with the age range if shown, e.g. 'Boys aged 5 to 13'"),
  origin: t("Country of origin, e.g. from 'Made in Turkey' on the label"),
  features: z.array(z.string()).describe("Up to 8 key features clearly visible or stated (fabric, fit, pockets, closure, lining...), each 2 to 8 words. Only what is shown. Each fact once: the same detail often shows in several pictures and the text, so never list two features that say the same thing"),
  care: t("Washing and care instructions from the care label or page, as one or two sentences"),
  pack_contents: t("What is in the pack and how many, e.g. 'Pack of 3 pairs'"),
  colours: z.array(z.string()).describe("Every colour offered, as named on the page or label. Empty if not shown"),
  sizes: z.array(z.string()).describe("Every size offered, in order, e.g. '3-4 Years'. Empty if not shown"),
  size_chart: t("The size chart as plain text, one size per line with its measurements and units, if a size chart is shown"),
  source_url: t("A product page web address visible in a screenshot (the browser's address bar)"),
  other_details: t("Anything else about the product itself a listing should say that is shown (model numbers, certifications printed on the label, style names). Short"),
  not_found: z.array(z.string()).describe("Field names you looked for but could not see, from: price, cost, material, size, weight, origin, care, target, brand, colours, sizes"),
  notes: z.string().describe("Anything unclear, one short sentence, or empty"),
});
type Raw = z.infer<typeof RawSchema>;

const blank = (v: string) => (v.trim() ? v.trim() : null);
const num = (v: string) => {
  const x = Number(v.replace(/[£,\s]/g, ""));
  return v.trim() && Number.isFinite(x) && x >= 0 ? x : null;
};
export function tidy(r: Raw, own: OwnBrands) {
  // A brand that is not the seller's own is the supplier's: shown to the seller, kept out of everything else.
  const supplierBrand = isSupplierBrand(r.brand, own) ? r.brand.trim() : null;
  const text = (v: string) => blank(cleanSiteText(supplierBrand ? removeBrand(v, supplierBrand) : v));
  const unit = (["cm", "mm", "in"] as const).find((u) => u === r.size_unit.trim().toLowerCase()) ?? "cm";
  const wUnit = (["g", "kg", "oz", "lb"] as const).find((u) => u === r.weight_unit.trim().toLowerCase()) ?? "g";
  const sized = [r.size_l, r.size_w, r.size_h].some((x) => num(x) != null);
  const q = num(r.quantity);
  return {
    product_name: blank(cleanSiteTitle(supplierBrand ? removeBrand(r.product_name, supplierBrand) : r.product_name)),
    brand: supplierBrand ? null : blank(r.brand),
    supplier_brand: supplierBrand,
    supplier_name: blank(r.supplier_name),
    supplier_sku: blank(r.supplier_sku),
    cost_gbp: num(r.cost_gbp),
    price_gbp: num(r.price_gbp),
    quantity: q != null ? Math.round(q) : null,
    condition: CONDITIONS.find((c) => c.toLowerCase() === r.condition.trim().toLowerCase()) ?? null,
    material: blank(r.material),
    size: sized ? { l: num(r.size_l) != null ? String(num(r.size_l)) : "", w: num(r.size_w) != null ? String(num(r.size_w)) : "", h: num(r.size_h) != null ? String(num(r.size_h)) : "", unit } : null,
    weight: num(r.weight) != null ? { value: String(num(r.weight)), unit: wUnit } : null,
    target: blank(r.target),
    origin: blank(r.origin),
    features: cleanSiteList(r.features).map((x) => text(x) ?? "").filter(Boolean).slice(0, 8),
    care: text(r.care),
    pack_contents: text(r.pack_contents),
    colours: r.colours.map((x) => x.trim()).filter(Boolean),
    sizes: r.sizes.map((x) => x.trim()).filter(Boolean),
    size_chart: blank(r.size_chart),
    source_url: /^https?:\/\//.test(r.source_url.trim()) ? r.source_url.trim() : null,
    other_details: text(r.other_details),
    not_found: r.not_found,
    notes: r.notes,
  };
}

export type FormRead = ReturnType<typeof tidy>;

export async function readFormFromImages(images: { data: string; type: string }[], pageText: string | null, own: OwnBrands): Promise<FormRead> {
  const client = new Anthropic({ apiKey: aiKey() });
  const content: Anthropic.Beta.BetaContentBlockParam[] = images.slice(0, 10).map((i) => ({ type: "image" as const, source: { type: "base64" as const, media_type: i.type as "image/jpeg", data: i.data } }));
  content.push({
    type: "text",
    text: [
      `Above are ${images.length} picture(s) for ONE product a UK seller is about to list: product photos, and often screenshots of the supplier's page, the label, the care label, a size chart or an invoice.`,
      "Read them carefully, like an experienced UK marketplace lister, and fill every field you can SEE. Copy numbers, materials and names exactly as printed. Never guess: a field that is not shown is null (or an empty list) and goes in not_found.",
      "Prices: cost_gbp is what the seller pays the supplier (trade, wholesale or the supplier's own price); price_gbp is a retail/RRP price only if one is shown separately. Convert per-pack prices to per item only if the pack count is printed.",
      `${SITE_TEXT_RULE} The supplier's name, SKU and trade price still go in their own fields (supplier_name, supplier_sku, cost_gbp).`,
      READ_BRAND_RULE,
      pageText ? `TEXT OF THE SUPPLIER PAGE:\n${pageText.slice(0, 40000)}` : null,
    ].filter(Boolean).join("\n\n"),
  });
  const r = await client.beta.messages.parse({
    model: MODEL,
    max_tokens: 6000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "low", format: betaZodOutputFormat(RawSchema) },
    messages: [{ role: "user", content }],
  });
  if (!r.parsed_output) throw new Error("The AI answer could not be read. Try again.");
  return tidy(r.parsed_output, own);
}
