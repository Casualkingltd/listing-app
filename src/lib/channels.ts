import { z } from "zod";

// One schema for everything the AI returns. Length limits are given in the
// descriptions and checked again in the UI (see LIMITS), because marketplaces
// reject listings that break them.

const NameValue = z.object({ name: z.string(), value: z.string() });

export const MasterSchema = z.object({
  product_name: z.string().describe("Plain product name, no marketing words"),
  sku_words: z
    .string()
    .describe("Short SKU body for the seller's stock system: product type in Title case, then colour as a 3-letter code, joined with hyphens, e.g. 'Hoodie-BLK', 'Joggers-GRY', 'Socks-MIX'. Colour codes: BLK WHT GRY NVY BLU RED GRN PNK PUR YEL ORG BRN BGE CRM MIX. No size, no brand, no supplier code, no spaces, max 12 characters (the whole SKU, with the shop code and size, must fit in 20)"),
  brand: z.string().nullable().describe("The seller's own brand if they gave one, never the supplier's brand from the page or photos. Otherwise null"),
  mpn: z.string().nullable().describe("Manufacturer part number if known"),
  gtin: z.string().nullable().describe("EAN/UPC/barcode only if it appears in the sources, never invented"),
  condition: z.string().describe("New, Used, Refurbished etc. Default New"),
  summary: z.string().describe("Two or three sentence factual summary"),
  key_features: z.array(z.string()).describe("5 to 8 key features, factual"),
  specifications: z.array(NameValue).describe("Colour, size, material, dimensions, power, compatibility, quantity, etc. Never weight: it is for postage only"),
  package_contents: z.array(z.string()),
  suggested_price_gbp: z.number().nullable().describe("Only if the sources or the seller notes support it"),
  needs_checking: z
    .array(z.string())
    .describe("Anything uncertain, guessed, or that the seller must confirm before publishing (safety claims, sizes, compatibility, brand rights)"),
});

export const EbaySchema = z.object({
  title: z.string().describe("Max 80 characters. Keywords buyers search for, most important first. No ALL CAPS, no symbols like !!! or ***"),
  category_suggestion: z.string().describe("Best eBay UK category path, e.g. 'Home, Furniture & DIY > Kitchen > Utensils'"),
  condition: z.string().describe("eBay condition name, e.g. 'New with tags', 'New', 'Used'"),
  item_specifics: z.array(NameValue).describe("eBay UK item specifics: Brand, Type, Colour, Material, Size, MPN, etc. Use 'Unbranded' and 'Does not apply' where right. Never weight: it is for postage only"),
  description_html: z.string().describe("Clean HTML using <p>, <ul>, <li>, <strong>, <h3>. No scripts, no external links, no contact details"),
});

export const AmazonSchema = z.object({
  title: z.string().describe("Max 200 characters. Format: Brand + Product + key feature + size/colour/quantity. No promotional words"),
  bullet_points: z.array(z.string()).describe("Exactly 5 bullets, each under 250 characters. Each starts with a short benefit heading in CAPITAL LETTERS followed by a colon, then one or two plain sentences, e.g. 'SOFT BRUSHED FLEECE: The warm inner face keeps you comfortable on cooler days.'"),
  description: z.string().describe("Plain text, max 2000 characters, laid out for easy reading: an opening paragraph of 2-3 sentences, then short sections. Put each section heading alone on its own line ending with a colon (e.g. 'Features:', 'Specifications:', 'Size guide:', 'Care:', 'What's included:'), each point on its own line starting with '- ', and a blank line between sections. Never run a list into a paragraph."),
  search_terms: z.string().describe("Backend keywords separated by spaces, max 250 bytes, no brand names, no repeats of title words, no commas"),
  product_type_suggestion: z.string().describe("Amazon product type, e.g. KITCHEN, TOY_FIGURE, CELLULAR_PHONE_CASE"),
  attributes: z.array(NameValue).describe("Colour, size, material, number of items, etc. Never weight: it is for postage only"),
});

export const EtsySchema = z.object({
  title: z.string().describe("Max 140 characters"),
  tags: z.array(z.string()).describe("Exactly 13 tags, each max 20 characters"),
  materials: z.array(z.string()),
  description: z.string().describe("Plain text with line breaks"),
});

export const TiktokSchema = z.object({
  title: z.string().describe("25 to 255 characters, clear and keyword rich"),
  category_suggestion: z.string(),
  description: z.string().describe("Plain text, short paragraphs and a few bullet lines, no external links"),
  attributes: z.array(NameValue),
});

export const OtherSchema = z.object({
  title: z.string().describe("Max 150 characters, for OnBuy, Temu and similar marketplaces"),
  bullet_points: z.array(z.string()).describe("5 bullets"),
  description: z.string(),
});

export const CustomListingSchema = z.object({
  channel_key: z.string().describe("The key of the extra channel, exactly as given, e.g. c_fruugo"),
  title: z.string().describe("Respect that channel's title limit"),
  bullet_points: z.array(z.string()).describe("5 bullets"),
  description: z.string(),
  attributes: z.array(NameValue),
});

export const GenerationSchema = z.object({
  master: MasterSchema,
  ebay: EbaySchema,
  amazon: AmazonSchema,
  etsy: EtsySchema,
  tiktok: TiktokSchema,
  other: OtherSchema,
  custom_channels: z.array(CustomListingSchema).describe("One entry for each extra channel listed in the request; empty if none"),
});

export type Generation = z.infer<typeof GenerationSchema>;
export type Master = z.infer<typeof MasterSchema>;

export const CHANNELS = [
  { key: "ebay", label: "eBay" },
  { key: "amazon", label: "Amazon" },
  { key: "etsy", label: "Etsy" },
  { key: "tiktok", label: "TikTok Shop" },
  { key: "other", label: "OnBuy / Temu / other" },
] as const;

export type ChannelKey = (typeof CHANNELS)[number]["key"];

export function isChannel(k: string): k is ChannelKey {
  return CHANNELS.some((c) => c.key === k);
}

/** Field limits checked in the editor: [max, unit]. */
export const LIMITS: Record<string, Record<string, [number, "chars" | "bytes"]>> = {
  ebay: { title: [80, "chars"] },
  amazon: { title: [200, "chars"], description: [2000, "chars"], search_terms: [250, "bytes"] },
  etsy: { title: [140, "chars"] },
  tiktok: { title: [255, "chars"] },
  other: { title: [150, "chars"] },
};

export function sizeOf(s: string, unit: "chars" | "bytes") {
  return unit === "bytes" ? new TextEncoder().encode(s).length : [...s].length;
}

/** Marketplaces an account can be on, and which listing version each uses. */
export const MARKETPLACES = [
  { key: "ebay", label: "eBay", listing: "ebay" },
  { key: "amazon", label: "Amazon", listing: "amazon" },
  { key: "etsy", label: "Etsy", listing: "etsy" },
  { key: "tiktok", label: "TikTok Shop", listing: "tiktok" },
  { key: "onbuy", label: "OnBuy", listing: "other" },
  { key: "temu", label: "Temu", listing: "other" },
  { key: "other", label: "Other", listing: "other" },
] as const;

export function marketplaceLabel(k: string) {
  const m = MARKETPLACES.find((m) => m.key === k)?.label;
  if (m) return m;
  if (isCustomKey(k)) return k.slice(2).split("_").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
  return k;
}
/** Channels you add yourself have keys starting "c_" and their own listing. */
export const isCustomKey = (k: string) => k.startsWith("c_");
export function listingKeyFor(marketplace: string): ChannelKey {
  if (isCustomKey(marketplace)) return marketplace as ChannelKey;
  return (MARKETPLACES.find((m) => m.key === marketplace)?.listing ?? "other") as ChannelKey;
}
/** Which built-in listing shape a channel uses (your own channels use the general one). */
export const shapeOf = (k: string): ChannelKey => (isCustomKey(k) ? "other" : (k as ChannelKey));

// ---------- Weight is for postage only ----------
// The item's weight is used for shipping compliance (labels, channel package fields), never shown
// in a listing. The AI is told so; this also removes anything that slips through.

/** A spec or attribute name about weight ("Item weight", "Net Weight", "Weight (g)"). */
const WEIGHT_NAME = /\bweight\b/i;
/** Text that states a weight, e.g. "Weight: 350 g", "Item weight - 1.2kg", "weighs 500g". "Lightweight" is kept. */
const WEIGHT_TEXT = /(\b(item |product |net |gross |package |parcel |shipping |total )?weight\s*[:\-–(=]|\bweigh(s|ing)?\s+(only\s+|just\s+|about\s+|approx\.?\s+|approximately\s+|around\s+)?\d|\bweight\s+(of\s+|is\s+|approx\.?\s+)?\d)/i;

export const isWeightName = (name: string) => WEIGHT_NAME.test(name);
export const mentionsWeight = (text: string) => WEIGHT_TEXT.test(text);

function dropWeightPairs<T extends { name: string }>(list: T[] | undefined): T[] {
  return (list ?? []).filter((x) => !isWeightName(x.name));
}
function dropWeightLines(list: string[] | undefined): string[] {
  return (list ?? []).filter((x) => !mentionsWeight(x));
}
/** Plain text: removes the lines that state a weight. */
export function stripWeightText(text: string): string {
  if (!mentionsWeight(text)) return text;
  return text
    .split("\n")
    .filter((l) => !mentionsWeight(l))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n");
}
/** HTML: removes list items, table rows and paragraphs that state a weight. */
export function stripWeightHtml(html: string): string {
  if (!mentionsWeight(html)) return html;
  return html.replace(/<(li|tr|p)\b[^>]*>[\s\S]*?<\/\1>/gi, (m) => (mentionsWeight(m.replace(/<[^>]+>/g, " ")) ? "" : m));
}

/** Takes weight out of every attribute, item specific, bullet and description the AI wrote. */
export function stripWeight(g: Generation): Generation {
  return {
    ...g,
    master: { ...g.master, specifications: dropWeightPairs(g.master.specifications), key_features: dropWeightLines(g.master.key_features), summary: stripWeightText(g.master.summary) },
    ebay: { ...g.ebay, item_specifics: dropWeightPairs(g.ebay.item_specifics), description_html: stripWeightHtml(g.ebay.description_html) },
    amazon: { ...g.amazon, attributes: dropWeightPairs(g.amazon.attributes), bullet_points: dropWeightLines(g.amazon.bullet_points), description: stripWeightText(g.amazon.description) },
    etsy: { ...g.etsy, description: stripWeightText(g.etsy.description) },
    tiktok: { ...g.tiktok, attributes: dropWeightPairs(g.tiktok.attributes), description: stripWeightText(g.tiktok.description) },
    other: { ...g.other, bullet_points: dropWeightLines(g.other.bullet_points), description: stripWeightText(g.other.description) },
    custom_channels: g.custom_channels.map((c) => ({ ...c, attributes: dropWeightPairs(c.attributes), bullet_points: dropWeightLines(c.bullet_points), description: stripWeightText(c.description) })),
  };
}
