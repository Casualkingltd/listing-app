import sharp from "sharp";
import { saveImage } from "./images";
import type { VariationRead } from "./variationReader";

/** One picture per colour, cut out of the image where the AI found it (`raw` in the same order as the images sent). */
export async function cropColourImages(read: VariationRead, raw: Buffer[]): Promise<Record<string, string>> {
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
  return colourImages;
}

/** One SKU labelled for the whole product: every variation gets it, exactly as printed. */
export function spreadProductSku(read: VariationRead) {
  if (read.product_sku?.trim()) for (const v of read.variants) if (!v.supplier_sku?.trim()) v.supplier_sku = read.product_sku.trim();
}
