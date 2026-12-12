"use server";

import sharp from "sharp";
import fs from "node:fs/promises";
import { imagePath } from "@/lib/images";
import { requireUser } from "@/lib/users";
import { fetchPage, parseHtml } from "@/lib/source";
import { readVariations, type VariationRead } from "@/lib/variationReader";
import { shopCode } from "@/lib/skus";

export type VariationResult = { ok: true; read: VariationRead; code: string | null; warning?: string } | { ok: false; error: string };

/** Reads the variations from the supplier link and/or uploaded screenshots, for the table on Add product. */
export async function readVariationsAction(f: FormData): Promise<VariationResult> {
  await requireUser();
  const url = String(f.get("url") ?? "").trim();
  const images: { data: string; type: string }[] = [];
  for (const file of f.getAll("var_images")) {
    if (typeof file === "string" || !file.size) continue;
    try {
      const buf = await sharp(Buffer.from(await file.arrayBuffer())).rotate().resize(1568, 1568, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer();
      images.push({ data: buf.toString("base64"), type: "image/jpeg" });
    } catch {
      /* not an image */
    }
  }
  // Screenshots picked from Photo room (file names of photos already saved there).
  for (const name of f.getAll("room_files").map(String).slice(0, 12)) {
    try {
      const buf = await sharp(await fs.readFile(imagePath(name))).rotate().resize(1568, 1568, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer();
      images.push({ data: buf.toString("base64"), type: "image/jpeg" });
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
    const read = await readVariations({ images, pageText, url });
    return { ok: true, read, code: shopCode(Number(f.get("supplier_id")) || null), warning };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
