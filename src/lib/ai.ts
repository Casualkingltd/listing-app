import Anthropic from "@anthropic-ai/sdk";
import { aiKey } from "./aiKey";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { GenerationSchema, stripWeight, type Generation } from "./channels";
import { imageForAi } from "./images";
import { SITE_TEXT_RULE, stripSiteText } from "./siteText";
import { WRITE_BRAND_RULE, stripSupplierBrand, supplierBrandsIn } from "./supplierBrand";

const MODEL = process.env.AI_MODEL || "claude-opus-5-5";
const MAX_IMAGES = 8;

const SYSTEM = `You write marketplace listings for a UK online seller.
From the photos, supplier page text and seller notes, build one accurate master product record, then a listing for each channel that follows that channel's rules.

Rules:
- UK English and UK sizes/units (also give metric). Prices in GBP.
- Only state facts supported by the photos, the page text or the seller's notes. Never invent a barcode, brand, certification, safety claim, size or compatibility. If something matters but is unknown, leave it out of the listing and add it to master.needs_checking.
- Do not copy the supplier's wording word for word; rewrite it.
- Do not mention the supplier, its website, prices from the page, or shipping times.
- ${WRITE_BRAND_RULE}
- Respect every length limit given in the field descriptions. Count carefully.
- The seller's notes and instructions win over the page text when they conflict.
- Channel instructions apply only to that channel's listing. Category instructions apply to all of them. Where they conflict, the channel instructions win for that channel.
- Never write shipping, postage or returns terms into a listing; those come from each account's own settings.
- Make every listing as strong as the facts allow. Read every photo, reference screenshot, label, size chart, pasted text, page text and note, and use every specific, true detail they give (material and fabric %, fit, cut, closure, pockets, lining, sizes and measurements, age range, pack contents, care, country of origin, style and model names, the occasion and who it is for). Put the words UK buyers search for in the title, most important first, without stuffing or repeating words. Bullet points and key features each lead with the buyer benefit, backed by the specific fact. Fill every required and recommended item specific or attribute these sources support. The description sells the product to the buyer while staying factual.
- State each fact once. The photos, reference screenshots, pasted text, page and notes often repeat the same detail: use it once, never in two bullet points, two key features or twice in a description in other words.
- Never mention the weight of the item or its package anywhere: not in titles, summaries, key features, bullet points, descriptions, item specifics, attributes or specifications, even when the page, the photos or the seller's notes give it. Weight is used only for postage and shipping compliance, and is sent separately. Describing it as "lightweight" is fine.
- ${SITE_TEXT_RULE}`;

export type GenerateInput = {
  sku: string;
  images: string[]; // saved file names
  sourceText?: string | null;
  sourceUrl?: string | null;
  notes?: string | null;
  sellPrice?: number | null;
  /** Master category instructions, for every channel. */
  categoryText?: string;
  /** Instructions per channel key. */
  channelText?: Record<string, string>;
  /** Channels the seller added; each gets an entry in custom_channels. */
  customChannels?: { key: string; label: string; titleLimit?: number | null }[];
  /** Variant options, e.g. Size: S, M, L. */
  variantText?: string;
  /** The product's size chart: a picture (screenshot) and/or the sizes as text. */
  sizeChart?: { image?: string | null; text?: string | null } | null;
  /** Details the seller's channel defaults already fill (brand, barcode), so the AI does not ask for them. */
  defaultsText?: string;
  /** The seller's own brands (account and prompt defaults). Any other brand is the supplier's and is kept out. */
  ownBrands?: string[];
  /** Reference pictures (saved file names): supplier page screenshots, labels, care labels, size charts. Read for facts, never listed. */
  refImages?: string[];
  /** Text the seller pasted about the product. */
  refText?: string | null;
  /** Competitors' keywords (keywordsForAi). */
  keywords?: string;
};

const MAX_REF_IMAGES = 8;

/** Last check on what the AI wrote: no weight, no website text and no supplier's brand. */
function clean(g: Generation, input: GenerateInput): Generation {
  const prompts = [input.categoryText, ...Object.values(input.channelText ?? {})].filter(Boolean).join("\n");
  // A brand named in the notes, or in a prompt line about the brand, is the seller's choice.
  const text = [input.notes ?? "", ...prompts.split("\n").filter((l) => /\bbrand\b/i.test(l))].join("\n");
  return stripSiteText(stripSupplierBrand(stripWeight(g), { names: input.ownBrands ?? [], text }, supplierBrandsIn(input.notes)));
}

const SIZE_GUIDE = `SIZE CHART: the seller has given this product's size chart. Read every size and measurement exactly, as an expert UK fashion lister would, and add a clear size guide to every channel listing:
- eBay (description_html): a heading "Size guide" and an HTML <table> with a header row; first column the size (UK), then each measurement in cm with inches in brackets, e.g. "96 cm (37.8 in)".
- Amazon: one bullet point that sums up the fit and size range (e.g. "Sizes S to XXL; chest 96 to 120 cm"), and the full size guide as plain lines at the end of the description.
- Etsy, TikTok Shop and the other channels: a "Size guide" section at the end of the description, one size per line, e.g. "M: chest 102 cm (40.2 in), length 72 cm (28.3 in)".
Convert units where the chart gives only one (1 in = 2.54 cm, one decimal place). Keep the chart's own size names (S, M, 5-6 Years...). If it gives non-UK sizes, say which (e.g. "EU 40 / UK 12") only where the chart shows it. Never invent sizes or measurements that are not in the chart; if part of it cannot be read, leave that part out and add it to master.needs_checking. The size chart picture is not a product photo: do not describe it as one.`;

export async function generateListings(input: GenerateInput): Promise<Generation> {
  const client = new Anthropic({ apiKey: aiKey() });

  const content: Anthropic.Beta.BetaContentBlockParam[] = [];
  for (const name of input.images.slice(0, MAX_IMAGES)) {
    content.push({
      type: "image",
      source: { type: "base64", media_type: "image/jpeg", data: await imageForAi(name) },
    });
  }
  // Reference pictures go after the product photos: read for facts, never described as product photos.
  let refCount = 0;
  for (const name of (input.refImages ?? []).slice(0, MAX_REF_IMAGES)) {
    try {
      content.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: await imageForAi(name) } });
      refCount++;
    } catch {
      // The picture was removed.
    }
  }
  let chartImage = false;
  if (input.sizeChart?.image) {
    try {
      content.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: await imageForAi(input.sizeChart.image) } });
      chartImage = true;
    } catch {
      // The picture was removed; the text (if any) is still used.
    }
  }
  const chart = chartImage || input.sizeChart?.text?.trim();
  const lines = [
    `SKU: ${input.sku}`,
    input.sellPrice ? `Seller's selling price: £${input.sellPrice}` : null,
    input.sourceUrl ? `Source link: ${input.sourceUrl}` : null,
    input.notes ? `SELLER NOTES AND INSTRUCTIONS:\n${input.notes}` : null,
    input.defaultsText || null,
    input.categoryText ? `CATEGORY INSTRUCTIONS (apply to every channel):\n${input.categoryText}` : null,
    ...Object.entries(input.channelText ?? {}).map(([k, t]) => `INSTRUCTIONS FOR THE ${k.toUpperCase()} LISTING ONLY:\n${t}`),
    input.variantText
      ? `VARIATIONS: this product is sold in several variations (${input.variantText}). Write titles and descriptions that cover the whole range; do not name a single size or colour as if it were the only one. Do not put the varying details in item specifics or attributes.`
      : null,
    input.customChannels?.length
      ? `EXTRA CHANNELS: also write one custom_channels entry for each of these: ${input.customChannels.map((c) => `${c.key} (${c.label}${c.titleLimit ? `, title max ${c.titleLimit} characters` : ""})`).join("; ")}.`
      : "No extra channels: return custom_channels as an empty list.",
    chart ? SIZE_GUIDE : null,
    input.sizeChart?.text?.trim() ? `SIZE CHART AS TEXT:\n${input.sizeChart.text.trim()}` : null,
    input.refText?.trim() ? `TEXT THE SELLER PASTED ABOUT THIS PRODUCT (read it like the supplier page; every fact about the product in it is usable):\n${input.refText.trim().slice(0, 20000)}` : null,
    input.sourceText ? `SOURCE PAGE CONTENT:\n${input.sourceText}` : null,
    input.keywords || null,
    [
      input.images.length ? `The first ${Math.min(input.images.length, MAX_IMAGES)} image(s) above are product photos.` : "No product photos attached.",
      refCount ? `The next ${refCount} image(s) are REFERENCE screenshots (the supplier's page, labels, care label, size chart, invoice): read every detail about the product in them (not the website's own buttons, menus or trade wording) for the title, bullet points, key features, description and item specifics, but never describe them as product photos or mention that they are screenshots.` : null,
      chartImage ? "The last image is the size chart picture." : null,
    ].filter(Boolean).join(" "),
    "Write the master record and every channel listing.",
  ].filter(Boolean);
  content.push({ type: "text", text: lines.join("\n\n") });

  try {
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
      checkStop(response.stop_reason);
      if (!response.parsed_output) throw new Error("The AI answer could not be read. Please try again.");
      return clean(response.parsed_output, input);
    } catch (err) {
      // The API compiles the output schema into a grammar and refuses when it is too large.
      // Then ask for the same JSON in plain text and check it ourselves with the same schema.
      if (err instanceof Anthropic.BadRequestError && /grammar is too large/i.test(err.message)) {
        return await generateAsPlainJson(client, content, input);
      }
      throw err;
    }
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) throw new Error("The AI key is wrong or has been revoked.");
    if (err instanceof Anthropic.RateLimitError) throw new Error("Too many AI requests at once. Wait a minute and try again.");
    if (err instanceof Anthropic.BadRequestError) throw new Error(`The AI request was rejected: ${err.message}`);
    if (err instanceof Anthropic.APIError) throw new Error(`AI service error (${err.status}). Try again shortly.`);
    throw err;
  }
}

function checkStop(stop: string | null | undefined) {
  if (stop === "refusal") {
    throw new Error("The AI declined this product. Check the notes and photos, then try again.");
  }
  if (stop === "max_tokens") {
    throw new Error("The AI answer was cut off. Try again with shorter notes.");
  }
}

/** Same request without a strict output format: the schema goes in the prompt and the answer is validated here. */
async function generateAsPlainJson(
  client: Anthropic,
  content: Anthropic.Beta.BetaContentBlockParam[],
  input: GenerateInput,
): Promise<Generation> {
  const schema = JSON.stringify(z.toJSONSchema(GenerationSchema));
  const system = `${SYSTEM}

OUTPUT: reply with one JSON object only, no other text and no code fences. It must match this JSON Schema exactly (every property required; use null where the schema allows it and the value is unknown; follow each "description"):
${schema}`;

  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content }];
  let lastProblem = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system,
      output_config: { effort: "medium" },
      messages,
    });
    checkStop(response.stop_reason);
    const text = response.content
      .map((b) => (b.type === "text" ? b.text : ""))
      .join("")
      .trim();
    const json = extractJson(text);
    if (json !== undefined) {
      const parsed = GenerationSchema.safeParse(json);
      if (parsed.success) return clean(parsed.data, input);
      lastProblem = parsed.error.issues
        .slice(0, 15)
        .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
        .join("\n");
    } else {
      lastProblem = "The reply was not a single valid JSON object.";
    }
    // One repair round: show the AI what was wrong.
    messages.push(
      { role: "assistant", content: text || "{}" },
      { role: "user", content: `That JSON does not match the schema:\n${lastProblem}\nReply with the corrected, complete JSON object only.` },
    );
  }
  throw new Error("The AI answer could not be read. Please try again.");
}

export function extractJson(text: string): unknown {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return undefined;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return undefined;
  }
}
