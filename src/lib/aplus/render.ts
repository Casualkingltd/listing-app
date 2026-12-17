import sharp, { type OverlayOptions, type Sharp } from "sharp";
import path from "node:path";
import fs from "node:fs/promises";
import crypto from "node:crypto";
import { UPLOAD_DIR } from "../db";
import { imagePath } from "../images";
import { ICON_SVG } from "./icons";
import type { AplusDoc, BrandStory, Icon, Module, Theme } from "./types";

// Draws the A+ pictures in the style of the seller's example: big two-tone headline, a script
// line, a gradient "pill" tagline, curved colour shapes and the product's own photos.
// Every picture is drawn at Amazon's size (970 x 600 for the banners) with text no smaller
// than 26 px, so it still reads at phone width (about 375 px, where 26 px shows as 10 px).

export const W = 970;
export const H = 600;

const FONT_DIR = path.join(process.cwd(), "assets/fonts");
const FONTS = {
  heavy: { file: "Poppins-ExtraBold.ttf", name: "Poppins ExtraBold" },
  bold: { file: "Poppins-Bold.ttf", name: "Poppins Bold" },
  medium: { file: "Poppins-Medium.ttf", name: "Poppins Medium" },
  script: { file: "GreatVibes-Regular.ttf", name: "Great Vibes" },
} as const;
type Font = keyof typeof FONTS;

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const hex = (c: string, fallback: string) => (/^#[0-9a-f]{6}$/i.test(c) ? c : fallback);

type Txt = { input: Buffer; width: number; height: number };

async function text(markup: string, font: Font, size: number, color: string, width: number, align: "left" | "centre" | "right" = "left", spacing = 0): Promise<Txt> {
  const f = FONTS[font];
  const buf = await sharp({
    text: {
      text: `<span foreground="${color}">${markup}</span>`,
      font: `${f.name} ${size}`,
      fontfile: path.join(FONT_DIR, f.file),
      width,
      dpi: 72,
      rgba: true,
      align,
      spacing,
    },
  })
    .png()
    .toBuffer();
  const m = await sharp(buf).metadata();
  return { input: buf, width: m.width ?? width, height: m.height ?? size };
}

/** Largest size from max down to min at which the text fits the box (wrapping inside width). */
async function fitText(markup: string, font: Font, max: number, min: number, color: string, width: number, maxH: number, align: "left" | "centre" | "right" = "left", spacing = 0) {
  let t = await text(markup, font, max, color, width, align, spacing);
  for (let s = max - 4; s >= min && (t.height > maxH || t.width > width); s -= 4) t = await text(markup, font, s, color, width, align, spacing);
  return t;
}

const svg = (w: number, h: number, body: string) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`);

const grad = (id: string, a: string, b: string, vertical = false) =>
  `<linearGradient id="${id}" x1="0" y1="0" x2="${vertical ? 0 : 1}" y2="${vertical ? 1 : 0.35}"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`;

/** The photo cut to fill w x h. zoom > 1 takes a closer crop around the focus point (0..1). */
async function photo(name: string | null, w: number, h: number, opts: { zoom?: number; fx?: number; fy?: number; contain?: boolean } = {}): Promise<Buffer> {
  if (!name) return sharp({ create: { width: w, height: h, channels: 3, background: "#e9ecf2" } }).png().toBuffer();
  try {
    const src = sharp(imagePath(name)).rotate();
    if (opts.contain) return await src.resize(w, h, { fit: "contain", background: "#ffffff" }).flatten({ background: "#ffffff" }).png().toBuffer();
    const zoom = Math.max(1, opts.zoom ?? 1);
    if (zoom === 1) return await src.resize(w, h, { fit: "cover", position: sharp.strategy.attention }).png().toBuffer();
    const meta = await sharp(imagePath(name)).rotate().metadata();
    const iw = meta.autoOrient?.width ?? meta.width ?? w;
    const ih = meta.autoOrient?.height ?? meta.height ?? h;
    // Largest w:h box inside the photo, shrunk by the zoom, centred on the focus point.
    let cw = iw;
    let ch = Math.round((iw * h) / w);
    if (ch > ih) {
      ch = ih;
      cw = Math.round((ih * w) / h);
    }
    cw = Math.max(8, Math.round(cw / zoom));
    ch = Math.max(8, Math.round(ch / zoom));
    const left = Math.min(iw - cw, Math.max(0, Math.round((opts.fx ?? 0.5) * iw - cw / 2)));
    const top = Math.min(ih - ch, Math.max(0, Math.round((opts.fy ?? 0.5) * ih - ch / 2)));
    return await src.extract({ left, top, width: cw, height: ch }).resize(w, h).png().toBuffer();
  } catch {
    return sharp({ create: { width: w, height: h, channels: 3, background: "#e9ecf2" } }).png().toBuffer();
  }
}

/** A picture cut to a shape (an SVG path or element drawn in white on w x h). */
async function masked(img: Buffer, w: number, h: number, shape: string): Promise<Buffer> {
  return sharp(img)
    .resize(w, h)
    .ensureAlpha()
    .composite([{ input: svg(w, h, shape), blend: "dest-in" }])
    .png()
    .toBuffer();
}

/** Gradient pill with white text: the example's "Keeps your duvet clean" bar. */
async function pill(label: string, t: Theme, maxW: number, size = 28, invert = false): Promise<Txt> {
  const tx = await fitText(esc(label), "medium", size, 22, invert ? t.primary : "#ffffff", maxW - 44, size * 1.6);
  const w = Math.min(maxW, tx.width + 44);
  const h = tx.height + 18;
  const bg = invert
    ? `<rect width="${w}" height="${h}" rx="6" fill="#ffffff"/>`
    : `<defs>${grad("p", t.secondary, t.primary)}</defs><rect width="${w}" height="${h}" rx="6" fill="url(#p)"/>`;
  const buf = await sharp(svg(w, h, bg)).composite([{ input: tx.input, left: Math.round((w - tx.width) / 2), top: 9 }]).png().toBuffer();
  return { input: buf, width: w, height: h };
}

/** Headline in two colours: the first half of the words in one, the rest in the other. */
function twoTone(headline: string, a: string, b: string) {
  const words = headline.trim().toUpperCase().split(/\s+/).filter(Boolean);
  if (words.length < 2) return `<b>${esc(words.join(" "))}</b>`;
  const cut = Math.ceil(words.length / 2);
  return `<span foreground="${a}">${esc(words.slice(0, cut).join(" "))}</span> <span foreground="${b}">${esc(words.slice(cut).join(" "))}</span>`;
}

async function save(img: Sharp, w: number, h: number): Promise<string> {
  // Amazon takes JPEG up to 2 MB; flatten so no transparency is left.
  const out = await img.flatten({ background: "#ffffff" }).resize(w, h).jpeg({ quality: 90, chromaSubsampling: "4:4:4" }).toBuffer();
  const name = `aplus-${Date.now()}-${crypto.randomBytes(5).toString("hex")}.jpg`;
  await fs.mkdir(UPLOAD_DIR, { recursive: true });
  await fs.writeFile(path.join(UPLOAD_DIR, name), out);
  return name;
}

const canvas = (w: number, h: number, bg: Buffer) => sharp(bg).resize(w, h);

/** Photos to fall back on, in order, when a panel has none of its own. */
const pick = (list: string[], i: number) => (list.length ? list[i % list.length] : null);

// ---------- The five banners ----------

async function hero(m: Module, t: Theme, photos: string[]) {
  const bg = svg(W, H, `<defs>${grad("bg", "#ffffff", "#e9edf5", true)}${grad("sw", t.secondary, t.primary)}</defs>
    <rect width="${W}" height="${H}" fill="url(#bg)"/>
    <polygon points="0,0 380,0 120,600 0,600" fill="#ffffff" opacity=".55"/>
    <polygon points="260,0 520,0 300,600 140,600" fill="#f4f6fb" opacity=".7"/>
    <path d="M0 470 C 160 610 360 560 520 600 L0 600 Z" fill="url(#sw)" opacity=".95"/>`);
  const pic = await photo(m.photo ?? pick(photos, 0), 520, H);
  const shaped = await masked(pic, 520, H, `<path d="M90 0 H520 V600 H0 C 60 470 20 260 90 0 Z" fill="#fff"/>`);
  const edge = svg(530, H, `<defs>${grad("e", t.primary, t.secondary, true)}</defs><path d="M98 0 C 28 260 68 470 8 600" stroke="url(#e)" stroke-width="10" fill="none"/>`);
  const parts: OverlayOptions[] = [{ input: shaped, left: W - 520, top: 0 }, { input: edge, left: W - 528, top: 0 }];
  // Text block centred in the space above the colour swoosh.
  const script = m.script.trim() ? await fitText(esc(m.script), "script", 64, 40, "#1d1d29", 470, 90) : null;
  const head = await fitText(twoTone(m.headline || "Your product", t.primary, t.secondary), "heavy", 88, 44, t.primary, 470, 250, "left", -14);
  const tag = m.tagline.trim() ? await pill(m.tagline, t, 470, 34) : null;
  const total = (script ? script.height + 8 : 0) + head.height + (tag ? tag.height + 22 : 0);
  let y = Math.max(24, Math.round((470 - total) / 2));
  if (script) {
    parts.push({ input: script.input, left: 40, top: y });
    y += script.height + 8;
  }
  parts.push({ input: head.input, left: 38, top: y });
  y += head.height + 22;
  if (tag) parts.push({ input: tag.input, left: 40, top: y });
  return save(canvas(W, H, bg).composite(parts), W, H);
}

async function hexTile(icon: Icon, t: Theme, size: number): Promise<Buffer> {
  const r = size / 2;
  const pts = Array.from({ length: 6 }, (_, i) => {
    const a = (Math.PI / 3) * i - Math.PI / 2;
    return `${(r + (r - 6) * Math.cos(a)).toFixed(1)},${(r + (r - 6) * Math.sin(a)).toFixed(1)}`;
  }).join(" ");
  const inner = Array.from({ length: 6 }, (_, i) => {
    const a = (Math.PI / 3) * i - Math.PI / 2;
    return `${(r + (r - 16) * Math.cos(a)).toFixed(1)},${(r + (r - 16) * Math.sin(a)).toFixed(1)}`;
  }).join(" ");
  const k = (size * 0.46) / 48;
  const off = (size - 48 * k) / 2;
  return sharp(svg(size, size, `<polygon points="${pts}" fill="#ffffff"/><polygon points="${inner}" fill="none" stroke="${t.primary}" stroke-width="3"/>
    <g transform="translate(${off} ${off}) scale(${k})" fill="none" stroke="${t.secondary}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">${ICON_SVG[icon] ?? ICON_SVG.check}</g>`)).png().toBuffer();
}

async function features(m: Module, t: Theme) {
  const bg = svg(W, H, `<defs>${grad("bg", t.secondary, t.primary)}</defs><rect width="${W}" height="${H}" fill="url(#bg)"/>
    <path d="M0 0 H${W} V40 C 700 90 300 0 0 60 Z" fill="#ffffff" opacity=".9"/>
    <circle cx="${W - 60}" cy="${H - 40}" r="160" fill="#ffffff" opacity=".06"/><circle cx="60" cy="${H - 10}" r="120" fill="#ffffff" opacity=".06"/>`);
  const items = m.items.slice(0, 4);
  const n = Math.max(1, items.length);
  const tile = 150;
  const slot = W / n;
  const parts: OverlayOptions[] = [];
  for (const [i, it] of items.entries()) {
    const cx = Math.round(slot * i + slot / 2);
    parts.push({ input: await hexTile(it.icon, t, tile), left: cx - tile / 2, top: 70 });
    if (it.title.trim()) {
      const l = await fitText(`<b>${esc(it.title)}</b>`, "bold", 28, 22, "#ffffff", Math.round(slot - 24), 80, "centre");
      parts.push({ input: l.input, left: Math.round(cx - l.width / 2), top: 70 + tile + 12 });
    }
  }
  let y = 330;
  if (m.script.trim()) {
    const s = await fitText(esc(m.script), "script", 56, 36, "#ffffff", 860, 76, "centre");
    parts.push({ input: s.input, left: Math.round((W - s.width) / 2), top: y });
    y += s.height;
  }
  const head = await fitText(`<b>${esc((m.headline || "Features").toUpperCase())}</b>`, "heavy", 72, 40, "#ffffff", 880, 100, "centre", -10);
  parts.push({ input: head.input, left: Math.round((W - head.width) / 2), top: y });
  y += head.height + 14;
  if (m.tagline.trim()) {
    const p = await pill(m.tagline, t, 800, 32, true);
    parts.push({ input: p.input, left: Math.round((W - p.width) / 2), top: Math.min(y, H - p.height - 18) });
  }
  return save(canvas(W, H, bg).composite(parts), W, H);
}

async function ringPhoto(img: Buffer, t: Theme, d: number) {
  const pic = await masked(img, d - 16, d - 16, `<circle cx="${(d - 16) / 2}" cy="${(d - 16) / 2}" r="${(d - 16) / 2}" fill="#fff"/>`);
  const ring = svg(d, d, `<defs>${grad("r", t.primary, t.accent)}</defs><circle cx="${d / 2}" cy="${d / 2}" r="${d / 2 - 3}" fill="#fff" stroke="url(#r)" stroke-width="6"/>`);
  return sharp(ring).composite([{ input: pic, left: 8, top: 8 }]).png().toBuffer();
}

async function closeups(m: Module, t: Theme, photos: string[]) {
  const bg = svg(W, H, `<rect width="${W}" height="${H}" fill="#ffffff"/><polygon points="420,0 ${W},0 ${W},${H} 560,${H}" fill="#f3f4f9"/>
    <rect x="0" y="${H - 10}" width="${W}" height="10" fill="${t.primary}"/>`);
  const main = m.photo ?? pick(photos, 0);
  const parts: OverlayOptions[] = [{ input: await photo(main, 440, 520, { contain: true }), left: 20, top: 40 }];
  let y0 = 24;
  if (m.headline.trim()) {
    const h = await fitText(`<b>${esc(m.headline.toUpperCase())}</b>`, "heavy", 40, 28, t.primary, 460, 56);
    parts.push({ input: h.input, left: 490, top: 18 });
    y0 = 18 + h.height + 6;
  }
  const rows = m.items.slice(0, 3);
  const rowH = Math.floor((H - y0 - 20) / Math.max(1, rows.length));
  const d = Math.min(150, rowH - 14);
  const focus = [
    { fx: 0.3, fy: 0.35 },
    { fx: 0.7, fy: 0.55 },
    { fx: 0.5, fy: 0.8 },
  ];
  for (const [i, it] of rows.entries()) {
    const y = y0 + i * rowH + Math.round((rowH - d) / 2);
    const img = it.photo ? await photo(it.photo, d, d) : await photo(main, d, d, { zoom: 1.8, ...focus[i % 3] });
    parts.push({ input: await ringPhoto(img, t, d), left: 470, top: y });
    const title = await fitText(`<b>${esc(it.title.toUpperCase())}</b>`, "bold", 30, 24, t.primary, 300, 44);
    const body = await fitText(esc(it.text), "medium", 26, 22, "#262636", 300, rowH - title.height - 10, "left");
    const blockH = title.height + 6 + body.height;
    const ty = y + Math.round(d / 2 - blockH / 2);
    parts.push({ input: title.input, left: 470 + d + 22, top: Math.max(0, ty) });
    parts.push({ input: body.input, left: 470 + d + 22, top: Math.max(0, ty + title.height + 6) });
  }
  return save(canvas(W, H, bg).composite(parts), W, H);
}

async function audience(m: Module, t: Theme, photos: string[]) {
  const bg = svg(W, H, `<defs>${grad("bg", t.primary, t.secondary, true)}</defs><rect width="${W}" height="${H}" fill="url(#bg)"/>
    <path d="M0 0 H${W} V26 C 640 70 320 -10 0 40 Z" fill="#ffffff"/>`);
  const parts: OverlayOptions[] = [];
  let y = 40;
  if (m.script.trim()) {
    const s = await fitText(esc(m.script), "script", 50, 34, "#ffffff", 880, 64, "centre");
    parts.push({ input: s.input, left: Math.round((W - s.width) / 2), top: y });
    y += s.height + 4;
  }
  const head = await fitText(`<b>${esc((m.headline || "Made for everyone").toUpperCase())}</b>`, "heavy", 60, 36, "#ffffff", 880, 80, "centre", -8);
  parts.push({ input: head.input, left: Math.round((W - head.width) / 2), top: y });
  y += head.height + 8;
  if (m.tagline.trim()) {
    const p = await pill(m.tagline, t, 760, 30, true);
    parts.push({ input: p.input, left: Math.round((W - p.width) / 2), top: y });
    y += p.height;
  }
  const items = m.items.slice(0, 3);
  const n = Math.max(1, items.length);
  const aw = 240;
  const gap = (W - n * aw) / (n + 1);
  const top = Math.max(y + 22, 250);
  const labelH = 54;
  const ah = H - top - labelH - 24;
  for (const [i, it] of items.entries()) {
    const x = Math.round(gap + i * (aw + gap));
    const img = await photo(it.photo ?? pick(photos, i + 1), aw, ah);
    const arch = await masked(img, aw, ah, `<path d="M0 ${aw / 2} A ${aw / 2} ${aw / 2} 0 0 1 ${aw} ${aw / 2} V ${ah} H 0 Z" fill="#fff"/>`);
    const frame = svg(aw + 12, ah + labelH + 12, `<path d="M0 ${aw / 2 + 6} A ${aw / 2 + 6} ${aw / 2 + 6} 0 0 1 ${aw + 12} ${aw / 2 + 6} V ${ah + labelH + 12} H 0 Z" fill="#ffffff"/>`);
    parts.push({ input: frame, left: x - 6, top: top - 6 });
    parts.push({ input: arch, left: x, top });
    const l = await fitText(`<b>${esc(it.title)}</b>`, "bold", 30, 22, t.primary, aw - 12, labelH, "centre");
    parts.push({ input: l.input, left: Math.round(x + (aw - l.width) / 2), top: top + ah + Math.round((labelH - l.height) / 2) + 2 });
  }
  return save(canvas(W, H, bg).composite(parts), W, H);
}

async function closing(m: Module, t: Theme, photos: string[]) {
  const band = 270;
  const bg = svg(W, H, `<defs>${grad("bg", t.secondary, t.primary)}</defs><rect width="${W}" height="${H}" fill="url(#bg)"/>`);
  const pic = await photo(m.photo ?? pick(photos, 2), W, H - band + 50);
  const shaped = await masked(pic, W, H - band + 50, `<path d="M0 40 C 260 0 640 80 ${W} 20 V ${H} H 0 Z" fill="#fff"/>`);
  const parts: OverlayOptions[] = [{ input: shaped, left: 0, top: band - 50 }];
  let y = 26;
  if (m.script.trim()) {
    const s = await fitText(esc(m.script), "script", 54, 36, "#ffffff", 880, 70, "centre");
    parts.push({ input: s.input, left: Math.round((W - s.width) / 2), top: y });
    y += s.height + 4;
  }
  const head = await fitText(`<b>${esc((m.headline || "").toUpperCase() || " ")}</b>`, "heavy", 62, 36, "#ffffff", 880, 86, "centre", -8);
  parts.push({ input: head.input, left: Math.round((W - head.width) / 2), top: y });
  y += head.height + 6;
  if (m.tagline.trim()) {
    const p = await pill(m.tagline, t, 760, 30, true);
    parts.push({ input: p.input, left: Math.round((W - p.width) / 2), top: Math.min(y, band - p.height - 30) });
  }
  return save(canvas(W, H, bg).composite(parts), W, H);
}

const DRAW: Record<Module["key"], (m: Module, t: Theme, photos: string[]) => Promise<string>> = {
  hero,
  features: (m, t) => features(m, t),
  closeups,
  audience,
  closing,
};

export async function drawModule(m: Module, t: Theme, photos: string[]) {
  return DRAW[m.key](m, t, photos);
}

// ---------- Brand Story pictures ----------

async function brandBackground(b: BrandStory, t: Theme, photos: string[], w: number, h: number) {
  const pic = await photo(b.photo ?? pick(photos, 0), w, h);
  // Amazon lays the logo, title and text over the left of this picture: keep that side calm and dark enough.
  const shade = svg(w, h, `<defs><linearGradient id="s" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stop-color="${t.primary}" stop-opacity=".88"/><stop offset=".45" stop-color="${t.primary}" stop-opacity=".55"/><stop offset=".75" stop-color="${t.primary}" stop-opacity="0"/></linearGradient></defs><rect width="${w}" height="${h}" fill="url(#s)"/>`);
  return save(sharp(pic).composite([{ input: shade, left: 0, top: 0 }]), w, h);
}

export async function brandLogo(b: BrandStory) {
  if (!b.logo) return null;
  return save(sharp(await photo(b.logo, 315 * 2, 145 * 2, { contain: true })), 315 * 2, 145 * 2);
}

async function brandBetter(b: BrandStory, t: Theme) {
  const w = 362 * 2;
  const h = 453 * 2;
  const bg = svg(w, h, `<defs>${grad("g", t.primary, t.secondary, true)}</defs><rect width="${w}" height="${h}" fill="#f6f7fb"/>
    <rect x="30" y="30" width="${w - 60}" height="${h - 60}" rx="28" fill="#ffffff" stroke="#e3e6ef" stroke-width="3"/>
    <rect x="30" y="30" width="${w - 60}" height="14" rx="7" fill="url(#g)"/>`);
  const parts: OverlayOptions[] = [];
  const head = await fitText(`<b>${esc((b.better_title || "What makes us better").toUpperCase())}</b>`, "heavy", 56, 36, t.primary, w - 120, 160, "centre", -6);
  parts.push({ input: head.input, left: Math.round((w - head.width) / 2), top: 80 });
  let y = 80 + head.height + 40;
  const lines = b.better.filter((x) => x.trim()).slice(0, 5);
  const rowH = Math.floor((h - y - 70) / Math.max(1, lines.length));
  for (const line of lines) {
    const badge = svg(64, 64, `<circle cx="32" cy="32" r="30" fill="${t.primary}"/><path d="M19 33 L28 42 L46 23" stroke="#fff" stroke-width="6" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`);
    const tx = await fitText(esc(line), "bold", 46, 30, "#1f2030", w - 220, rowH - 10);
    parts.push({ input: badge, left: 70, top: y + Math.round((Math.min(rowH, Math.max(64, tx.height)) - 64) / 2) });
    parts.push({ input: tx.input, left: 156, top: y + Math.round((Math.min(rowH, Math.max(64, tx.height)) - tx.height) / 2) });
    y += rowH;
  }
  return save(sharp(bg).composite(parts), w, h);
}

export async function drawBrand(b: BrandStory, t: Theme, photos: string[]): Promise<BrandStory["images"]> {
  return {
    desktop: await brandBackground(b, t, photos, 1464, 625),
    mobile: await brandBackground(b, t, photos, 463 * 2, 625 * 2),
    logo: await brandLogo(b),
    better: await brandBetter(b, t),
  };
}

/** Draws every switched-on banner and, if on, the Brand Story pictures. */
export async function drawAll(doc: AplusDoc, photos: string[]): Promise<AplusDoc> {
  const t: Theme = { primary: hex(doc.theme.primary, "#5b2bbf"), secondary: hex(doc.theme.secondary, "#1f4fb4"), accent: hex(doc.theme.accent, "#f5b800") };
  const modules = [];
  for (const m of doc.modules) modules.push(m.on ? { ...m, image: await drawModule(m, t, photos) } : m);
  const brand = doc.brand.on ? { ...doc.brand, images: await drawBrand(doc.brand, t, photos) } : doc.brand;
  return { ...doc, theme: t, modules, brand };
}
