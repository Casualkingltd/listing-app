import crypto from "node:crypto";
import { brandLogo, drawBrand, drawModule } from "./render";
import { geminiImage, geminiReady } from "./gemini";
import { FAITHFUL_RULES } from "../imageCheck";
import { houseStyle } from "../studio";
import { MODULE_INFO, type AplusDoc, type BrandStory, type Engine, type Module, type Theme } from "./types";

// Makes the A+ pictures with the chosen maker: Gemini designs each whole banner (layout,
// lettering, scene) from the product photos and the approved words; the templates draw them
// in ListFlow. Gemini only remakes a banner whose words, photos, colours or notes changed.

export const engineOf = (doc: AplusDoc): Engine => doc.engine ?? (geminiReady() ? "gemini" : "templates");

const hex = (c: string, fallback: string) => (/^#[0-9a-f]{6}$/i.test(c) ? c : fallback);
const q = (s: string) => `"${s.replace(/"/g, "'")}"`;

const COMMON = (t: Theme, style: string, brand: string) => `You are a senior Amazon A+ content designer. Design ONE finished A+ "Product description" banner for an Amazon UK listing${brand ? ` of the brand ${brand}` : ""}.

Format: a landscape banner. It will be cut to 970 x 600 pixels (1.62 : 1), so keep every word and the product at least 8% away from the top and bottom edges and 5% from the left and right edges.
Look: modern, premium, bright and clean, like the A+ banners of top Amazon brands. Colours: main ${t.primary}, second ${t.secondary} (use them together in smooth gradients), highlight ${t.accent}. Smooth curved wave shapes, soft shadows, lots of breathing room.
Lettering: a big, heavy, rounded sans-serif headline in CAPITAL letters (two colours where it fits), an elegant handwritten script line just above it, and the tagline in a rounded coloured bar. Spell every word EXACTLY as given below, in UK English, and write NO other words, numbers, prices, ratings, badges, logos, watermarks, URLs or Amazon branding.
Phones: most buyers see this at 375 px wide, so the smallest lettering must be at least 1/18 of the banner height, with strong contrast; never put lettering over a busy part of a photo.
The product: the attached photos show the real product. Show THIS exact product with the same shape, colour, pattern, fabric, stitching and parts. Do not change it, add features, add brand names or show other products. People and rooms must look real, natural and happy, in a bright UK home. Show every person whole from the shoulders up at least: the full head and face inside the frame with space above, never cut off at the edge.

${FAITHFUL_RULES}

The seller's house style (from their Image studio instructions; use it for the look, colours, lettering and the product's presentation, but follow the banner layout below and never add flags, shipping or delivery badges, ribbons or seals, which Amazon does not allow in A+):
${houseStyle()}${style.trim() ? `\nThe seller's design notes (follow them where they do not break the rules above): ${style.trim()}` : ""}`;

function layout(m: Module): string {
  const it = m.items;
  switch (m.key) {
    case "hero":
      return `Banner: HEADER.
Left 45%: script line ${q(m.script)}, headline ${q(m.headline.toUpperCase())}, tagline bar ${q(m.tagline)}. Light background with soft diagonal light shapes and a ${"curved colour wave"} at the bottom left.
Right 55%: a large photo of the product ${m.scene ? `in this scene: ${m.scene}` : "in a bright, styled room"}, framed by a sweeping curved edge.`;
    case "features":
      return `Banner: FEATURE ICONS.
Gradient background in the main and second colours with a white wave along the top.
Top half: a row of four white hexagon badges, evenly spaced, each holding a simple outlined icon in the brand colours, with a short white label under it:
${it.map((x, i) => `${i + 1}. label ${q(x.title)}, icon of ${x.icon}`).join("\n")}
Bottom half, centred: script line ${q(m.script)}, headline ${q(m.headline.toUpperCase())} in white, and the tagline ${q(m.tagline)} in a white bar with coloured lettering.`;
    case "closeups":
      return `Banner: FEATURES CLOSE-UP.
White and very light grey background.${m.headline ? ` Small headline at the top right: ${q(m.headline.toUpperCase())}.` : ""}
Left half: the whole product, large and clear.
Right half: three rows. Each row has a circular close-up photo of a real detail of this product with a gradient ring, then a bold title in the main colour and one short line of dark text:
${it.map((x, i) => `${i + 1}. title ${q(x.title.toUpperCase())}, line ${q(x.text)}`).join("\n")}`;
    case "audience":
      return `Banner: WHO IT IS FOR.
Vertical gradient background in the main and second colours, with a white wave along the top.
Top, centred: script line ${q(m.script)}, headline ${q(m.headline.toUpperCase())} in white, tagline ${q(m.tagline)} in a white bar with coloured lettering.
Below: three arch-shaped photo panels side by side, each with a white strip underneath holding its label in the main colour:
${it.map((x, i) => `${i + 1}. label ${q(x.title)}: ${x.scene || `the product in use by ${x.title}`}`).join("\n")}`;
    case "closing":
      return `Banner: CLOSING LIFESTYLE.
Top 40%: gradient band in the second and main colours with, centred, script line ${q(m.script)}, headline ${q(m.headline.toUpperCase())} in white, and tagline ${q(m.tagline)} in a white bar with coloured lettering.
Bottom 60%: a full-width lifestyle photo ${m.scene ? `of this scene: ${m.scene}` : "of the product in use at home"}, with a soft wavy top edge.`;
  }
}

const sigOf = (...parts: unknown[]) => crypto.createHash("sha1").update(JSON.stringify(parts)).digest("hex").slice(0, 16);

/** Photos Gemini gets as references: the banner's own choices first, then the main product photos. */
function refsFor(m: Module, photos: string[]) {
  return [...new Set([m.photo, ...m.items.map((i) => i.photo), ...photos.slice(0, 3)].filter((x): x is string => !!x))].slice(0, 5);
}

async function geminiModule(m: Module, t: Theme, photos: string[], style: string, brand: string) {
  return geminiImage(`${COMMON(t, style, brand)}\n\n${layout(m)}`, refsFor(m, photos), 970, 600, "3:2", `an Amazon A+ banner (${m.key})`);
}

async function geminiBrand(b: BrandStory, t: Theme, photos: string[], style: string, brand: string): Promise<BrandStory["images"]> {
  const refs = [...new Set([b.photo, ...photos.slice(0, 3)].filter((x): x is string => !!x))];
  const scene = b.scene || "the product in a bright, calm, styled UK home";
  const bg = (shape: string) => `You design the background picture of an Amazon "From the brand" Brand Story${brand ? ` for ${brand}` : ""}. ${shape}
A photo of ${scene}, showing THIS exact product from the attached photos (same colour, shape and details).
${FAITHFUL_RULES} Natural light, premium and calm, colours that sit well with ${t.primary} and ${t.secondary}.
Amazon places the logo and text over the LEFT third: keep the left third soft and simple (plain wall, sky or soft gradient in ${t.primary}), with the product and any people on the right.
Compose the scene so it reads as a complete photo: if a person wears or uses the product, show them whole and natural (sitting or relaxing, full head and face visible with space above the head, never cropped at the top or side), centred in the right two thirds.
NO lettering, words, logos or watermarks anywhere.${style.trim() ? `\nSeller's notes: ${style.trim()}` : ""}`;
  const desktop = await geminiImage(bg("Very wide banner (1464 x 625 px)."), refs, 1464, 625, "21:9", "an Amazon Brand Story background photo");
  const mobile = await geminiImage(bg("Tall phone picture (463 x 625 px); keep the top third soft and simple instead of the left."), refs, 926, 1250, "3:4", "an Amazon Brand Story phone background photo");
  const better = await geminiImage(
    `Design a clean Amazon Brand Story card (portrait, 362 x 453 px, shown small on phones, so use very large lettering).
White card with rounded corners on a very light background and a thin gradient bar in ${t.primary} and ${t.secondary} at the top.
Title in heavy capitals in ${t.primary}: ${q((b.better_title || "What makes us better").toUpperCase())}.
Then one row per fact, each with a round ${t.primary} badge holding a white tick, and the fact in bold dark lettering:
${b.better.filter((x) => x.trim()).map((x, i) => `${i + 1}. ${q(x)}`).join("\n")}
Spell the words exactly as given and write nothing else. No photos, no logos.`,
    [],
    724,
    906,
    "4:5",
  );
  const logo = await brandLogo(b);
  return { desktop, mobile, better, logo };
}

/**
 * Makes the pictures for every switched-on banner (and the Brand Story when on).
 * With Gemini, only what changed is remade, unless its key is in `force`.
 */
export async function makePictures(doc: AplusDoc, photos: string[], brand: string, force: Set<string> = new Set(), onStep?: (d: AplusDoc) => void): Promise<AplusDoc> {
  const engine = engineOf(doc);
  const t: Theme = { primary: hex(doc.theme.primary, "#5b2bbf"), secondary: hex(doc.theme.secondary, "#1f4fb4"), accent: hex(doc.theme.accent, "#f5b800") };
  let cur: AplusDoc = { ...doc, theme: t };
  const failed: string[] = [];
  for (const m of doc.modules) {
    if (!m.on) continue;
    const sig = sigOf(engine, { ...m, image: null, sig: null, problem: undefined }, t, doc.style);
    if (engine === "gemini" && m.image && m.sig === sig && !force.has(m.key)) continue;
    // One banner failing does not stop the others: its problem is kept on it and shown on its card.
    try {
      const image = engine === "gemini" ? await geminiModule(m, t, photos, doc.style, brand) : await drawModule(m, t, photos);
      cur = { ...cur, modules: cur.modules.map((x) => (x.key === m.key ? { ...x, image, sig, problem: null } : x)) };
    } catch (e) {
      const problem = e instanceof Error ? e.message : String(e);
      cur = { ...cur, modules: cur.modules.map((x) => (x.key === m.key ? { ...x, problem } : x)) };
      failed.push(`${MODULE_INFO[m.key].label}: ${problem}`);
    }
    onStep?.(cur);
  }
  const b = doc.brand;
  if (b.on) {
    const sig = sigOf(engine, { ...b, images: null, sig: null, problem: undefined }, t, doc.style);
    if (engine !== "gemini" || !b.images.desktop || b.sig !== sig || force.has("brand")) {
      try {
        const images = engine === "gemini" ? await geminiBrand(b, t, photos, doc.style, brand) : await drawBrand(b, t, photos);
        cur = { ...cur, brand: { ...cur.brand, images, sig, problem: null } };
      } catch (e) {
        const problem = e instanceof Error ? e.message : String(e);
        cur = { ...cur, brand: { ...cur.brand, problem } };
        failed.push(`Brand Story: ${problem}`);
      }
      onStep?.(cur);
    }
  }
  if (failed.length) throw new PicturesError(cur, failed);
  return cur;
}

/** Some pictures could not be made: carries the document with the ones that did work. */
export class PicturesError extends Error {
  constructor(public doc: AplusDoc, public failed: string[]) {
    super(`${failed.length === 1 ? "This picture was" : "These pictures were"} not made: ${failed.join(" | ")}`);
  }
}

export type Unfinished = { id: string; label: string; why: string; bad: boolean };

/** What is not finished yet on the saved A+ document, in page order, for the page to highlight. */
export function unfinished(doc: AplusDoc): Unfinished[] {
  const engine = engineOf(doc);
  const t: Theme = { primary: hex(doc.theme.primary, "#5b2bbf"), secondary: hex(doc.theme.secondary, "#1f4fb4"), accent: hex(doc.theme.accent, "#f5b800") };
  const out: Unfinished[] = [];
  if (!doc.modules.some((m) => m.headline)) out.push({ id: "write", label: "1. Write it with AI", why: "Not written yet.", bad: false });
  for (const m of doc.modules) {
    if (!m.on) continue;
    const label = MODULE_INFO[m.key].label;
    const id = `m-${m.key}`;
    if (m.problem) out.push({ id, label, why: `The picture could not be made: ${m.problem}`, bad: true });
    else if (!m.image) out.push({ id, label, why: "No picture yet.", bad: false });
    else if (m.sig && m.sig !== sigOf(engine, { ...m, image: null, sig: null, problem: undefined }, t, doc.style)) out.push({ id, label, why: "Changed since the picture was made: press Save all changes.", bad: false });
  }
  const b = doc.brand;
  if (b.on) {
    if (!b.logo) out.push({ id: "brand", label: "Brand Story", why: "Upload your brand logo (Amazon needs it).", bad: false });
    if (b.problem) out.push({ id: "brand", label: "Brand Story", why: `The pictures could not be made: ${b.problem}`, bad: true });
    else if (!b.images.desktop) out.push({ id: "brand", label: "Brand Story", why: "No pictures yet.", bad: false });
    else if (b.sig && b.sig !== sigOf(engine, { ...b, images: null, sig: null, problem: undefined }, t, doc.style)) out.push({ id: "brand", label: "Brand Story", why: "Changed since the pictures were made: press Save all changes.", bad: false });
  }
  return out;
}
