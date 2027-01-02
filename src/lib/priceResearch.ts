import Anthropic from "@anthropic-ai/sdk";
import { aiKey } from "./aiKey";
import { extractJson } from "./ai";
import type { MarketPrices } from "./connectors/ebay";
import { packOf } from "./packSize";

// Add product → Price and profit: the AI looks up what similar new items sell for on each marketplace
// the seller lists on (Amazon UK, eBay UK, TikTok Shop, Etsy, OnBuy, Temu...) with web search, and
// suggests one selling price for every account (two stores on the same marketplace each get their own), with the price range it found and where. eBay's own
// search results, when there are any, are given to it as hard evidence.

const MODEL = process.env.AI_MODEL || "claude-opus-5-5";

export type ChannelPrice = { price: number; low: number | null; high: number | null; why: string; sources: string[] };

export async function researchPrices(input: {
  product: string;
  target: string;
  cost: number | null;
  /** One per selling account: key "a<id>", label "Amazon: Selfway", its marketplace and fees. */
  channels: { key: string; label: string; marketplace: string; feePct: number }[];
  ebay: MarketPrices | null;
}): Promise<Record<string, ChannelPrice>> {
  const client = new Anthropic({ apiKey: aiKey() });
  const keys = input.channels.map((c) => c.key);
  const pack = packOf(input.product);
  const prompt = [
    `A UK seller is about to list this NEW product: ${input.product}${input.target ? ` (for ${input.target})` : ""}.`,
    pack ? `It is sold as ${pack.words}. Only compare with listings of exactly ${pack.count}, at the price for all ${pack.count}. On a listing with a choice of pack sizes, use the price of the ${pack.count} option, not the "from" price. Never use the price of a smaller pack.` : null,
    input.cost != null ? `It costs them £${input.cost.toFixed(2)} each.` : null,
    `They sell from these accounts (stores): ${input.channels.map((c) => `${c.label} on ${c.marketplace}, fees about ${c.feePct}% (key "${c.key}")`).join("; ")}.`,
    input.ebay
      ? `eBay UK search, new fixed-price items with postage, ${input.ebay.count} found: most between £${input.ebay.low.toFixed(2)} and £${input.ebay.high.toFixed(2)}, middle £${input.ebay.middle.toFixed(2)}. Examples: ${input.ebay.examples.map((e) => `${e.title} £${e.price.toFixed(2)}`).join("; ")}.`
      : null,
    "Search the web for what the same kind of item (same type, quality and pack size) sells for NOW on each of those marketplaces in the UK, price including UK delivery. Then suggest ONE selling price for EACH ACCOUNT that would sell well there: competitive with the middle of what you found on its marketplace, not the cheapest, ending in .99 or .49 where usual. Take each marketplace's own price level into account (Temu and OnBuy usually lower, Amazon often a little higher) and each account's fees. Two or more accounts on the same marketplace are the same seller's stores: give each its own price, at least 50p apart, so they do not undercut each other, the lower one on the account with lower fees.",
    "If you find nothing for a marketplace, base it on the others and say so in why.",
    `Answer with ONE JSON object only, no other text: {${keys.map((k) => `"${k}": {"price": 0, "low": 0, "high": 0, "why": "one short sentence", "sources": ["url"]}`).join(", ")}}. low and high: the normal price range you found there (null if none). sources: up to 3 page addresses you used.`,
  ].filter(Boolean).join("\n\n");

  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: prompt }];
  let text = "";
  // Web search can pause a long turn: send it back to carry on, a few times at most.
  for (let round = 0; round < 3; round++) {
    const r = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low" },
      tools: [{ type: "web_search_20260318", name: "web_search", max_uses: 8, user_location: { type: "approximate", country: "GB" } }],
      messages,
    });
    text = r.content.map((b) => (b.type === "text" ? b.text : "")).join("");
    if (r.stop_reason !== "pause_turn") break;
    messages.push({ role: "assistant", content: r.content });
  }
  const out = (extractJson(text) ?? {}) as Record<string, Partial<ChannelPrice>>;
  const n = (x: unknown) => (typeof x === "number" && Number.isFinite(x) && x > 0 ? Math.round(x * 100) / 100 : null);
  const result: Record<string, ChannelPrice> = {};
  for (const k of keys) {
    const c = out[k];
    const price = n(c?.price);
    if (!c || price == null) continue;
    result[k] = {
      price,
      low: n(c.low),
      high: n(c.high),
      why: String(c.why ?? "").slice(0, 300),
      sources: (Array.isArray(c.sources) ? c.sources : []).map(String).filter((u) => /^https?:\/\//.test(u)).slice(0, 3),
    };
  }
  return result;
}
