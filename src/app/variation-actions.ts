"use server";

import sharp from "sharp";
import fs from "node:fs/promises";
import { imagePath, saveImage } from "@/lib/images";
import { requireUser } from "@/lib/users";
import { fetchPage, parseHtml } from "@/lib/source";
import { readVariations, type VariationRead } from "@/lib/variationReader";
import { shopCode } from "@/lib/skus";

export type VariationResult = { ok: true; read: VariationRead; code: string | null; warning?: string; colourImages: Record<string, string> } | { ok: false; error: string };

/** Reads the variations from the supplier link and/or uploaded screenshots, for the table on Add product. */
export async function readVariationsAction(f: FormData): Promise<VariationResult> {
  await requireUser();
  const url = String(f.get("url") ?? "").trim();
  const images: { data: string; type: string }[] = [];
  const raw: Buffer[] = [];
  for (const file of f.getAll("var_images")) {
    if (typeof file === "string" || !file.size) continue;
    try {
      const buf = await sharp(Buffer.from(await file.arrayBuffer())).rotate().resize(1568, 1568, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer();
      images.push({ data: buf.toString("base64"), type: "image/jpeg" });
      raw.push(buf);
    } catch {
      /* not an image */
    }
  }
  // Screenshots picked from Photo room (file names of photos already saved there).
  for (const name of f.getAll("room_files").map(String).slice(0, 12)) {
    try {
      const buf = await sharp(await fs.readFile(imagePath(name))).rotate().resize(1568, 1568, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer();
      images.push({ data: buf.toString("base64"), type: "image/jpeg" });
      raw.push(buf);
    } catch {
      /* missing file */
    }
  }
  let pageText: string | null = null;
  let warning: string | undefined;
  const page = f.get("page_file");
  if (page && typeof page !== "string" && page.size) pageText = parseHtml(await page.text(), url || undefined).text;
  else if (url) {
    try {
      pageText = (await fetchPage(url)).text;
    } catch (e) {
      warning = `Could not read the link (${e instanceof Error ? e.message : e}). ${images.length ? "Used the pictures only." : "Upload a screenshot of the page instead."}`;
    }
  }
  if (!images.length && !pageText) return { ok: false, error: warning ?? "Add the supplier link or upload a screenshot of the page first." };
  try {
    const read = await readVariations({ images: images.slice(0, 8), pageText, url });
    // One picture per colour, cut out of the screenshot where the AI found it.
    const colourImages: Record<string, string> = {};
    for (const c of read.colour_images ?? []) {
      const buf = raw[c.image_index];
      if (!buf || !c.colour.trim() || colourImages[c.colour]) continue;
      try {
        let img = sharp(buf);
        const b = c.box;
        if (b && b.w > 0.02 && b.h > 0.02) {
          const m = await sharp(buf).metadata();
          const W = m.width ?? 0, H = m.height ?? 0;
          const left = Math.max(0, Math.round(Math.min(1, Math.max(0, b.x)) * W));
          const top = Math.max(0, Math.round(Math.min(1, Math.max(0, b.y)) * H));
          const width = Math.max(1, Math.min(W - left, Math.round(Math.min(1, b.w) * W)));
          const height = Math.max(1, Math.min(H - top, Math.round(Math.min(1, b.h) * H)));
          if (width > 20 && height > 20) img = sharp(buf).extract({ left, top, width, height });
        }
        const name = await saveImage(await img.jpeg({ quality: 90 }).toBuffer());
        if (name) colourImages[c.colour] = name;
      } catch {
        /* skip this colour */
      }
    }
    // One SKU labelled for the whole product: every variation gets it, exactly as printed.
    if (read.product_sku?.trim()) for (const v of read.variants) if (!v.supplier_sku?.trim()) v.supplier_sku = read.product_sku.trim();
    return { ok: true, read, code: shopCode(Number(f.get("supplier_id")) || null), warning, colourImages };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
