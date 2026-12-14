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
  brand: z.string().nullable().describe("Brand, or null if unbranded/unknown"),
  mpn: z.string().nullable().describe("Manufacturer part number if known"),
  gtin: z.string().nullable().describe("EAN/UPC/barcode only if it appears in the sources, never invented"),
  condition: z.string().describe("New, Used, Refurbished etc. Default New"),
  summary: z.string().describe("Two or three sentence factual summary"),
  key_features: z.array(z.string()).describe("5 to 8 key features, factual"),
  specifications: z.array(NameValue).describe("Colour, size, material, dimensions, weight, power, compatibility, quantity, etc."),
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
  item_specifics: z.array(NameValue).describe("eBay UK item specifics: Brand, Type, Colour, Material, Size, MPN, etc. Use 'Unbranded' and 'Does not apply' where right"),
  description_html: z.string().describe("Clean HTML using <p>, <ul>, <li>, <strong>, <h3>. No scripts, no external links, no contact details"),
});

export const AmazonSchema = z.object({
  title: z.string().describe("Max 200 characters. Format: Brand + Product + key feature + size/colour/quantity. No promotional words"),
  bullet_points: z.array(z.string()).describe("Exactly 5 bullets, each under 250 characters, starting with a short capitalised benefit"),
  description: z.string().describe("Plain text, max 2000 characters"),
  search_terms: z.string().describe("Backend keywords separated by spaces, max 250 bytes, no brand names, no repeats of title words, no commas"),
  product_type_suggestion: z.string().describe("Amazon product type, e.g. KITCHEN, TOY_FIGURE, CELLULAR_PHONE_CASE"),
  attributes: z.array(NameValue).describe("Colour, size, material, item weight, number of items, etc."),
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
