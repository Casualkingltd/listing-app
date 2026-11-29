import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { GenerationSchema, type Generation } from "./channels";
import { imageForAi } from "./images";

const MODEL = process.env.AI_MODEL || "claude-opus-5-5";
const MAX_IMAGES = 8;

const SYSTEM = `You write marketplace listings for a UK online seller.
From the photos, supplier page text and seller notes, build one accurate master product record, then a listing for each channel that follows that channel's rules.

Rules:
- UK English and UK sizes/units (also give metric). Prices in GBP.
- Only state facts supported by the photos, the page text or the seller's notes. Never invent a barcode, brand, certification, safety claim, size or compatibility. If something matters but is unknown, leave it out of the listing and add it to master.needs_checking.
- Do not copy the supplier's wording word for word; rewrite it.
- Do not mention the supplier, its website, prices from the page, or shipping times.
- If the page is a listing from a marketplace or a branded shop, do not copy brand names you are not sure the seller can use; add a needs_checking note instead.
- Respect every length limit given in the field descriptions. Count carefully.
- The seller's notes and instructions win over the page text when they conflict.`;

export type GenerateInput = {
  sku: string;
  images: string[]; // saved file names
  sourceText?: string | null;
  sourceUrl?: string | null;
  notes?: string | null;
  sellPrice?: number | null;
};

export async function generateListings(input: GenerateInput): Promise<Generation> {
  if (!process.env.ANTHROPIC_API_KEY) {
    throw new Error("The AI key is missing. Add ANTHROPIC_API_KEY in your hosting settings.");
  }
  const client = new Anthropic();

  const content: Anthropic.Beta.BetaContentBlockParam[] = [];
  for (const name of input.images.slice(0, MAX_IMAGES)) {
    content.push({
      type: "image",
      source: { type: "base64", media_type: "image/jpeg", data: await imageForAi(name) },
    });
  }
  const lines = [
    `SKU: ${input.sku}`,
    input.sellPrice ? `Seller's selling price: £${input.sellPrice}` : null,
    input.sourceUrl ? `Source link: ${input.sourceUrl}` : null,
    input.notes ? `SELLER NOTES AND INSTRUCTIONS:\n${input.notes}` : null,
    input.sourceText ? `SOURCE PAGE CONTENT:\n${input.sourceText}` : null,
    input.images.length ? `${Math.min(input.images.length, MAX_IMAGES)} product photo(s) attached above.` : "No photos attached.",
    "Write the master record and every channel listing.",
  ].filter(Boolean);
  content.push({ type: "text", text: lines.join("\n\n") });

  try {
    const response = await client.beta.messages.parse({
      model: MODEL,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: SYSTEM,
      output_config: { effort: "medium", format: betaZodOutputFormat(GenerationSchema) },
      messages: [{ role: "user", content }],
    });
    if (response.stop_reason === "refusal") {
      throw new Error("The AI declined this product. Check the notes and photos, then try again.");
    }
    if (response.stop_reason === "max_tokens") {
      throw new Error("The AI answer was cut off. Try again with shorter notes.");
    }
    if (!response.parsed_output) throw new Error("The AI answer could not be read. Please try again.");
    return response.parsed_output;
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) throw new Error("The AI key is wrong or has been revoked.");
    if (err instanceof Anthropic.RateLimitError) throw new Error("Too many AI requests at once. Wait a minute and try again.");
    if (err instanceof Anthropic.BadRequestError) throw new Error(`The AI request was rejected: ${err.message}`);
    if (err instanceof Anthropic.APIError) throw new Error(`AI service error (${err.status}). Try again shortly.`);
    throw err;
  }
}
