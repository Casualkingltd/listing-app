import { isSiteText } from "./siteText";

// Checks on a product Claude added from a folder, before any shop sees it. Everything here only reads:
// "stop" cannot be published, "ask" needs the seller's yes first, "note" is for their information.

export type Check = { code: string; level: "stop" | "ask" | "note"; message: string };
export type Options = { name: string; values: string[] }[];

const LETTERS = ["XXS", "XS", "S", "M", "L", "XL", "2XL", "3XL", "4XL", "5XL", "6XL", "7XL", "8XL"];
const letter = (s: string) => {
  const x = s.trim().toUpperCase().replace(/^XXXL$/, "3XL").replace(/^XXL$/, "2XL");
  return LETTERS.indexOf(x);
};

/** "S - 5XL" → S, M ... 5XL. A list is split as it is. Null when it needs a person (shoe sizes, waists, "30 - 50"). */
export function expandSizes(line: string): string[] | null {
  const t = line.trim();
  if (!t) return null;
  const range = t.match(/^([A-Za-z0-9]+)\s*(?:-|–|—|to)\s*([A-Za-z0-9]+)$/i);
  if (range) {
    const [a, b] = [letter(range[1]), letter(range[2])];
    return a >= 0 && b > a ? LETTERS.slice(a, b + 1) : null;
  }
  const parts = t.split(",").map((x) => x.trim()).filter(Boolean);
  return parts.length && parts.every((p) => letter(p) >= 0) ? parts.map((p) => LETTERS[letter(p)]) : null;
}

/** The value of a "Sizes: ..." line in description.txt. */
export function detailLine(details: string, name: string): string | null {
  const m = details.match(new RegExp(`^[ \\t]*${name}[ \\t]*:[ \\t]*(.+)$`, "im"));
  return m ? m[1].trim() : null;
}

const same = (a: string[], b: string[]) => {
  const n = (l: string[]) => [...new Set(l.map((x) => (letter(x) >= 0 ? LETTERS[letter(x)] : x.trim().toLowerCase())))].sort().join("|");
  return n(a) === n(b);
};
const valuesOf = (options: Options, re: RegExp) => options.filter((o) => re.test(o.name)).flatMap((o) => o.values);

/** The sizes and colours sent, against the ones written in description.txt. */
export function checkOptions(details: string, options: Options): Check[] {
  const out: Check[] = [];
  const sizeLine = detailLine(details, "Sizes?");
  const sizes = valuesOf(options, /size|waist|leg|length/i);
  if (sizeLine && !/^(one size|not given|\d+ ?lit(er|re)s?)\b/i.test(sizeLine)) {
    const want = expandSizes(sizeLine);
    if (want && !same(want, sizes)) out.push({ code: "sizes_differ", level: "stop", message: `The description says sizes ${sizeLine}, but the sizes sent are ${sizes.join(", ") || "none"}.` });
    else if (!want) out.push({ code: "sizes_unclear", level: "ask", message: `The description says "${sizeLine}". The sizes to be listed are ${sizes.join(", ") || "none"}. Is that right?` });
  }
  const colourLine = detailLine(details, "Colou?rs?");
  if (colourLine && !/^not given/i.test(colourLine)) {
    const want = colourLine.split(",").map((x) => x.trim()).filter(Boolean);
    const got = valuesOf(options, /colou?r/i);
    // One colour needs no choice.
    if ((want.length > 1 || got.length) && !same(want, got)) out.push({ code: "colours_differ", level: "stop", message: `The description says colours ${colourLine}, but the colours sent are ${got.join(", ") || "none"}.` });
  }
  return out;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
export const hasWord = (text: string, word: string) => new RegExp(`(?<![\\p{L}\\p{N}])${esc(word.trim())}(?![\\p{L}\\p{N}])`, "iu").test(text);

/** Every safety standard named in a text, written one way: "EN ISO 20471:2013" and "EN20471" are both "20471". */
export function standardsIn(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of text.matchAll(/\b(?:(?:BS|EN|ISO|IEC|ANSI|ASTM|GO\/RT|RIS)[\s/-]*)+(\d{3,5})\b/gi)) out.set(m[1], m[0].trim());
  return out;
}

/** All the words of a listing as plain text, one value to a line. */
export function flatText(v: unknown): string {
  const out: string[] = [];
  const walk = (x: unknown) => {
    if (typeof x === "string") out.push(x.replace(/<\/(p|li|tr|h\d|div)>|<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&nbsp;|&#160;/g, " "));
    else if (Array.isArray(x)) x.forEach(walk);
    else if (x && typeof x === "object") Object.values(x).forEach(walk);
  };
  walk(v);
  return out.join("\n");
}

/** One shop's listing, exactly as it would be sent. */
export type ShopListing = {
  accountId: number;
  shop: string;
  channel: string;
  title: string;
  titleMax: number;
  price: number | null;
  /** The lowest and highest price of its variations, when it has them. */
  prices: (number | null)[];
  photos: number;
  variants: number;
  /** Every word that would be sent, with the shop's own brand, header and footer. */
  text: string;
  /** Only what the AI wrote, without the shop's own header and footer. */
  written: string;
  /** What is left after every cost at the lowest price, when the supplier cost is known. */
  profit: number | null;
};

/** A shop the product is live on already, with its profit at the lowest price. */
export type LiveShop = { shop: string; profit: number | null };

export type CheckFacts = {
  details: string;
  /** The seller's own notes, which can also give a fact. */
  notes: string;
  hidden: string[];
  mustMention: string[];
  hold: string | null;
  folderNote: string | null;
  options: Options;
  photosSent: number;
  photosKept: number;
  smallestPhoto: number;
  cost: number | null;
  /** The least the seller wants to make on each one sold, in pounds. */
  minProfit: number;
  /** Colours with no main photo of their own, and those whose main photo is not on white. */
  coloursWithoutPhoto: string[];
  coloursNotWhite: string[];
  live: LiveShop[];
  weightKnown: boolean;
  fromDefaults?: string[];
  noOrigin?: boolean;
  category: string | null;
  needsChecking: string[];
  sameTitleAllowed: boolean;
};

export function checkListing(f: CheckFacts, shops: ShopListing[]): Check[] {
  const out: Check[] = [];
  const add = (level: Check["level"], code: string, message: string) => out.push({ code, level, message });
  if (f.hold) add("stop", "on_hold", `On hold: ${f.hold}`);
  if (f.folderNote) add("ask", "folder_note", `Note on this product: ${f.folderNote}`);
  if (!shops.length) add("stop", "no_shops", "There is no connected shop to list this on.");
  out.push(...checkOptions(f.details, f.options));

  if (!f.photosSent || !f.photosKept) add("stop", "no_photo", "There is no product photo.");
  else if (f.photosKept < f.photosSent) add("stop", "photos_lost", `${f.photosSent} photos were sent but only ${f.photosKept} were kept.`);
  if (f.photosKept && f.smallestPhoto < 500) add("stop", "photo_small", `A photo is only ${f.smallestPhoto} pixels on its longest side. Marketplaces need 500 or more.`);
  else if (f.photosKept && f.smallestPhoto < 1000) add("note", "photo_under_1000", `A photo is ${f.smallestPhoto} pixels on its longest side. 1,000 or more looks better and allows zoom.`);

  const combos = f.options.length ? f.options.reduce((n, o) => n * o.values.length, 1) : 0;
  const known = `${f.details}\n${f.notes}`;
  const allowed = standardsIn(known);
  const percents = new Set([...known.matchAll(/(\d{1,3})\s?%/g)].map((m) => m[1]));
  for (const s of shops) {
    const at = `${s.shop}: `;
    if (!s.title.trim()) add("stop", "no_title", `${at}there is no title.`);
    else if ([...s.title].length > s.titleMax) add("stop", "title_long", `${at}the title is longer than ${s.titleMax} characters.`);
    const all = [s.price, ...s.prices];
    if (all.some((p) => p == null || !(p > 0))) add("stop", "no_price", `${at}there is no selling price.`);
    if (s.profit != null && s.profit < 0) add("stop", "at_a_loss", `${at}it would sell at a loss of £${Math.abs(s.profit).toFixed(2)}.`);
    else if (s.profit != null && s.profit < f.minProfit) add("stop", "low_profit", `${at}the profit would be £${s.profit.toFixed(2)}, under your lowest of £${f.minProfit.toFixed(2)}.`);
    if (!s.photos) add("stop", "no_photo", `${at}no photo would be sent.`);
    if (s.variants !== combos) add("stop", "sizes_missing", `${at}${s.variants} size and colour choices would be sent instead of ${combos}.`);
    for (const h of f.hidden) if (hasWord(s.text, h)) add("stop", "brand_shown", `${at}the listing mentions "${h}".`);
    const site = s.written.split("\n").find(isSiteText);
    if (site) add("stop", "website_text", `${at}supplier website wording is in the listing: "${site.trim().slice(0, 120)}".`);
    for (const [n, shown] of standardsIn(s.written)) if (!allowed.has(n)) add("stop", "standard_not_given", `${at}the listing claims ${shown}, which the supplier's details do not give.`);
    for (const w of f.mustMention) if (!s.text.toLowerCase().includes(w.toLowerCase())) add("stop", "not_mentioned", `${at}the listing must say "${w}" but does not.`);
    const madeIn = f.noOrigin && s.written.match(/\b(?:made|manufactured|produced) in (?:the )?[A-Z][\w ]{1,30}|\bcountry(?:\/region)? of (?:origin|manufacture)\b[^\n]*(?:\n[^\n]*)?/i);
    if (madeIn) add("stop", "origin_shown", `${at}the listing says "${madeIn[0].replace(/\s+/g, " ").trim()}", but the country of origin is not known.`);
    const pct = [...new Set([...s.written.matchAll(/(\d{1,3})\s?%/g)].map((m) => m[1]))].filter((x) => !percents.has(x));
    if (pct.length) add("ask", "percent_not_given", `${at}the listing says ${pct.map((x) => `${x}%`).join(", ")}, which the supplier's details do not give.`);
  }
  // Two shops on one marketplace: different titles and prices.
  for (const ch of new Set(shops.map((s) => s.channel))) {
    const group = shops.filter((s) => s.channel === ch);
    group.forEach((a, i) =>
      group.slice(i + 1).forEach((b) => {
        if (a.title.trim().toLowerCase() === b.title.trim().toLowerCase()) add(f.sameTitleAllowed ? "note" : "stop", "same_title", `${a.shop} and ${b.shop} have the same title.`);
        if (a.price != null && a.price === b.price) add("ask", "same_price", `${a.shop} and ${b.shop} have the same price, £${a.price.toFixed(2)}.`);
      }),
    );
  }
  // Already live: the price stays as it was set, so the seller is only told.
  for (const s of f.live) if (s.profit != null && s.profit < f.minProfit) add("note", "live_low_profit", `${s.shop} is live and ${s.profit < 0 ? `loses £${Math.abs(s.profit).toFixed(2)}` : `makes only £${s.profit.toFixed(2)}`} on each one, under your lowest of £${f.minProfit.toFixed(2)}.`);
  if (f.coloursWithoutPhoto.length) add("ask", "colour_photos", `No photo of its own for: ${f.coloursWithoutPhoto.join(", ")}.`);
  if (f.coloursNotWhite.length) add("stop", "colour_not_white", `The main photo is not on a pure white background for: ${f.coloursNotWhite.join(", ")}.`);
  if (f.noOrigin) add("note", "no_origin", "The country of origin is not known, so it is left out. Amazon may ask for it.");
  if (f.fromDefaults?.length) add("ask", "from_defaults", `The folder does not say it, so your Product defaults were used: ${f.fromDefaults.join(", ")}. Is that right for this product?`);
  if (!f.category) add("ask", "no_category", "No ListFlow category fits, so each marketplace picks its own.");
  if (!f.weightKnown) add("ask", "no_weight", "There is no weight or parcel size, so postage is worked out from the default.");
  if (f.cost == null) add("note", "no_cost", "The supplier cost is missing. Add it on the Stock page so the profit is right.");
  for (const n of f.needsChecking) add("ask", "ai_unsure", n);
  // The same thing said twice is shown once.
  const seen = new Set<string>();
  return out.filter((c) => !seen.has(c.code + c.message) && seen.add(c.code + c.message));
}
