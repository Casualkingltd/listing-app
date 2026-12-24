import sharp from "sharp";
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { db, UPLOAD_DIR } from "./db";
import { imagePath } from "./images";

// Channel-ready photos, made from your originals with free local processing.
// Each channel has default settings (editable on the Photo settings page).

export type Preset = {
  enabled: boolean; // off = the channel gets your original photos unchanged
  width: number; // canvas size in pixels
  height: number;
  fill: number; // how much of the canvas the product fills, 50-100 (%)
  background: string; // canvas colour, e.g. #ffffff
  trim: boolean; // cut away plain borders around the product first
  whiten: boolean; // turn a plain, even background into the canvas colour
  enhance: boolean; // auto levels (stretch contrast)
  brightness: number; // 1 = unchanged
  saturation: number; // 1 = unchanged
  sharpen: number; // 0 = off, 0.5-2 typical
  quality: number; // JPEG quality 60-100
  maxKb: number; // largest file size allowed
};

export const PHOTO_CHANNELS = [
  { key: "amazon", label: "Amazon", note: "Main image: pure white background, product fills about 85%, at least 1000px for zoom (2000px recommended)." },
  { key: "ebay", label: "eBay", note: "At least 500px on the longest side; 1600px recommended. White background works best." },
  { key: "etsy", label: "Etsy", note: "Landscape 4:3 shows best in search; at least 2000px wide recommended." },
  { key: "tiktok", label: "TikTok Shop", note: "Square, at least 600px; white background for the main image." },
  { key: "other", label: "OnBuy / Temu / other", note: "Square 1600px on white suits most marketplaces." },
] as const;

const BASE: Preset = {
  enabled: true,
  width: 1600,
  height: 1600,
  fill: 90,
  background: "#ffffff",
  trim: true,
  whiten: true,
  enhance: true,
  brightness: 1.03,
  saturation: 1.05,
  sharpen: 1,
  quality: 88,
  maxKb: 4000,
};

export const DEFAULT_PRESETS: Record<string, Preset> = {
  amazon: { ...BASE, width: 2000, height: 2000, fill: 85, quality: 90, maxKb: 9000 },
  ebay: { ...BASE, width: 1600, height: 1600, fill: 90, maxKb: 7000 },
  etsy: { ...BASE, width: 2000, height: 1500, fill: 85, maxKb: 1000 },
  tiktok: { ...BASE, width: 1200, height: 1200, fill: 90, maxKb: 4000 },
  other: { ...BASE },
};

export function getPresets(): Record<string, Preset> {
  const row = db().prepare(`SELECT value FROM settings WHERE key = 'image_presets'`).get() as { value: string } | undefined;
  const saved = row ? (JSON.parse(row.value) as Record<string, Partial<Preset>>) : {};
  return Object.fromEntries(PHOTO_CHANNELS.map((c) => [c.key, { ...DEFAULT_PRESETS[c.key], ...(saved[c.key] ?? {}) }]));
}

export function savePresets(p: Record<string, Preset>) {
  db()
    .prepare(`INSERT INTO settings (key, value) VALUES ('image_presets', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
    .run(JSON.stringify(p));
}

/** Clamps values typed on the settings page to safe ranges. */
export function cleanPreset(p: Partial<Record<keyof Preset, unknown>>, fallback: Preset): Preset {
  const n = (v: unknown, lo: number, hi: number, d: number) => {
    const x = Number(v);
    return Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d;
  };
  const bg = typeof p.background === "string" && /^#[0-9a-f]{6}$/i.test(p.background) ? p.background : fallback.background;
  return {
    enabled: !!p.enabled,
    width: Math.round(n(p.width, 300, 5000, fallback.width)),
    height: Math.round(n(p.height, 300, 5000, fallback.height)),
    fill: n(p.fill, 50, 100, fallback.fill),
    background: bg,
    trim: !!p.trim,
    whiten: !!p.whiten,
    enhance: !!p.enhance,
    brightness: n(p.brightness, 0.7, 1.5, fallback.brightness),
    saturation: n(p.saturation, 0.5, 2, fallback.saturation),
    sharpen: n(p.sharpen, 0, 3, fallback.sharpen),
    quality: Math.round(n(p.quality, 50, 100, fallback.quality)),
    maxKb: Math.round(n(p.maxKb, 100, 20000, fallback.maxKb)),
  };
}

/**
 * Replaces a plain background with the canvas colour: starting from the photo's
 * edges, every connected pixel close to the edge colour is painted over.
 * Works for photos on a plain wall, sheet or studio backdrop; busy backgrounds
 * are left alone (that needs AI background removal).
 */
export async function whitenBackground(input: Buffer, bg: string): Promise<Buffer> {
  const original = input;
  const { data, info } = await sharp(input).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = info;
  const px = (i: number) => [data[i * 3], data[i * 3 + 1], data[i * 3 + 2]];
  // Edge colour = average of the border pixels
  const border: number[] = [];
  for (let x = 0; x < w; x++) border.push(x, (h - 1) * w + x);
  for (let y = 0; y < h; y++) border.push(y * w, y * w + w - 1);
  const avg = [0, 0, 0];
  for (const i of border) px(i).forEach((v, k) => (avg[k] += v));
  avg.forEach((_, k) => (avg[k] /= border.length));
  // If the edges are not one even colour, it is not a plain background: leave it.
  let spread = 0;
  for (const i of border) {
    const c = px(i);
    spread += Math.hypot(c[0] - avg[0], c[1] - avg[1], c[2] - avg[2]);
  }
  if (spread / border.length > 22) return original;
  // Only light, greyish backdrops (wall, sheet, light box). A coloured backdrop may be
  // the same colour family as the product, so it is left alone.
  const lum = 0.299 * avg[0] + 0.587 * avg[1] + 0.114 * avg[2];
  const sat = Math.max(...avg) - Math.min(...avg);
  if (lum < 150 || sat > 40) return original;

  const tol = 38;
  const seen = new Uint8Array(w * h);
  const stack: number[] = border.filter((i) => {
    const c = px(i);
    return Math.hypot(c[0] - avg[0], c[1] - avg[1], c[2] - avg[2]) < tol;
  });
  const [r, g, b] = [1, 3, 5].map((o) => parseInt(bg.slice(o, o + 2), 16));
  while (stack.length) {
    const i = stack.pop()!;
    if (seen[i]) continue;
    seen[i] = 1;
    const c = px(i);
    if (Math.hypot(c[0] - avg[0], c[1] - avg[1], c[2] - avg[2]) >= tol) continue;
    data[i * 3] = r;
    data[i * 3 + 1] = g;
    data[i * 3 + 2] = b;
    const x = i % w;
    if (x > 0) stack.push(i - 1);
    if (x < w - 1) stack.push(i + 1);
    if (i >= w) stack.push(i - w);
    if (i < w * (h - 1)) stack.push(i + w);
  }
  return (await sharp(data, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer()) as Buffer;
}

/**
 * Channel version of a finished design from the Image studio (infographic, lifestyle, size chart...):
 * only made to the channel's size and file limit. Trimming, whitening and padding would spoil the layout.
 */
export async function processDesign(input: Buffer, p: Preset): Promise<Buffer> {
  const flat = await sharp(input).rotate().resize(p.width, p.height, { fit: "contain", background: "#ffffff" }).flatten({ background: "#ffffff" }).png().toBuffer();
  let q = p.quality;
  let out = await sharp(flat).jpeg({ quality: q, mozjpeg: true }).toBuffer();
  while (out.length > p.maxKb * 1024 && q > 50) {
    q -= 6;
    out = await sharp(flat).jpeg({ quality: q, mozjpeg: true }).toBuffer();
  }
  return out;
}

/** An Image studio design (any studio picture but the plain main photo on white). */
export const isStudioDesign = (name: string) => /^gs_[a-z]+_/.test(name) && !name.startsWith("gs_main_");

/** Makes the channel version of one photo. */
export async function processImage(input: Buffer, p: Preset): Promise<Buffer> {
  // Work at a sensible size, upright, without transparency.
  let buf: Buffer = await sharp(input).rotate().resize(2400, 2400, { fit: "inside", withoutEnlargement: true }).flatten({ background: "#ffffff" }).png().toBuffer();

  if (p.enhance) {
    // Gentle auto-levels: gentle blend of a full contrast stretch.
    const stretched = await sharp(buf).normalise({ lower: 1, upper: 99 }).ensureAlpha(0.35).png().toBuffer();
    buf = await sharp(buf).composite([{ input: stretched }]).png().toBuffer();
  }
  if (p.whiten) buf = await whitenBackground(buf, p.background);
  if (p.trim) {
    try {
      const t = await sharp(buf).trim({ background: p.whiten ? p.background : undefined, threshold: 18 }).png().toBuffer({ resolveWithObject: true });
      if (t.info.width > 50 && t.info.height > 50) buf = t.data;
    } catch {
      /* nothing to trim */
    }
  }
  let img = sharp(buf);
  if (p.brightness !== 1 || p.saturation !== 1) img = img.modulate({ brightness: p.brightness, saturation: p.saturation });

  const boxW = Math.round((p.width * p.fill) / 100);
  const boxH = Math.round((p.height * p.fill) / 100);
  const fitted = await img
    .resize(boxW, boxH, { fit: "inside", kernel: "lanczos3" })
    .png()
    .toBuffer({ resolveWithObject: true });
  const left = Math.floor((p.width - fitted.info.width) / 2);
  const top = Math.floor((p.height - fitted.info.height) / 2);

  let flat = await sharp({ create: { width: p.width, height: p.height, channels: 3, background: p.background } })
    .composite([{ input: fitted.data, left, top }])
    .png()
    .toBuffer();
  if (p.sharpen > 0) flat = await sharp(flat).sharpen({ sigma: p.sharpen }).png().toBuffer();

  let q = p.quality;
  let out = await sharp(flat).jpeg({ quality: q, mozjpeg: true }).toBuffer();
  while (out.length > p.maxKb * 1024 && q > 50) {
    q -= 6;
    out = await sharp(flat).jpeg({ quality: q, mozjpeg: true }).toBuffer();
  }
  return out;
}

const presetHash = (p: Preset) => crypto.createHash("sha1").update(JSON.stringify(p)).digest("hex").slice(0, 10);

/** Returns the channel version from the cache, making it if needed. */
export async function channelImage(channel: string, name: string): Promise<Buffer> {
  if (channel === "onbuy") return onbuyImage(name);
  const p = getPresets()[channel.startsWith("c_") ? "other" : channel];
  if (!p) throw new Error("Unknown channel");
  const safe = path.basename(name);
  // Original photo when the channel's processing is off, or the product is set to keep originals.
  const owner = db().prepare(`SELECT photo_mode FROM products WHERE images LIKE ? LIMIT 1`).get(`%"${safe}"%`) as { photo_mode: string } | undefined;
  if (!p.enabled || owner?.photo_mode === "original") return fs.readFile(imagePath(safe));
  const dir = path.join(UPLOAD_DIR, "channel", channel);
  const file = path.join(dir, `${presetHash(p)}-${safe}`);
  try {
    return await fs.readFile(file);
  } catch {
    const src = await fs.readFile(imagePath(safe));
    const out = isStudioDesign(safe) ? await processDesign(src, p) : await processImage(src, p);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(file, out);
    return out;
  }
}

/** OnBuy refuses photos under 500 or over 1000 pixels, and WebP: the shared "other" photo, as a 1000px square JPEG (named photo.webp.jpg). */
async function onbuyImage(name: string): Promise<Buffer> {
  const src = await channelImage("other", name.replace(/\.jpg$/, ""));
  return sharp(src).rotate().resize(1000, 1000, { fit: "contain", background: "#ffffff" }).flatten({ background: "#ffffff" }).jpeg({ quality: 88 }).toBuffer();
}

/** Public web address of a channel photo (used in exports). */
export function channelImageUrl(base: string, channel: string, name: string) {
  return `${base}/files/${channel}/${name}`;
}
