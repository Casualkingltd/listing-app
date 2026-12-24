import type { Generation } from "./channels";

// Supplier pages and screenshots are full of words that belong to the website, not to the product:
// "Enquire about this product", "Categories: Joggers, Sweats", "Request a Bulk Quote",
// "Contact Us for Custom Embroidery Options", "B2B ONLY". They must never reach a listing.
// The AI is told so everywhere it reads a page or writes a listing (SITE_TEXT_RULE), and
// stripSiteText / cleanSiteText remove anything that slips through.

export const SITE_TEXT_RULE = `WEBSITE TEXT IS NOT PRODUCT INFORMATION: supplier pages, screenshots and pasted text also show words that belong to the website or to the supplier's trade business. Ignore them completely: never copy, reword or hint at them in a title, feature, bullet point, description, item specific, attribute, tag, search term, note or any other detail. This covers:
- buttons and links ("Enquire about this product", "Request a Bulk Quote", "Add to basket", "Contact us", "Log in to see prices", "Share", "Read more");
- the site's menus, breadcrumbs, category and tag lines ("Categories: Joggers, Sweats, Trousers"), related products, reviews widgets, cookie and newsletter messages;
- trade wording ("B2B only", "Trade only", "Wholesale", minimum order quantities, bulk or trade discounts, trade accounts);
- services the supplier offers its own customers ("Custom embroidery options", printing, branding or personalisation on request), and any invitation to call, email, message or ask for a quote.
These are examples: leave out anything else of the same kind. Still read every real fact about the product itself next to them (fabric, fit, sizes, colours, care, an embroidered logo that is on the item, how many are in the pack).`;

const SITE_TEXT: RegExp[] = [
  /\bb2b\b(\s+(only|customers?|orders?|sales|buyers?))?/i,
  /\b(trade|wholesale)\s+(only|customers?|buyers?|accounts?|enquir(y|ies)|inquir(y|ies)|pric(e|es|ing)|orders?|discounts?|log-?in)\b/i,
  /\b(enquire|inquire)\s+(about|now|today|here|online|for|within)\b(\s+this\s+(product|item))?/i,
  /\b(product|make an|send an|send your)\s+(enquiry|inquiry)\b/i,
  /\b(request|get|ask for)\s+(a|an|your)\s+((free|bulk|trade|custom|instant|wholesale)\s+)*(quote|quotation|callback|call back)\b/i,
  /\bbulk\s+(quotes?|orders?|ordering|discounts?|pric(e|es|ing)|enquir(y|ies)|inquir(y|ies))\b/i,
  /\b(contact|call|email|e-mail|whatsapp)\s+us\b(\s+for\s+custom\s+\w+(\s+options)?)?/i,
  /\bget in touch(?=\s+(with us|today|now|for|to)\b|\s*[.!]|\s*$)/i,
  /\bcustom\s+(embroidery|printing|branding)\s+(options?|services?|available|enquir(y|ies)|on request)\b/i,
  /\b(minimum|min\.?)\s+order\s+(quantity|quantities|qty|value|of)\b|\bMOQ\b/i,
  /\badd to (basket|cart|bag|wish\s?list|quote)\b|\b(view|your) (basket|shopping cart)\b|\bbuy it now\b/i,
  /\b(log ?in|sign ?in|register)\s+(to|for)\s+(see|view|order|buy|(our )?(trade )?(prices?|pricing))\b/i,
  /\b(accept|manage)\s+(all\s+)?cookies\b|\b(subscribe|sign up) to our\b|\byou may also like\b|\brelated products\b/i,
];

/** A line that lists where the product sits on the supplier's site: "Categories: Joggers, Sweats, Trousers". */
const SITE_LINE = /^[\s\-•*]*(categories|tags|filed under|posted in)\s*:/i;

export const isSiteText = (text: string) => SITE_LINE.test(text) || SITE_TEXT.some((p) => p.test(text));

/** Descriptions, features and notes: removes only the sentences that are website text and keeps the rest. */
export function cleanSiteText(text: string): string {
  if (!text.split("\n").some(isSiteText)) return text;
  return text
    .split("\n")
    .flatMap((line) => {
      if (!isSiteText(line)) return [line];
      const kept = line.split(/(?<=[.!?;|])\s+/).filter((s) => !isSiteText(s)).join(" ").replace(/\s*[;|]\s*$/, "").trim();
      return /[a-z0-9]/i.test(kept) ? [kept] : [];
    })
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Titles and search words: takes the words themselves out, as a title is all one line. */
export function cleanSiteTitle(title: string): string {
  if (!isSiteText(title)) return title;
  let t = title;
  for (const p of SITE_TEXT) t = t.replace(new RegExp(p.source, "gi"), " ");
  t = t
    .replace(/\(\s*\)|\[\s*\]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/([-–—|,:])(\s*[-–—|,:])+/g, "$1")
    .replace(/^[\s\-–—|,:]+|[\s\-–—|,:]+$/g, "");
  return t || title;
}

export const cleanSiteList = (list: string[] | undefined) => (list ?? []).map((x) => cleanSiteText(x)).filter((x) => x.trim());

function cleanPairs<T extends { name: string; value: string }>(list: T[] | undefined): T[] {
  return (list ?? []).filter((x) => !isSiteText(`${x.name}: ${x.value}`) && !isSiteText(x.value));
}

/** HTML: removes the sentences that are website text, and any block left empty by that. */
export function cleanSiteHtml(html: string): string {
  const flat = (s: string) => s.replace(/<br\s*\/?>/gi, "\n").replace(/<\/t[dh]>/gi, " ").replace(/<[^>]+>/g, "").replace(/[^\S\n]+/g, " ").trim();
  const same = (a: string, b: string) => a.replace(/\s+/g, "") === b.replace(/\s+/g, "");
  const cleanTexts = (s: string) =>
    s.replace(/(^|>)([^<]+)(?=<|$)/g, (m, start: string, t: string) => {
      if (!isSiteText(t)) return m;
      const kept = cleanSiteText(t);
      return start + (kept ? `${/^\s/.test(t) ? " " : ""}${kept}${/\s$/.test(t) ? " " : ""}` : "");
    });
  const blocks = html.replace(/<(li|tr|p|h[1-6]|div|a|button)\b([^>]*)>(?:(?!<(?:li|tr|p|h[1-6]|div|ul|ol|table)\b)[\s\S])*?<\/\1>/gi, (block, tag: string, attrs: string) => {
    const text = flat(block);
    if (!text.split("\n").some(isSiteText)) return block;
    const wanted = cleanSiteText(text);
    if (!wanted) return "";
    const cleaned = cleanTexts(block);
    if (same(flat(cleaned), wanted)) return cleaned;
    // The words were split by tags (<strong>B2B</strong> only): keep the rest as plain text.
    return tag.toLowerCase() === "tr" ? "" : `<${tag}${attrs}>${wanted.replace(/\n/g, "<br>")}</${tag}>`;
  });
  // Text outside those blocks.
  return cleanTexts(blocks);
}

/** Takes website text out of everything the AI wrote for the channels. */
export function stripSiteText(g: Generation): Generation {
  return {
    ...g,
    master: {
      ...g.master,
      product_name: cleanSiteTitle(g.master.product_name),
      summary: cleanSiteText(g.master.summary),
      key_features: cleanSiteList(g.master.key_features),
      specifications: cleanPairs(g.master.specifications),
      package_contents: cleanSiteList(g.master.package_contents),
    },
    ebay: { ...g.ebay, title: cleanSiteTitle(g.ebay.title), item_specifics: cleanPairs(g.ebay.item_specifics), description_html: cleanSiteHtml(g.ebay.description_html) },
    amazon: {
      ...g.amazon,
      title: cleanSiteTitle(g.amazon.title),
      bullet_points: cleanSiteList(g.amazon.bullet_points),
      description: cleanSiteText(g.amazon.description),
      search_terms: cleanSiteTitle(g.amazon.search_terms),
      attributes: cleanPairs(g.amazon.attributes),
    },
    etsy: { ...g.etsy, title: cleanSiteTitle(g.etsy.title), tags: g.etsy.tags.filter((x) => !isSiteText(x)), description: cleanSiteText(g.etsy.description) },
    tiktok: { ...g.tiktok, title: cleanSiteTitle(g.tiktok.title), description: cleanSiteText(g.tiktok.description), attributes: cleanPairs(g.tiktok.attributes) },
    other: { ...g.other, title: cleanSiteTitle(g.other.title), bullet_points: cleanSiteList(g.other.bullet_points), description: cleanSiteText(g.other.description) },
    custom_channels: g.custom_channels.map((c) => ({
      ...c,
      title: cleanSiteTitle(c.title),
      bullet_points: cleanSiteList(c.bullet_points),
      description: cleanSiteText(c.description),
      attributes: cleanPairs(c.attributes),
    })),
  };
}
