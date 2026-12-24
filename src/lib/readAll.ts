import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { aiKey } from "./aiKey";
import { SITE_TEXT_RULE } from "./siteText";
import { READ_BRAND_RULE, removeBrand, type OwnBrands } from "./supplierBrand";
import { RawSchema, tidy, readFormFromImages, type FormRead } from "./formReader";
import { SuggestSchema, suggestProduct, type Suggestion } from "./suggest";
import { VariationSchema, readVariations, type VariationRead } from "./variationReader";

// Add product → box 2's "Read everything with AI": ONE read of the product photos (box 1), the screenshots
// (supplier page, label, care label, size chart), anything pasted, the link and anything typed. It picks the seller's category
// and AI prompt, says who it is for, fills the form's boxes and reads the variations, all from the same look,
// so the answers agree with each other (a "Boys 5-13" label also decides the category and Department).

const MODEL = process.env.AI_MODEL || "claude-opus-5-5";

// Only what the form read does not already give (product name, who it is for and key features come from `form`).
const PickSchema = SuggestSchema.pick({ category_id: true, prompt_id: true, search_words: true, price_low: true, price_high: true, why: true });

const AllSchema = z.object({
  pick: PickSchema.describe("The seller's category and AI prompt, and the price search"),
  form: RawSchema.describe("Every Add product field that is shown or stated"),
  variations: VariationSchema.describe("The product's variations, from the screenshots and page. Empty options and variants if it has none"),
});

type Img = { data: string; type: string };

export type ReadAll = { s: Suggestion; form: FormRead; variations: VariationRead };

export async function readEverything(input: {
  photos: Img[];
  shots: Img[];
  pageText: string | null;
  url: string;
  typed: string;
  /** Text the seller pasted into the panel (a supplier's description, an email, a size chart...). */
  pasted?: string;
  categories: { id: number; path: string }[];
  prompts: { id: number; name: string }[];
  /** The seller's own brands. Any other brand shown is the supplier's and is kept out. */
  ownBrands: string[];
}): Promise<ReadAll> {
  // Screenshots first, then the product photos: image_index in colour_images counts in this order.
  const all = [...input.shots.map((i) => ({ ...i, kind: "screenshot" })), ...input.photos.map((i) => ({ ...i, kind: "product photo" }))];
  try {
    return await oneRead(input, all);
  } catch (e) {
    // The one big answer was refused (e.g. too large an answer format): read it in three parts instead.
    if (!(e instanceof Anthropic.BadRequestError)) throw e;
    console.error("One read refused, reading in parts:", e.message);
    return inParts(input, all);
  }
}

const ownOf = (input: { ownBrands: string[]; typed: string }): OwnBrands => ({ names: input.ownBrands, text: input.typed });
const noBrand = (text: string, f: FormRead) => (f.supplier_brand ? removeBrand(text, f.supplier_brand, true).trim() || text : text);

async function oneRead(input: Parameters<typeof readEverything>[0], all: (Img & { kind: string })[]): Promise<ReadAll> {
  const client = new Anthropic({ apiKey: aiKey() });
  const content: Anthropic.Beta.BetaContentBlockParam[] = [];
  all.forEach((i, k) => {
    content.push({ type: "text", text: `Image ${k} (${i.kind}):` });
    content.push({ type: "image", source: { type: "base64", media_type: i.type as "image/jpeg", data: i.data } });
  });
  content.push({
    type: "text",
    text: [
      `${all.length ? `Above are ${all.length} picture(s) of ONE product` : "This is ONE product"} a UK seller is about to list on eBay, Amazon and other marketplaces.${input.shots.length ? " Screenshots show the supplier's page, the label, the care label, a size chart or an invoice; product photos show the item itself." : ""}`,
      "Read everything once, carefully, like an experienced UK marketplace lister, and answer all three parts so they agree with each other.",
      "PICK: choose from the seller's own lists below by id. Getting who it is for right matters most: a men's product in a women's category is refused by eBay (its Department has no match). If the pictures and the text disagree, trust the text.",
      "FORM: fill every field you can SEE or that is stated. Copy numbers, materials and names exactly as printed. Never guess: a field that is not shown is an empty string (or an empty list) and goes in not_found. cost_gbp is what the seller pays the supplier (trade, wholesale or the supplier's own price); price_gbp is a retail/RRP price only if one is shown separately. Convert per-pack prices to per item only if the pack count is printed. target is who it is for, as in PICK. features is the final key-feature list for THIS product: merge what the seller typed with what you see, keep each fact once, and drop typed lines that clearly describe a different product.",
      "ONE FACT ONCE: the product photos, screenshots, pasted text and page often show the same detail. Use each fact once everywhere (features, notes, other_details); never repeat it in other words.",
      `${SITE_TEXT_RULE} The supplier's name, SKU and trade price still go in their own fields (supplier_name, supplier_sku, cost_gbp).`,
      READ_BRAND_RULE,
      "VARIATIONS: list every option (colour, size, pack size...) with all its values, and every combination with the supplier's own SKU for it if shown, and its price if shown. For every colour, say which image shows that colour's product photo or swatch and where it is in that image, so it can be cut out as the colour's picture. SKU rule: take supplier_sku ONLY from text labelled with the word SKU, copied exactly as printed, character for character. Never build one from the colour or size, never reuse one variation's SKU for another, and never use barcodes, EANs, item numbers or style codes. If one SKU is labelled for the whole product, put it in product_sku. A product with no options has empty options and variants.",
      `THE SELLER'S CATEGORIES (id: path):\n${input.categories.map((c) => `${c.id}: ${c.path}`).join("\n") || "(none)"}`,
      `THE SELLER'S AI PROMPTS (id: name):\n${input.prompts.map((p) => `${p.id}: ${p.name}`).join("\n") || "(none)"}`,
      input.typed ? `WHAT THE SELLER TYPED:\n${input.typed.slice(0, 4000)}` : null,
      input.pasted ? `TEXT THE SELLER PASTED (about this product, e.g. the supplier's description or a size chart; read it like the supplier page):\n${input.pasted.slice(0, 20000)}` : null,
      input.url ? `Page link: ${input.url}` : null,
      input.pageText ? `TEXT OF THE SUPPLIER PAGE:\n${input.pageText.slice(0, 50000)}` : null,
    ].filter(Boolean).join("\n\n"),
  });
  const r = await client.beta.messages.parse({
    model: MODEL,
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "low", format: betaZodOutputFormat(AllSchema) },
    messages: [{ role: "user", content }],
  });
  if (!r.parsed_output) throw new Error("The AI answer could not be read. Try again.");
  const { pick, form, variations } = r.parsed_output;
  const f = tidy(form, ownOf(input));
  return {
    s: {
      ...pick,
      search_words: noBrand(pick.search_words, f),
      product_name: f.product_name ?? "",
      target: f.target ?? "",
      features: f.features,
      category_id: input.categories.some((c) => c.id === pick.category_id) ? pick.category_id : 0,
      prompt_id: input.prompts.some((p) => p.id === pick.prompt_id) ? pick.prompt_id : 0,
    },
    form: f,
    variations,
  };
}

/** The old way, three reads side by side, used only if the one read is refused. */
async function inParts(input: Parameters<typeof readEverything>[0], all: Img[]): Promise<ReadAll> {
  // Pasted text is read along with the page text.
  const pageText = [input.pageText, input.pasted ? `TEXT THE SELLER PASTED:\n${input.pasted.slice(0, 20000)}` : null].filter(Boolean).join("\n\n") || null;
  input = { ...input, pageText };
  const [s, form, variations] = await Promise.all([
    suggestProduct({ images: [...input.photos, ...input.shots].slice(0, 6), pageText: input.pageText, typed: input.typed, categories: input.categories, prompts: input.prompts }),
    readFormFromImages(all.slice(0, 10), input.pageText, ownOf(input)),
    // Colour pictures count from the first image, so only the first 8 are sent.
    readVariations({ images: all.slice(0, 8), pageText: input.pageText, url: input.url }),
  ]);
  return { s: { ...s, product_name: noBrand(s.product_name, form), search_words: noBrand(s.search_words, form), target: s.target || form.target || "" }, form, variations };
}
