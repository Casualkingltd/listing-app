import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { aiKey } from "./aiKey";
import { CONDITIONS } from "./basics";

// Add product → step 1: reads the product photos and the screenshots of the supplier's page,
// label, size chart or listing once, and gives back every Add product field it can see, so the
// seller only checks and edits. Anything not shown is left null (never guessed).

const MODEL = process.env.AI_MODEL || "claude-opus-5-5";

const n = (d: string) => z.string().nullable().describe(`${d}. Null if not shown.`);

export const FormReadSchema = z.object({
  product_name: n("What the product is, in plain words, e.g. 'Kids zip hoodie with brushed fleece lining'"),
  brand: n("Brand printed on the product, label or page"),
  supplier_name: n("The seller/shop/wholesaler whose page or invoice this is"),
  cost_gbp: z.number().nullable().describe("Wholesale/trade/buy price per item in GBP, as shown on a supplier page or invoice (per item, not per pack). Null if not shown"),
  price_gbp: z.number().nullable().describe("Retail/RRP/selling price per item in GBP if shown. Null if not shown"),
  quantity: z.number().int().nullable().describe("Stock quantity available if shown. Null if not shown"),
  condition: z.enum(CONDITIONS as [string, ...string[]]).nullable().describe("Only if it is clear (e.g. a 'new with tags' photo or the page says so). Null otherwise"),
  material: n("Material composition exactly as on the label or page, e.g. '80% cotton, 20% polyester'"),
  size: z.object({ l: z.string(), w: z.string(), h: z.string(), unit: z.enum(["cm", "mm", "in"]) }).nullable().describe("The item's (or its package's) length, width and height if printed. Empty string for a dimension not shown. Null if none"),
  weight: z.object({ value: z.string(), unit: z.enum(["g", "kg", "oz", "lb"]) }).nullable().describe("Item weight if printed. Null if not shown"),
  target: n("Who it is for, e.g. 'Boys', 'Girls', 'Kids (unisex)', 'Men', 'Women', 'Baby', with the age range if shown, e.g. 'Boys aged 5 to 13'"),
  origin: n("Country of origin, e.g. from 'Made in Turkey' on the label"),
  features: z.array(z.string()).describe("Up to 8 key features clearly visible or stated (fabric, fit, pockets, closure, lining...), each 2 to 8 words. Only what is shown"),
  care: n("Washing and care instructions from the care label or page, as one or two sentences"),
  pack_contents: n("What is in the pack and how many, e.g. 'Pack of 3 pairs'"),
  colours: z.array(z.string()).describe("Every colour offered, as named on the page or label. Empty if not shown"),
  sizes: z.array(z.string()).describe("Every size offered, in order, e.g. '3-4 Years'. Empty if not shown"),
  size_chart: n("The size chart as plain text, one size per line with its measurements and units, if a size chart is shown"),
  source_url: n("A product page web address visible in a screenshot (the browser's address bar)"),
  other_details: n("Anything else a listing should say that is shown (model numbers, certifications printed on the label, style names). Short"),
  not_found: z.array(z.string()).describe("Field names you looked for but could not see, from: price, cost, material, size, weight, origin, care, target, brand, colours, sizes"),
  notes: z.string().describe("Anything unclear, one short sentence, or empty"),
});
export type FormRead = z.infer<typeof FormReadSchema>;

export async function readFormFromImages(images: { data: string; type: string }[], pageText?: string | null): Promise<FormRead> {
  const client = new Anthropic({ apiKey: aiKey() });
  const content: Anthropic.Beta.BetaContentBlockParam[] = images.slice(0, 10).map((i) => ({ type: "image" as const, source: { type: "base64" as const, media_type: i.type as "image/jpeg", data: i.data } }));
  content.push({
    type: "text",
    text: [
      `Above are ${images.length} picture(s) for ONE product a UK seller is about to list: product photos, and often screenshots of the supplier's page, the label, the care label, a size chart or an invoice.`,
      "Read them carefully, like an experienced UK marketplace lister, and fill every field you can SEE. Copy numbers, materials and names exactly as printed. Never guess: a field that is not shown is null (or an empty list) and goes in not_found.",
      "Prices: cost_gbp is what the seller pays the supplier (trade, wholesale or the supplier's own price); price_gbp is a retail/RRP price only if one is shown separately. Convert per-pack prices to per item only if the pack count is printed.",
      pageText ? `TEXT OF THE SUPPLIER PAGE:\n${pageText.slice(0, 40000)}` : null,
    ].filter(Boolean).join("\n\n"),
  });
  const r = await client.beta.messages.parse({
    model: MODEL,
    max_tokens: 6000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "low", format: betaZodOutputFormat(FormReadSchema) },
    messages: [{ role: "user", content }],
  });
  if (!r.parsed_output) throw new Error("The AI answer could not be read. Try again.");
  return r.parsed_output;
}
