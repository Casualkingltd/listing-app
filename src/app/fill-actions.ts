"use server";

import sharp from "sharp";
import fs from "node:fs/promises";
import { imagePath } from "@/lib/images";
import { requireUser } from "@/lib/users";
import { fetchPage } from "@/lib/source";
import { readFormFromImages, type FormRead } from "@/lib/formReader";
import { listSuppliers } from "@/lib/products";

export type FillResult = { ok: true; read: FormRead; supplierId: number | null } | { ok: false; error: string };

const small = async (buf: Buffer) => sharp(buf).rotate().resize(1568, 1568, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer();

/** Add product → step 1: reads the photos and screenshots once and returns the fields to fill. */
export async function readFormAction(f: FormData): Promise<FillResult> {
  await requireUser();
  const images: { data: string; type: string }[] = [];
  for (const v of f.getAll("img")) {
    try {
      const buf = typeof v === "string" ? await fs.readFile(imagePath(v)) : Buffer.from(await v.arrayBuffer());
      images.push({ data: (await small(buf)).toString("base64"), type: "image/jpeg" });
    } catch {
      /* not an image */
    }
  }
  const url = String(f.get("url") ?? "").trim();
  let pageText: string | null = null;
  if (url) {
    try {
      pageText = (await fetchPage(url)).text;
    } catch {
      /* the pictures are enough */
    }
  }
  if (!images.length && !pageText) return { ok: false, error: "Add the product photos and screenshots above first." };
  try {
    const read = await readFormFromImages(images, pageText);
    const name = read.supplier_name?.toLowerCase().replace(/[^a-z0-9]/g, "") ?? "";
    const sup = name ? listSuppliers().find((s) => { const k = s.name.toLowerCase().replace(/[^a-z0-9]/g, ""); return k && (k.includes(name) || name.includes(k)); }) : undefined;
    return { ok: true, read, supplierId: sup?.id ?? null };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
