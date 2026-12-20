import sharp from "sharp";
import { db } from "../db";
import { decrypt, encrypt } from "../secrets";
import { imagePath, saveImage } from "../images";

// Optional lifestyle pictures for A+ (a family on the bed, the product in a styled room) made by
// an image AI from the product's own photo, so the product itself stays the same.
// Uses OpenAI's image edit API: OPENAI_API_KEY in Railway, or the key typed on Settings → AI keys.

const KEY = "image_ai_key";
const MODEL = () => process.env.OPENAI_IMAGE_MODEL || "gpt-image-2";

function stored(): string {
  const row = db().prepare(`SELECT value FROM settings WHERE key = ?`).get(KEY) as { value: string } | undefined;
  try {
    return decrypt<{ key: string }>(row?.value)?.key?.trim() ?? "";
  } catch {
    return "";
  }
}

export function imageAiInfo(): { key: string; from: "app" | "railway" | null } {
  const s = stored();
  if (s) return { key: s, from: "app" };
  const env = (process.env.OPENAI_API_KEY ?? "").trim();
  return env ? { key: env, from: "railway" } : { key: "", from: null };
}

export const imageAiReady = () => !!imageAiInfo().key;

export function saveImageAiKey(key: string) {
  if (!key.trim()) {
    db().prepare(`DELETE FROM settings WHERE key = ?`).run(KEY);
    return;
  }
  db()
    .prepare(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
    .run(KEY, encrypt({ key: key.trim() }));
}

const RULES =
  "Photorealistic lifestyle photograph for an Amazon product page. Keep the product from the reference photo exactly as it is: same shape, colour, pattern, fabric and details; do not add logos or change it. Natural daylight, a tidy, bright UK home, real-looking people where the scene has people, happy and relaxed. No text, no words, no watermarks, no logos, no frames, no collage.";

/** Makes one lifestyle picture from the product photo. wide = 3:2 landscape, else portrait 2:3. Returns the saved file name. */
export async function makeScene(productPhoto: string, scene: string, shape: "wide" | "tall" | "square" = "wide"): Promise<string> {
  const key = imageAiInfo().key;
  if (!key) throw new Error("Add an image AI key on Settings → AI keys first.");
  const src = await sharp(imagePath(productPhoto)).rotate().resize(1536, 1536, { fit: "inside", withoutEnlargement: true }).png().toBuffer();
  const form = new FormData();
  form.append("model", MODEL());
  form.append("prompt", `${RULES}\nScene: ${scene}`);
  form.append("image", new Blob([new Uint8Array(src)], { type: "image/png" }), "product.png");
  form.append("size", shape === "wide" ? "1536x1024" : shape === "tall" ? "1024x1536" : "1024x1024");
  form.append("quality", "high");
  form.append("output_format", "jpeg");
  form.append("n", "1");
  const res = await fetch("https://api.openai.com/v1/images/edits", {
    method: "POST",
    headers: { authorization: `Bearer ${key}` },
    body: form,
    signal: AbortSignal.timeout(240_000),
  });
  const body = (await res.json().catch(() => null)) as { data?: { b64_json?: string }[]; error?: { message?: string } } | null;
  if (!res.ok) {
    const m = body?.error?.message || res.statusText;
    if (res.status === 401) throw new Error("The image AI key was not accepted. Check it on Settings → AI keys.");
    if (/billing|quota|credit/i.test(m)) throw new Error("The image AI account has no credit left.");
    throw new Error(`Image AI error (${res.status}): ${m}`.slice(0, 300));
  }
  const b64 = body?.data?.[0]?.b64_json;
  if (!b64) throw new Error("The image AI sent no picture back. Try again.");
  const name = await saveImage(Buffer.from(b64, "base64"));
  if (!name) throw new Error("The picture from the image AI could not be read.");
  return name;
}
