import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { aiKey } from "./aiKey";
import { SITE_TEXT_RULE, cleanSiteList } from "./siteText";

// Add product → the price research (and the fallback of "Read everything with AI"): looks at the product photos, the link and anything typed, and picks
// the seller's own category and AI prompt from their lists, says who the product is for, collects key
// features, and writes the search words used to find what similar items sell for.

const MODEL = process.env.AI_MODEL || "claude-opus-5-5";

export const SuggestSchema = z.object({
  product_name: z.string().describe("What the product is in plain words, e.g. 'Men's cargo trousers with elasticated waist'"),
  category_id: z.number().describe("The id of the ONE category from the seller's list that fits best (the most specific one), or 0 if none fits"),
  prompt_id: z.number().describe("The id of the AI prompt from the seller's list that fits this kind of product best, or 0 if none fits"),
  target: z.string().describe("Who it is for, one of: Men, Women, Boys, Girls, Unisex Kids, Baby, Unisex Adults, Teens; with the age range if shown, e.g. 'Boys aged 5 to 13'. Empty if not clear"),
  features: z.array(z.string()).describe("Up to 8 key features a buyer cares about that are shown or stated (fabric, fit, pockets, closure, lining, pack size...), each 2 to 8 words. Only what is shown or stated"),
  search_words: z.string().describe("4 to 7 words a UK shopper would type on eBay to find this exact kind of product, no brand unless it is a known brand, e.g. 'mens cargo trousers elasticated waist'"),
  price_low: z.number().describe("Your estimate in GBP of a low but normal UK online selling price for one, or 0 if you cannot tell"),
  price_high: z.number().describe("Your estimate in GBP of a high but normal UK online selling price for one, or 0 if you cannot tell"),
  why: z.string().describe("One short sentence on why this category, e.g. 'Men's trousers with cargo pockets'"),
});
export type Suggestion = z.infer<typeof SuggestSchema>;

export async function suggestProduct(input: {
  images: { data: string; type: string }[];
  pageText: string | null;
  typed: string;
  categories: { id: number; path: string }[];
  prompts: { id: number; name: string }[];
}): Promise<Suggestion> {
  const client = new Anthropic({ apiKey: aiKey() });
  const content: Anthropic.Beta.BetaContentBlockParam[] = input.images.slice(0, 6).map((i) => ({ type: "image" as const, source: { type: "base64" as const, media_type: i.type as "image/jpeg", data: i.data } }));
  content.push({
    type: "text",
    text: [
      `${input.images.length ? `Above are ${input.images.length} photo(s) of ONE product` : "This is ONE product"} a UK seller is about to list on eBay, Amazon and other marketplaces.`,
      "Pick from the seller's own lists below by id. Getting who it is for right matters most: a men's product in a women's category is refused by eBay (its Department has no match). If the photos and text disagree, trust the text.",
      SITE_TEXT_RULE,
      "Never write the supplier's or maker's brand in the product name or features.",
      `THE SELLER'S CATEGORIES (id: path):\n${input.categories.map((c) => `${c.id}: ${c.path}`).join("\n") || "(none)"}`,
      `THE SELLER'S AI PROMPTS (id: name):\n${input.prompts.map((p) => `${p.id}: ${p.name}`).join("\n") || "(none)"}`,
      input.typed ? `WHAT THE SELLER TYPED:\n${input.typed.slice(0, 4000)}` : null,
      input.pageText ? `TEXT OF THE SUPPLIER PAGE:\n${input.pageText.slice(0, 30000)}` : null,
    ].filter(Boolean).join("\n\n"),
  });
  const r = await client.beta.messages.parse({
    model: MODEL,
    max_tokens: 3000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "low", format: betaZodOutputFormat(SuggestSchema) },
    messages: [{ role: "user", content }],
  });
  if (!r.parsed_output) throw new Error("The AI answer could not be read. Try again.");
  const s = r.parsed_output;
  return {
    ...s,
    category_id: input.categories.some((c) => c.id === s.category_id) ? s.category_id : 0,
    prompt_id: input.prompts.some((p) => p.id === s.prompt_id) ? s.prompt_id : 0,
    features: cleanSiteList(s.features).map((x) => x.trim()).slice(0, 8),
  };
}
