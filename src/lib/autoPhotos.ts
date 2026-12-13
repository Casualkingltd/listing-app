import { db } from "./db";
import { getSettings } from "./settings";
import { amazonColourGrid, ebayBannerPhoto } from "./photoDrafts";

export const DEFAULT_EBAY_BANNERS = "UK SELLER\nFREE UK DELIVERY\nFAST DISPATCH\nTOP QUALITY";

/** Makes the automatic main photos for a product (Settings → Photo settings):
 *  Amazon: a grid of every colour on pure white. eBay: the main photo with banners and a UK flag.
 *  Each is added to the product for that channel only and set as that channel's main photo. */
export async function makeAutoMainPhotos(productId: number): Promise<string[]> {
  const notes: string[] = [];
  const p = db().prepare(`SELECT images, channel_main, channel_only FROM products WHERE id = ?`).get(productId) as { images: string; channel_main: string | null; channel_only: string | null } | undefined;
  if (!p) return notes;
  const images = JSON.parse(p.images || "[]") as string[];
  const main: Record<string, string> = p.channel_main ? JSON.parse(p.channel_main) : {};
  const only: Record<string, string> = p.channel_only ? JSON.parse(p.channel_only) : {};
  const s = getSettings();
  const kids = db().prepare(`SELECT variant, image FROM products WHERE parent_id = ? ORDER BY id`).all(productId) as { variant: string | null; image: string | null }[];
  // One picture per colour, in the table's order.
  const byColour = new Map<string, string>();
  for (const k of kids) {
    if (!k.image) continue;
    const o = k.variant ? (JSON.parse(k.variant) as Record<string, string>) : {};
    const c = Object.entries(o).find(([n]) => /colou?r/i.test(n))?.[1] ?? k.image;
    if (!byColour.has(c.toLowerCase())) byColour.set(c.toLowerCase(), k.image);
  }
  if (s.auto_amazon_grid !== "0" && byColour.size >= 2) {
    try {
      const f = await amazonColourGrid([...byColour.values()]);
      if (f) {
        images.push(f);
        only[f] = "amazon";
        main.amazon = f;
      }
    } catch (e) {
      notes.push(`Amazon colour grid not made: ${e instanceof Error ? e.message : e}`);
    }
  }
  const first = images.find((i) => !only[i]);
  if (s.auto_ebay_banner !== "0" && first) {
    try {
      const f = await ebayBannerPhoto(first, (s.ebay_banners || DEFAULT_EBAY_BANNERS).split("\n"));
      images.push(f);
      only[f] = "ebay";
      main.ebay = f;
    } catch (e) {
      notes.push(`eBay banner photo not made: ${e instanceof Error ? e.message : e}`);
    }
  }
  db().prepare(`UPDATE products SET images = ?, channel_main = ?, channel_only = ? WHERE id = ?`).run(JSON.stringify(images), JSON.stringify(main), JSON.stringify(only), productId);
  return notes;
}
