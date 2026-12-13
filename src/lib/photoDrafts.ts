import sharp, { type OverlayOptions, type Sharp } from "sharp";
import path from "node:path";
import fs from "node:fs/promises";
import crypto from "node:crypto";
import { UPLOAD_DIR } from "./db";
import { imagePath } from "./images";
import type { Basics, DraftKind, PhotoDrafts } from "./basics";

// Photo drafts made from the seller's own main photo: infographic, feature callouts,
// what's in the box, dimensions, close-up, care and all variants. They are drafts:
// the seller keeps the ones they like. A lifestyle scene needs an image-making AI,
// which the app does not have, so that one is skipped with a note.

const S = 1600;
const FONT = path.join(process.cwd(), "assets/fonts/DejaVuSans.ttf");
const ACCENT = "#1d4ed8";
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

async function text(markup: string, width: number, size: number, color = "#101828", align: "left" | "centre" = "left") {
  const buf = await sharp({
    text: { text: `<span foreground="${color}">${markup}</span>`, font: `DejaVu Sans ${size}`, fontfile: FONT, width, dpi: 72, rgba: true, align: align === "centre" ? "centre" : "left", spacing: Math.round(size * 0.35) },
  }).png().toBuffer();
  const m = await sharp(buf).metadata();
  return { input: buf, width: m.width ?? width, height: m.height ?? size };
}

async function fit(name: string, w: number, h: number) {
  return sharp(imagePath(name)).resize(w, h, { fit: "contain", background: "#ffffff" }).flatten({ background: "#ffffff" }).png().toBuffer();
}

const canvas = () => sharp({ create: { width: S, height: S, channels: 3, background: "#ffffff" } });

async function save(img: Sharp): Promise<string> {
  const out = await img.jpeg({ quality: 90 }).toBuffer();
  const name = `${Date.now()}-${crypto.randomBytes(6).toString("hex")}.jpg`;
  await fs.mkdir(UPLOAD_DIR, { recursive: true });
  await fs.writeFile(path.join(UPLOAD_DIR, name), out);
  return name;
}

function rect(x: number, y: number, w: number, h: number, fill: string, r = 24) {
  return { input: Buffer.from(`<svg width="${w}" height="${h}"><rect width="${w}" height="${h}" rx="${r}" fill="${fill}"/></svg>`), left: x, top: y };
}

type Input = {
  main: string;
  images: string[];
  title: string;
  features: string[];
  contents: string[];
  basics: Basics | null;
  variants: { label: string; image: string | null }[];
};

async function infographic(i: Input) {
  const photo = await fit(i.main, 900, 1300);
  const head = await text(`<b>${esc(i.title)}</b>`, 560, 46);
  const list = await text(i.features.slice(0, 5).map((f) => `<span foreground="${ACCENT}">✔</span>  ${esc(f)}`).join("\n\n"), 560, 34);
  return canvas().composite([
    { input: photo, left: 40, top: 150 },
    rect(980, 80, 580, 1440, "#f2f6ff"),
    { input: head.input, left: 1000, top: 140 },
    { input: list.input, left: 1000, top: 160 + head.height + 60 },
  ]);
}

async function callouts(i: Input) {
  const photo = await fit(i.main, 900, 900);
  const spots = [[60, 80], [1040, 80], [60, 1260], [1040, 1260]] as const;
  const boxes = await Promise.all(i.features.slice(0, 4).map((f) => text(`<b>${esc(f.split(/[:.–-]/)[0].slice(0, 60))}</b>`, 460, 42, "#ffffff", "centre")));
  const comps: OverlayOptions[] = [{ input: photo, left: 350, top: 350 }];
  boxes.forEach((b, k) => {
    const [x, y] = spots[k];
    comps.push(rect(x, y, 500, Math.max(120, b.height + 50), ACCENT));
    comps.push({ input: b.input, left: x + 20, top: y + 25 });
  });
  return canvas().composite(comps);
}

async function inbox(i: Input) {
  const photo = await fit(i.main, 900, 1100);
  const head = await text(`<b>What&apos;s in the box</b>`, 1500, 60, "#101828", "centre");
  const list = await text(i.contents.slice(0, 8).map((c) => `•  ${esc(c)}`).join("\n"), 540, 46);
  return canvas().composite([
    { input: head.input, left: 50, top: 70 },
    { input: photo, left: 40, top: 300 },
    rect(980, 300, 580, 1100, "#f9fafb"),
    { input: list.input, left: 1010, top: 340 },
  ]);
}

async function dimensions(i: Input) {
  const s = i.basics?.size;
  const photo = await fit(i.main, 1100, 1100);
  const lab = async (t: string) => text(`<b>${esc(t)}</b>`, 400, 44, ACCENT, "centre");
  const w = await lab(s?.w || s?.l ? `${s?.l || "?"} ${s?.unit ?? ""}` : "Length");
  const h = await lab(s?.h ? `${s.h} ${s.unit}` : "Height");
  const d = s?.w ? await lab(`Width ${s.w} ${s.unit}`) : null;
  const arrows = Buffer.from(
    `<svg width="${S}" height="${S}"><g stroke="${ACCENT}" stroke-width="6" fill="${ACCENT}">
      <line x1="250" y1="1380" x2="1350" y2="1380"/><polygon points="250,1380 285,1362 285,1398"/><polygon points="1350,1380 1315,1362 1315,1398"/>
      <line x1="1420" y1="250" x2="1420" y2="1350"/><polygon points="1420,250 1402,285 1438,285"/><polygon points="1420,1350 1402,1315 1438,1315"/></g></svg>`,
  );
  const comps: OverlayOptions[] = [{ input: photo, left: 250, top: 250 }, { input: arrows, left: 0, top: 0 }, { input: w.input, left: 600, top: 1410 }, { input: h.input, left: 1200, top: 120 }];
  if (d) comps.push({ input: d.input, left: 600, top: 120 });
  return canvas().composite(comps);
}

async function closeup(i: Input) {
  const m = await sharp(imagePath(i.main)).metadata();
  const W = m.width ?? 1000;
  const H = m.height ?? 1000;
  const cw = Math.round(W * 0.5);
  const ch = Math.round(H * 0.5);
  const crop = await sharp(imagePath(i.main)).extract({ left: Math.round((W - cw) / 2), top: Math.round((H - ch) / 2), width: cw, height: ch }).resize(S, S, { fit: "cover" }).png().toBuffer();
  const tag = await text("<b>Close-up</b>", 400, 40, "#ffffff", "centre");
  return canvas().composite([{ input: crop, left: 0, top: 0 }, rect(60, 60, 420, tag.height + 40, "#101828"), { input: tag.input, left: 70, top: 80 }]);
}

async function care(i: Input) {
  const photo = await fit(i.main, 700, 700);
  const head = await text("<b>Care</b>", 700, 64);
  const body = await text(esc(i.basics?.care || "See the label for care instructions."), 700, 40);
  return canvas().composite([{ input: photo, left: 80, top: 450 }, rect(840, 200, 700, 1200, "#f2f6ff"), { input: head.input, left: 880, top: 260 }, { input: body.input, left: 880, top: 260 + head.height + 40 }]);
}

async function variants(i: Input) {
  const vs = i.variants.filter((v) => v.image);
  const uniq = [...new Map(vs.map((v) => [v.image!, v])).values()].slice(0, 9);
  const list = uniq.length ? uniq : i.images.slice(0, 9).map((img) => ({ label: "", image: img }));
  const n = Math.ceil(Math.sqrt(list.length));
  const cell = Math.floor((S - 80) / n);
  const comps: OverlayOptions[] = [];
  for (const [k, v] of list.entries()) {
    const x = 40 + (k % n) * cell;
    const y = 40 + Math.floor(k / n) * cell;
    comps.push({ input: await fit(v.image!, cell - 30, cell - 90), left: x + 15, top: y + 10 });
    if (v.label) {
      const t = await text(`<b>${esc(v.label)}</b>`, cell - 30, 30, "#101828", "centre");
      comps.push({ input: t.input, left: x + 15, top: y + cell - 70 });
    }
  }
  return canvas().composite(comps);
}

const MAKERS: Partial<Record<DraftKind, (i: Input) => Promise<Sharp>>> = { infographic, features: callouts, inbox, dimensions, closeup, care, variants };

/** Makes up to count - 1 drafts (the main photo counts as one). Returns the files made and any notes. */
export async function makePhotoDrafts(opts: PhotoDrafts, input: Input): Promise<{ files: string[]; notes: string[] }> {
  const notes: string[] = [];
  const files: string[] = [];
  if (!input.main) return { files, notes: ["Add a photo first: drafts are made from your main photo."] };
  const want = opts.include.slice(0, Math.max(0, opts.count - 1));
  for (const k of want) {
    const make = MAKERS[k];
    if (!make) {
      notes.push("Lifestyle scenes need an AI that makes pictures, which this app does not have yet, so it was skipped.");
      continue;
    }
    if (k === "inbox" && !input.contents.length) continue;
    if ((k === "infographic" || k === "features") && !input.features.length) continue;
    try {
      files.push(await save(await make(input)));
    } catch (e) {
      notes.push(`Could not make the ${k} draft: ${e instanceof Error ? e.message : e}`);
    }
  }
  return { files, notes };
}

// ---------- Automatic main photos (Settings → Photo settings) ----------

/** Amazon main photo: every colour side by side on pure white (#FFFFFF), filling the frame, with no text, logos or borders. */
export async function amazonColourGrid(colourImages: string[]): Promise<string | null> {
  const list = [...new Set(colourImages)].slice(0, 9);
  if (list.length < 2) return null;
  const n = list.length <= 2 ? 2 : list.length <= 4 ? 2 : 3;
  const rows = Math.ceil(list.length / n);
  const W = 2000;
  const cellW = Math.floor(W / n);
  const cellH = Math.floor(W / Math.max(n, rows));
  const H = cellH * rows;
  const comps: OverlayOptions[] = [];
  for (const [k, img] of list.entries()) {
    const col = k % n;
    const row = Math.floor(k / n);
    // A last row that is not full sits in the middle.
    const inRow = row === rows - 1 ? list.length - row * n : n;
    const offset = Math.floor((W - inRow * cellW) / 2);
    const trimmed = await sharp(imagePath(img)).flatten({ background: "#ffffff" }).trim({ threshold: 12 }).toBuffer().catch(() => sharp(imagePath(img)).toBuffer());
    const pic = await sharp(trimmed).resize(cellW - 20, cellH - 20, { fit: "contain", background: "#ffffff" }).flatten({ background: "#ffffff" }).png().toBuffer();
    comps.push({ input: pic, left: offset + col * cellW + 10, top: row * cellH + 10 });
  }
  const side = Math.max(W, H);
  const img = sharp({ create: { width: W, height: H, channels: 3, background: "#ffffff" } }).composite(comps);
  const square = await sharp(await img.png().toBuffer()).resize(side, side, { fit: "contain", background: "#ffffff" }).flatten({ background: "#ffffff" });
  return save(square);
}

function ukFlag(w: number, h: number) {
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 60 30">
  <clipPath id="t"><path d="M30,15 h30 v15 z v15 h-30 z h-30 v-15 z v-15 h30 z"/></clipPath>
  <path d="M0,0 v30 h60 v-30 z" fill="#012169"/>
  <path d="M0,0 L60,30 M60,0 L0,30" stroke="#fff" stroke-width="6"/>
  <path d="M0,0 L60,30 M60,0 L0,30" clip-path="url(#t)" stroke="#C8102E" stroke-width="4"/>
  <path d="M30,0 v30 M0,15 h60" stroke="#fff" stroke-width="10"/>
  <path d="M30,0 v30 M0,15 h60" stroke="#C8102E" stroke-width="6"/>
</svg>`);
}

/** eBay photo: the product with banners such as Free UK delivery, Fast dispatch, UK seller and a UK flag. */
export async function ebayBannerPhoto(main: string, banners: string[]): Promise<string> {
  const words = banners.map((b) => b.trim()).filter(Boolean).slice(0, 4);
  const photo = await sharp(imagePath(main)).flatten({ background: "#ffffff" }).trim({ threshold: 12 }).toBuffer().catch(() => sharp(imagePath(main)).toBuffer());
  const pic = await sharp(photo).resize(1240, 1180, { fit: "contain", background: "#ffffff" }).flatten({ background: "#ffffff" }).png().toBuffer();
  const comps: OverlayOptions[] = [{ input: pic, left: 180, top: 150 }];
  // Top strip with the flag and the first banner.
  comps.push(rect(0, 0, S, 130, "#0b3d91", 0));
  comps.push({ input: ukFlag(180, 90), left: 40, top: 20 });
  const top = await text(`<b>${esc(words[0] ?? "UK SELLER")}</b>`, 1300, 56, "#ffffff");
  comps.push({ input: top.input, left: 250, top: Math.round((130 - top.height) / 2) });
  // Bottom ribbons for the rest.
  const rest = words.slice(1);
  if (rest.length) {
    const w = Math.floor((S - 40 - (rest.length - 1) * 20) / rest.length);
    for (const [k, b] of rest.entries()) {
      const x = 20 + k * (w + 20);
      comps.push(rect(x, S - 170, w, 140, k % 2 ? "#16a34a" : "#dc2626", 28));
      const t = await text(`<b>${esc(b)}</b>`, w - 30, rest.length > 2 ? 40 : 50, "#ffffff", "centre");
      comps.push({ input: t.input, left: x + Math.max(0, Math.round((w - t.width) / 2)), top: S - 170 + Math.max(0, Math.round((140 - t.height) / 2)) });
    }
  }
  return save(canvas().composite(comps));
}
