import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { aiKey } from "../aiKey";
import { imageForAi } from "../images";
import { ICONS, LIMITS, MODULE_KEYS, type AplusDoc, type Icon } from "./types";

const MODEL = process.env.AI_MODEL || "claude-opus-5-5";

// The A+ plan from the seller's example (Sunshine Comforts): a header banner, four feature icons,
// a close-up panel, three "who it is for" panels, a closing lifestyle banner, and a Brand Story.
const SYSTEM = `You write Amazon UK A+ content (the "Product Description" banners) and Brand Story cards for a UK seller who is Brand Registered.
The app draws each banner from your words and the product's photos, in this order:
1. Header banner: a short script line (e.g. "Premium Quality"), a big headline naming the product (shown in capitals, two colours), and a tagline in a colour bar.
2. Feature icons: four icons, each with a 1 to 3 word label, then a script line, a headline (e.g. "Good Features") and a tagline.
3. Features close-up: the product with three round close-ups, each a short title and one plain sentence. Optional small headline.
4. Who it is for: a script line, a headline, a tagline and three photo panels with a one or two word label each (e.g. Babies / Adults / Seniors, or Guest room / Kids' room / Main bedroom).
5. Closing banner: a script line, a headline (e.g. "Experience") and a tagline over a lifestyle photo.
Then a Brand Story (the "From the brand" carousel): title, short description, an About card (title and slogan), a "What makes us better" card with 3 to 5 short facts, and 3 questions with answers.

Rules (Amazon rejects A+ that breaks them):
- Only claims the photos, the listing or the seller's notes support. Never invent materials, thread counts, certifications, awards, years trading, origin, health or medical benefits, or "hypoallergenic" unless the sources say so. If the listing says microfibre, never say cotton.
- No prices, discounts, offers, "best seller", "No.1", "#1", rankings, guarantees or warranties, delivery or shipping promises, time-sensitive words ("new", "now", "sale"), customer reviews or quotes, website links, email or phone, or mentions of competitors or Amazon.
- No ALL CAPS sentences in your text (the app sets capitals itself), no emojis, no exclamation marks, no trademark symbols.
- UK English. Mobile first: most buyers see these pictures at phone width, so every line must be short and readable at a glance; one message per banner.
- Respect every character limit in the field descriptions. Count carefully.
- Alt text describes what the picture shows for screen readers and search, in plain words (not a list of keywords).
- For each "scene", write one sentence an image AI could use to make a realistic lifestyle photo of this exact product in use in a UK home (people, room, light), with no text in the picture.
- Pick theme colours that suit the product and its photos: primary and secondary are a strong pair for gradients (dark enough for white text on them), accent is a bright highlight.
- In "notes", list anything the seller must check before sending (claims you left out, facts you were unsure of).`;

const len = (n: number, what: string) => z.string().describe(`${what}. Max ${n} characters.`);
const IconEnum = z.enum(ICONS as unknown as [Icon, ...Icon[]]);
const hexColour = z.string().describe("Hex colour like #5b2bbf");

export const CopySchema = z.object({
  theme: z.object({ primary: hexColour, secondary: hexColour, accent: hexColour }),
  hero: z.object({
    script: len(LIMITS.script, "Short elegant script line, 2 or 3 words"),
    headline: len(LIMITS.headline, "Product name in 2 to 4 words, e.g. 'Duvet Cover Set'"),
    tagline: len(LIMITS.tagline, "One benefit line"),
    alt: len(LIMITS.alt, "Alt text"),
    scene: z.string().describe("Lifestyle scene for the photo on the right"),
  }),
  features: z.object({
    script: len(LIMITS.script, "Script line"),
    headline: len(LIMITS.headline, "Headline, 2 or 3 words"),
    tagline: len(LIMITS.tagline, "Tagline"),
    alt: len(LIMITS.alt, "Alt text"),
    items: z.array(z.object({ title: len(LIMITS.itemTitle, "Feature label, 1 to 3 words"), icon: IconEnum.describe("Icon that best fits the label") })).describe("Exactly 4"),
  }),
  closeups: z.object({
    headline: len(LIMITS.headline, "Optional small headline, or empty"),
    alt: len(LIMITS.alt, "Alt text"),
    items: z
      .array(z.object({ title: len(LIMITS.itemTitle, "Detail title, 1 to 3 words"), text: len(LIMITS.itemText, "One plain sentence"), photo_index: z.number().describe("Index (from 0) of the attached photo that best shows this detail, or -1 for a zoomed crop of the main photo") }))
      .describe("Exactly 3"),
  }),
  audience: z.object({
    script: len(LIMITS.script, "Script line"),
    headline: len(LIMITS.headline, "Headline"),
    tagline: len(LIMITS.tagline, "Tagline"),
    alt: len(LIMITS.alt, "Alt text"),
    items: z
      .array(z.object({ title: len(LIMITS.itemTitle, "Panel label, 1 or 2 words"), photo_index: z.number().describe("Index of the attached photo for this panel, or -1 if none fits"), scene: z.string().describe("Lifestyle scene for this panel") }))
      .describe("Exactly 3"),
  }),
  closing: z.object({
    script: len(LIMITS.script, "Script line"),
    headline: len(LIMITS.headline, "Headline, 1 to 3 words"),
    tagline: len(LIMITS.tagline, "Tagline"),
    alt: len(LIMITS.alt, "Alt text"),
    scene: z.string().describe("Lifestyle scene for the closing photo"),
  }),
  brand: z.object({
    title: len(LIMITS.bsTitle, "Brand Story title"),
    description: len(LIMITS.bsDescription, "Brand Story description, at most 3 short lines"),
    about_title: len(LIMITS.bsTitle, "About card title, e.g. 'About us'"),
    slogan: len(LIMITS.bsSlogan, "About card text: who the brand is and what it stands for, only facts from the seller's notes; keep it general if none are given"),
    better_title: len(LIMITS.bsTitle, "Facts card title, e.g. 'What makes us better'"),
    better: z.array(len(LIMITS.betterLine, "Short provable fact")).describe("3 to 5"),
    qa: z.array(z.object({ q: len(LIMITS.bsQuestion, "Question a buyer asks"), a: len(LIMITS.bsAnswer, "Answer") })).describe("Exactly 3"),
    scene: z.string().describe("Lifestyle scene for the Brand Story background (wide picture; keep the left third calm, it holds the logo and text)"),
  }),
  notes: z.array(z.string()),
});
export type AplusCopy = z.infer<typeof CopySchema>;

export type CopyInput = {
  brand: string;
  title: string;
  category: string | null;
  bullets: string[];
  description: string;
  facts: string[];
  notes: string | null;
  instructions: string;
  photos: string[];
};

export async function writeAplusCopy(input: CopyInput): Promise<AplusCopy> {
  const client = new Anthropic({ apiKey: aiKey() });
  const content: Anthropic.Beta.BetaContentBlockParam[] = [];
  for (const name of input.photos.slice(0, 8)) {
    try {
      content.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: await imageForAi(name) } });
    } catch {
      // photo removed
    }
  }
  const lines = [
    `Brand: ${input.brand || "(not given)"}`,
    `Product: ${input.title}`,
    input.category ? `Category: ${input.category}` : null,
    input.bullets.length ? `AMAZON BULLET POINTS:\n${input.bullets.map((b) => `- ${b}`).join("\n")}` : null,
    input.description ? `AMAZON DESCRIPTION:\n${input.description}` : null,
    input.facts.length ? `PRODUCT FACTS:\n${input.facts.join("\n")}` : null,
    input.notes ? `SELLER NOTES:\n${input.notes}` : null,
    input.instructions.trim() ? `SELLER'S A+ INSTRUCTIONS (follow them, within the rules):\n${input.instructions.trim()}` : null,
    `${content.length} product photo(s) attached, numbered from 0 in the order shown.`,
    "Write the A+ content and Brand Story.",
  ].filter(Boolean);
  content.push({ type: "text", text: lines.join("\n\n") });
  try {
    const r = await client.beta.messages.parse({
      model: MODEL,
      max_tokens: 8000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: SYSTEM,
      output_config: { effort: "medium", format: betaZodOutputFormat(CopySchema) },
      messages: [{ role: "user", content }],
    });
    if (r.stop_reason === "refusal") throw new Error("The AI declined this product. Check the notes and photos, then try again.");
    if (r.stop_reason === "max_tokens") throw new Error("The AI answer was cut off. Try again.");
    if (!r.parsed_output) throw new Error("The AI answer could not be read. Please try again.");
    return r.parsed_output;
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) throw new Error("The AI key is wrong or has been revoked.");
    if (err instanceof Anthropic.RateLimitError) throw new Error("Too many AI requests at once. Wait a minute and try again.");
    if (err instanceof Anthropic.APIError) throw new Error(`AI service error (${err.status}): ${err.message}`.slice(0, 300));
    throw err;
  }
}

const cut = (s: string, n: number) => (s ?? "").trim().slice(0, n);

/** Puts the AI's words into the document, keeping the seller's photo choices and logo. */
export function applyCopy(doc: AplusDoc, c: AplusCopy, photos: string[]): AplusDoc {
  const ph = (n: number) => {
    const i = Math.round(n);
    return i >= 0 && i < photos.length ? photos[i] : null;
  };
  const modules = doc.modules.map((m) => {
    const base = { ...m, image: null };
    switch (m.key) {
      case "hero":
        return { ...base, script: cut(c.hero.script, LIMITS.script), headline: cut(c.hero.headline, LIMITS.headline), tagline: cut(c.hero.tagline, LIMITS.tagline), alt: cut(c.hero.alt, LIMITS.alt), scene: c.hero.scene };
      case "features":
        return {
          ...base, script: cut(c.features.script, LIMITS.script), headline: cut(c.features.headline, LIMITS.headline), tagline: cut(c.features.tagline, LIMITS.tagline), alt: cut(c.features.alt, LIMITS.alt),
          items: Array.from({ length: 4 }, (_, i) => ({ ...m.items[i], title: cut(c.features.items[i]?.title ?? "", LIMITS.itemTitle), icon: c.features.items[i]?.icon ?? "check", text: "" })),
        };
      case "closeups":
        return {
          ...base, headline: cut(c.closeups.headline, LIMITS.headline), alt: cut(c.closeups.alt, LIMITS.alt),
          items: Array.from({ length: 3 }, (_, i) => ({ ...m.items[i], title: cut(c.closeups.items[i]?.title ?? "", LIMITS.itemTitle), text: cut(c.closeups.items[i]?.text ?? "", LIMITS.itemText), photo: m.items[i]?.photo ?? ph(c.closeups.items[i]?.photo_index ?? -1) })),
        };
      case "audience":
        return {
          ...base, script: cut(c.audience.script, LIMITS.script), headline: cut(c.audience.headline, LIMITS.headline), tagline: cut(c.audience.tagline, LIMITS.tagline), alt: cut(c.audience.alt, LIMITS.alt),
          items: Array.from({ length: 3 }, (_, i) => ({ ...m.items[i], title: cut(c.audience.items[i]?.title ?? "", LIMITS.itemTitle), scene: c.audience.items[i]?.scene ?? "", photo: m.items[i]?.photo ?? ph(c.audience.items[i]?.photo_index ?? -1) })),
        };
      case "closing":
        return { ...base, script: cut(c.closing.script, LIMITS.script), headline: cut(c.closing.headline, LIMITS.headline), tagline: cut(c.closing.tagline, LIMITS.tagline), alt: cut(c.closing.alt, LIMITS.alt), scene: c.closing.scene };
    }
  });
  const b = c.brand;
  return {
    ...doc,
    theme: c.theme,
    modules: MODULE_KEYS.map((k) => modules.find((m) => m.key === k)!),
    brand: {
      ...doc.brand,
      title: cut(b.title, LIMITS.bsTitle), description: cut(b.description, LIMITS.bsDescription), about_title: cut(b.about_title, LIMITS.bsTitle),
      slogan: cut(b.slogan, LIMITS.bsSlogan), better_title: cut(b.better_title, LIMITS.bsTitle), better: b.better.slice(0, 5).map((x) => cut(x, LIMITS.betterLine)),
      qa: Array.from({ length: 3 }, (_, i) => ({ q: cut(b.qa[i]?.q ?? "", LIMITS.bsQuestion), a: cut(b.qa[i]?.a ?? "", LIMITS.bsAnswer) })),
      scene: b.scene,
    },
    notes: c.notes,
  };
}
