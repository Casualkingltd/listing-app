import Anthropic from "@anthropic-ai/sdk";
import { aiKey } from "./aiKey";
import { z } from "zod";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";

// Reads a product's variations (options, the supplier's SKU for each, price) from the
// supplier's page and/or a screenshot, so the seller can check them before listing.

const MODEL = process.env.AI_MODEL || "claude-opus-5-5";

export const VariationSchema = z.object({
  product_words: z.string().describe("Short SKU body for the product in Title case with hyphens, e.g. 'Spy-Ninja-Hoodie' or the supplier's style code like 'CK25'. No colour, no size, max 24 characters"),
  options: z.array(z.object({ name: z.string().describe("e.g. Colour, Size, Pack size"), values: z.array(z.string()) })).describe("Each option and every value offered, in the page's order. Empty if the product has no variations"),
  variants: z
    .array(
      z.object({
        values: z.array(z.object({ name: z.string(), value: z.string() })).describe("One entry per option, e.g. Colour: Black, Size: 5-6 Years"),
        supplier_sku: z.string().nullable().describe("The value shown next to the word 'SKU' (or 'SKU:', 'Sku', 'SKU code') for exactly this variation, copied character for character: same letters, digits, dashes, spaces and case. Never build, guess or tidy it, and never use a barcode, EAN, model or style number instead. Null if no SKU label is shown for it"),
        price_gbp: z.number().nullable().describe("Price for this variation if shown, in GBP"),
        in_stock: z.boolean().nullable(),
      }),
    )
    .describe("Every combination that exists on the page"),
  product_sku: z.string().nullable().describe("If the page/screenshot shows ONE value labelled SKU for the whole product (not per variation), that value copied exactly. Null otherwise"),
  colour_images: z
    .array(
      z.object({
        colour: z.string().describe("The colour value exactly as in options"),
        image_index: z.number().int().describe("Which of the images above (0 = first) shows this colour best"),
        box: z
          .object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() })
          .nullable()
          .describe("Where the product photo or swatch for this colour sits in that image, as fractions 0-1 of its width/height (x,y = top-left). Null if the whole image is this colour"),
      }),
    )
    .describe("One entry per colour that has a photo or swatch in the images. Empty if there are no colours or no images"),
  notes: z.string().describe("Anything unclear, in one short sentence, or empty"),
});
export type VariationRead = z.infer<typeof VariationSchema>;

export async function readVariations(input: { images: { data: string; type: string }[]; pageText?: string | null; url?: string | null }): Promise<VariationRead> {
  const client = new Anthropic({ apiKey: aiKey() });
  const content: Anthropic.Beta.BetaContentBlockParam[] = input.images.slice(0, 8).map((i) => ({
    type: "image" as const,
    source: { type: "base64" as const, media_type: i.type as "image/jpeg", data: i.data },
  }));
  content.push({
    type: "text",
    text: [
      "Read the product variations from the supplier's page and/or the screenshots above.",
      "List every option (colour, size, pack size...) with all its values, and every combination with the supplier's own SKU/code for it if shown. Copy SKUs exactly as written; never invent one.",
      "Screenshots often show colour swatches or names, a size list or size chart, and a SKU per item: read the colour names, every size and each SKU from them, and the price for each if shown.",
      "Colour pictures: for every colour, say which image shows that colour's product photo (or swatch) and where it is in that image, so it can be cut out as the colour's picture.",
      "SKU rule: take supplier_sku ONLY from text labelled with the word SKU, copied exactly as printed, character for character. Do not make one up from the colour/size, do not reuse one variation's SKU for another, and do not use barcodes, EANs, item numbers or style codes. If a variation has no SKU label, leave it null and say so in notes. If one SKU is labelled for the whole product, put it in product_sku (exactly as printed) rather than inventing per-variation SKUs.",
      input.url ? `Page link: ${input.url}` : null,
      input.pageText ? `PAGE TEXT:\n${input.pageText.slice(0, 60000)}` : null,
    ]
      .filter(Boolean)
      .join("\n\n"),
  });
  const r = await client.beta.messages.parse({
    model: MODEL,
    max_tokens: 8000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "low", format: betaZodOutputFormat(VariationSchema) },
    messages: [{ role: "user", content }],
  });
  if (!r.parsed_output) throw new Error("The AI answer could not be read. Try again or type the variations.");
  return r.parsed_output;
}
