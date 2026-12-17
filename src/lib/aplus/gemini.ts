import sharp from "sharp";
import { db } from "../db";
import { decrypt, encrypt } from "../secrets";
import { imagePath, saveImage } from "../images";

// Google Gemini image models ("Nano Banana") design whole A+ banners: the layout, the
// lettering and the scene, from the product's own photos and the words the seller approved.
// Key: GEMINI_API_KEY in Railway, or typed on Settings → AI key (stored encrypted).

const KEY = "gemini_key";
const API = "https://generativelanguage.googleapis.com/v1beta/models";

/** Best for lettering first; the next ones are tried if Google does not offer it to this key. */
const models = () => [process.env.GEMINI_IMAGE_MODEL, "gemini-3-pro-image", "gemini-3-pro-image-preview", "gemini-3.1-flash-image", "gemini-2.5-flash-image"].filter((m): m is string => !!m);

function stored(): string {
  const row = db().prepare(`SELECT value FROM settings WHERE key = ?`).get(KEY) as { value: string } | undefined;
  try {
    return decrypt<{ key: string }>(row?.value)?.key?.trim() ?? "";
  } catch {
    return "";
  }
}

export function geminiInfo(): { key: string; from: "app" | "railway" | null } {
  const s = stored();
  if (s) return { key: s, from: "app" };
  const env = (process.env.GEMINI_API_KEY ?? process.env.GOOGLE_API_KEY ?? "").trim();
  return env ? { key: env, from: "railway" } : { key: "", from: null };
}

export const geminiReady = () => !!geminiInfo().key;

export function saveGeminiKey(key: string) {
  if (!key.trim()) {
    db().prepare(`DELETE FROM settings WHERE key = ?`).run(KEY);
    return;
  }
  db()
    .prepare(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
    .run(KEY, encrypt({ key: key.trim() }));
}

/** A cheap call that proves the key works. */
export async function testGeminiKey(key = geminiInfo().key) {
  const res = await fetch(`${API}?pageSize=1`, { headers: { "x-goog-api-key": key }, signal: AbortSignal.timeout(20_000) });
  if (res.status === 400 || res.status === 401 || res.status === 403) throw new Error("Google did not accept this key. Copy it again from aistudio.google.com → Get API key.");
  if (!res.ok) throw new Error(`Google answered ${res.status}.`);
}

const working = ((globalThis as unknown as { __geminiModel?: { model?: string } }).__geminiModel ??= {});

type Ratio = "3:2" | "21:9" | "3:4" | "4:5" | "1:1";
type Part = { text?: string; inlineData?: { mimeType: string; data: string }; inline_data?: { mime_type: string; data: string }; thought?: boolean };

async function refImage(name: string) {
  const buf = await sharp(imagePath(name)).rotate().resize(1536, 1536, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer();
  return { inlineData: { mimeType: "image/jpeg", data: buf.toString("base64") } };
}

async function call(model: string, key: string, parts: unknown[], ratio: Ratio, withConfig: boolean) {
  const body = {
    contents: [{ role: "user", parts }],
    generationConfig: {
      responseModalities: ["TEXT", "IMAGE"],
      ...(withConfig ? { imageConfig: { aspectRatio: ratio, imageSize: "2K" } } : {}),
    },
  };
  const res = await fetch(`${API}/${model}:generateContent`, {
    method: "POST",
    headers: { "x-goog-api-key": key, "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(300_000),
  });
  const json = (await res.json().catch(() => null)) as {
    candidates?: { content?: { parts?: Part[] }; finishReason?: string }[];
    promptFeedback?: { blockReason?: string };
    error?: { message?: string; status?: string };
  } | null;
  return { status: res.status, json };
}

/**
 * Makes one picture from a prompt and reference photos. Returns the saved file, cut to exactly w x h
 * (Gemini makes the nearest standard shape; the prompt keeps lettering away from the edges).
 */
export async function geminiImage(prompt: string, refs: string[], w: number, h: number, ratio: Ratio): Promise<string> {
  const key = geminiInfo().key;
  if (!key) throw new Error("Add a Gemini key on Settings → AI key first.");
  const parts: unknown[] = [];
  for (const r of refs.slice(0, 6)) {
    try {
      parts.push(await refImage(r));
    } catch {
      // photo removed
    }
  }
  parts.push({ text: prompt });

  let last = "";
  // The model that worked last time goes first, so a missing one is not asked again for every picture.
  const order = [...new Set([...(working.model ? [working.model] : []), ...models()])];
  for (const model of order) {
    let r = await call(model, key, parts, ratio, true);
    // An older field layout: try once more without the picture size settings.
    if (r.status === 400 && /imageConfig|image_config|Unknown name|imageSize/i.test(r.json?.error?.message ?? "")) r = await call(model, key, parts, ratio, false);
    if (r.status === 404 || (r.status === 400 && /not found|not supported|is not available/i.test(r.json?.error?.message ?? ""))) {
      last = r.json?.error?.message ?? `model ${model} not available`;
      continue;
    }
    if (r.status === 401 || r.status === 403) throw new Error("Google did not accept the Gemini key. Check it on Settings → AI key.");
    if (r.status === 429) throw new Error("Gemini is busy or the key's limit is reached. Wait a minute and try again (check billing in Google AI Studio).");
    if (r.status >= 400) throw new Error(`Gemini error (${r.status}): ${r.json?.error?.message ?? "no details"}`.slice(0, 300));
    if (r.json?.promptFeedback?.blockReason) throw new Error(`Gemini refused this picture (${r.json.promptFeedback.blockReason}). Change the words or the scene and try again.`);
    const out = (r.json?.candidates?.[0]?.content?.parts ?? []).filter((p) => !p.thought);
    const img = [...out].reverse().find((p) => p.inlineData?.data || p.inline_data?.data);
    const data = img?.inlineData?.data ?? img?.inline_data?.data;
    if (!data) {
      last = out.map((p) => p.text).filter(Boolean).join(" ").slice(0, 200) || `no picture (${r.json?.candidates?.[0]?.finishReason ?? "unknown"})`;
      throw new Error(`Gemini sent no picture back: ${last}`);
    }
    const raw = Buffer.from(data, "base64");
    const meta = await sharp(raw).metadata();
    // When Gemini's shape differs from Amazon's, cut around what matters (faces, the product), not
    // simply the middle, so heads and lettering are not cut off.
    const off = meta.width && meta.height ? Math.abs(meta.width / meta.height - w / h) / (w / h) : 0;
    const fitted = await sharp(raw).resize(w, h, { fit: "cover", position: off > 0.04 ? sharp.strategy.attention : "centre" }).jpeg({ quality: 92, chromaSubsampling: "4:4:4" }).toBuffer();
    const name = await saveImage(fitted);
    if (!name) throw new Error("The picture from Gemini could not be read.");
    working.model = model;
    return name;
  }
  throw new Error(`No Gemini image model is available to this key (${last}). Set GEMINI_IMAGE_MODEL in Railway to one your key can use.`);
}
