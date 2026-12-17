import Anthropic from "@anthropic-ai/sdk";
import sharp from "sharp";
import { aiKeyInfo } from "./aiKey";
import { imageForAi } from "./images";
import { extractJson } from "./ai";

// Checks a picture Gemini made against the real product photos, the way a careful seller would:
// the same product, the same length and proportions (shorts not made shorter, sleeves not cropped),
// the same colours, print, parts and count. Used by the Image studio and the A+ banners; a picture
// that fails is made again once with the problems spelled out.

const MODEL = () => process.env.AI_CHECK_MODEL || process.env.AI_MODEL || "claude-opus-5-5";

export type Check = { ok: boolean; problems: string[] };

/** Whether pictures are checked (Settings → Image studio; on by default when there is a Claude key). */
export const checkReady = () => !!aiKeyInfo().key;

/** The exact rules that keep Gemini faithful to the reference photos (added to every picture's prompt). */
export const FAITHFUL_RULES = `PRODUCT ACCURACY (most important of all)
- Copy the product from the attached reference photos exactly, as if photographed again: the same garment or item length, the same proportions and silhouette, the same width, the same fit, the same number of pieces.
- Keep every length exactly as in the reference: shorts stay the same length (never shorter or longer), sleeves, legs, hems, straps, hoods and handles keep their exact length and position. Measure them against the body or the product's width in the reference and keep that ratio.
- Keep the exact colours and shades, print, pattern placement, logos, labels, stitching, seams, pockets, zips, buttons, drawstrings, cuffs, waistbands and trims. Do not add, remove, move or restyle any of them.
- On a person, the product sits on the body exactly as in the reference (the same rise, the same hem height on the leg or arm). Pick a person whose size suits the product rather than changing the product to suit the person.
- If something is not visible in the references, keep it plain and simple rather than inventing it.`;

/** Compares one made picture with the reference photos. Never throws: on any trouble it lets the picture through. */
export async function checkAgainstRefs(made: Buffer, refs: string[], what: string): Promise<Check> {
  const key = aiKeyInfo().key;
  if (!key || !refs.length) return { ok: true, problems: [] };
  try {
    const client = new Anthropic({ apiKey: key });
    const content: Anthropic.ContentBlockParam[] = [];
    for (const r of refs.slice(0, 3)) {
      try {
        content.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: await imageForAi(r) } });
      } catch {
        /* photo removed */
      }
    }
    if (!content.length) return { ok: true, problems: [] };
    const small = await sharp(made).resize(1400, 1400, { fit: "inside" }).jpeg({ quality: 85 }).toBuffer();
    content.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: small.toString("base64") } });
    content.push({
      type: "text",
      text: `The first ${content.length - 1} image(s) are reference photos of the real product (some may be screenshots or size charts). The LAST image is a marketplace picture an image AI made of it: ${what}.
Check only whether the product in the last image is faithful to the real product. Look closely at:
- length and proportions (e.g. shorts made shorter or longer, sleeves or legs cropped, a different fit or silhouette, wrong width)
- colours, shades, print and pattern
- parts and details (pockets, zips, logos, labels, stitching, trims, number of pieces or colourways)
- any product text or words spelled wrongly on the picture.
Ignore the background, the setting, people, props, layout and the lettering's style. Small lighting differences are fine.
Answer with JSON only: {"ok": true|false, "problems": ["short, exact description of each real difference, e.g. 'shorts end mid-thigh; in the reference they end just above the knee'"]}. ok is false only for a difference a buyer would notice.`,
    });
    const res = await client.messages.create({ model: MODEL(), max_tokens: 800, messages: [{ role: "user", content }] });
    const text = res.content.map((b) => (b.type === "text" ? b.text : "")).join("");
    const j = extractJson(text) as { ok?: boolean; problems?: unknown };
    const problems = Array.isArray(j?.problems) ? j.problems.map(String).filter(Boolean).slice(0, 6) : [];
    return { ok: j?.ok !== false || !problems.length, problems };
  } catch {
    return { ok: true, problems: [] };
  }
}

/** The extra prompt for the second try. */
export const fixNote = (problems: string[]) =>
  `YOUR LAST ATTEMPT WAS WRONG. A reviewer compared it with the reference photos and found:\n${problems.map((p) => `- ${p}`).join("\n")}\nFix every one of these. Match the reference photos exactly.`;
