import fs from "node:fs/promises";
import { db } from "./db";
import { imagePath, saveImage } from "./images";
import { photosForProduct } from "./photoRoom";
import { categoryLine } from "./categories";

// Size charts: a picture (screenshot) and/or the sizes typed as text.
// Each category can hold a default; a sub-category without one uses its top category's.
// A product keeps its own copy, which the AI reads and writes into every listing.

export type SizeChart = { image?: string | null; text?: string | null; photo?: boolean };

export function parseChart(s: string | null | undefined): SizeChart | null {
  if (!s) return null;
  try {
    const c = JSON.parse(s) as SizeChart;
    return c && (c.image || c.text?.trim()) ? c : null;
  } catch {
    return null;
  }
}

const own = (id: number) => parseChart((db().prepare(`SELECT size_chart FROM product_categories WHERE id = ?`).get(id) as { size_chart: string | null } | undefined)?.size_chart);

/** The size chart a category uses: its own, else its top category's. */
export function categoryChart(id: number | null | undefined): (SizeChart & { from: string }) | null {
  for (const c of [...categoryLine(id)].reverse()) {
    const chart = own(c.id);
    if (chart) return { ...chart, from: c.name };
  }
  return null;
}

export function ownCategoryChart(id: number | null | undefined) {
  return id ? own(id) : null;
}

export function setCategoryChart(id: number, chart: SizeChart | null) {
  db().prepare(`UPDATE product_categories SET size_chart = ? WHERE id = ?`).run(chart && (chart.image || chart.text?.trim()) ? JSON.stringify({ image: chart.image ?? null, text: chart.text?.trim() || null }) : null, id);
}

/** Each category's chart (own or inherited), for the picker on Add product. */
export function chartsForPicker(): Record<number, { image: string | null; text: string | null; from: string }> {
  const ids = (db().prepare(`SELECT id FROM product_categories`).all() as { id: number }[]).map((r) => r.id);
  const out: Record<number, { image: string | null; text: string | null; from: string }> = {};
  for (const id of ids) {
    const c = categoryChart(id);
    if (c) out[id] = { image: c.image ?? null, text: c.text ?? null, from: c.from };
  }
  return out;
}

/** A copy of an uploaded file, so deleting one never breaks the other. */
export async function copyImage(name: string | null | undefined): Promise<string | null> {
  if (!name) return null;
  try {
    return await saveImage(await fs.readFile(imagePath(name)));
  } catch {
    return null;
  }
}

const file = (f: FormData, k: string) => {
  const v = f.get(k);
  return v && typeof v === "object" && "arrayBuffer" in v && v.size > 0 ? (v as File) : null;
};

/** A new chart from the form: uploaded or pasted screenshot, a Photo room picture, or an existing image kept; plus text. */
async function newChart(f: FormData): Promise<SizeChart | null> {
  const up = file(f, "size_chart_file");
  const roomId = Number(f.get("size_chart_room")) || null;
  let image: string | null = null;
  if (up) image = await saveImage(Buffer.from(await up.arrayBuffer()));
  else if (roomId) image = (await photosForProduct([roomId]))[0] ?? null;
  else if (f.get("size_chart_keep")) image = await copyImage(String(f.get("size_chart_keep")));
  const text = String(f.get("size_chart_text") ?? "").trim() || null;
  return image || text ? { image, text } : null;
}

/**
 * Reads the size chart part of a product form. Returns undefined when the form had none or asked to keep
 * the product's current chart. With "save as the category's chart" ticked, the category's default is replaced too.
 */
export async function readSizeChart(f: FormData, categoryId: number | null | undefined): Promise<SizeChart | null | undefined> {
  const mode = String(f.get("size_chart_mode") ?? "");
  if (!mode || mode === "keep") return undefined;
  if (mode === "none") return null;
  const photo = f.get("size_chart_photo") === "1";
  if (mode === "category") {
    const c = categoryChart(categoryId);
    if (!c) return null;
    return { image: await copyImage(c.image), text: c.text ?? null, photo };
  }
  const chart = await newChart(f);
  if (chart && categoryId && f.get("size_chart_default") === "1") setCategoryChart(categoryId, { image: await copyImage(chart.image), text: chart.text });
  return chart ? { ...chart, photo } : null;
}

/** The category page's form: a new chart, keep the current one, or remove it. */
export async function readCategoryChart(f: FormData): Promise<SizeChart | null | undefined> {
  const mode = String(f.get("size_chart_mode") ?? "");
  if (!mode || mode === "keep") return undefined;
  if (mode === "none") return null;
  return newChart(f);
}
