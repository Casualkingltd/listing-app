// Photos for each colour of a product with variations, like eBay's "Add variation photos".
// Stored on the parent product as JSON: { "Black": ["black.jpg", "detail1.jpg", ...] }.
// An older entry may still be a single file name: that colour's own photo, followed by the general photos.
// A colour with no entry gets its SKU photo (if any) followed by the general photos.

export type ColourPhotos = Record<string, string | string[]>;

/** eBay shows up to 12 photos per variation in its photo manager. */
export const COLOUR_PHOTO_MAX = 12;

/** The listing's main photos (shown before a colour is picked): eBay takes up to 24. */
export const MAIN_PHOTO_MAX = 24;

export const colourOf = (o: Record<string, string>) => Object.entries(o).find(([n]) => /colou?r/i.test(n))?.[1] ?? "";

export function parseColourPhotos(raw: string | null | undefined): ColourPhotos {
  if (!raw) return {};
  try {
    const v = JSON.parse(raw);
    if (!v || typeof v !== "object" || Array.isArray(v)) return {};
    const out: ColourPhotos = {};
    for (const [k, x] of Object.entries(v)) {
      if (typeof x === "string" && x) out[k] = x;
      else if (Array.isArray(x)) out[k] = x.filter((n): n is string => typeof n === "string" && !!n);
    }
    return out;
  } catch {
    return {};
  }
}

/** Photos that belong to one colour only: each colour's first photo and the SKU photos. They are left out of other colours' default photos. */
export function colourOwnPhotos(map: ColourPhotos, skuPhotos: Record<string, string | null | undefined>): Set<string> {
  const own = new Set<string>();
  for (const v of Object.values(map)) {
    const first = Array.isArray(v) ? v[0] : v;
    if (first) own.add(first);
  }
  for (const v of Object.values(skuPhotos)) if (v) own.add(v);
  return own;
}

/**
 * The photos buyers see for one colour, in order.
 * images: the product's photos (already filtered for the channel when publishing).
 * skuPhotos: the photo of each colour picked on the SKU rows, by colour.
 */
export function colourGallery(colour: string, map: ColourPhotos, images: string[], skuPhotos: Record<string, string | null | undefined>): { photos: string[]; custom: boolean } {
  const v = map[colour];
  if (Array.isArray(v)) return { photos: [...new Set(v)], custom: true };
  const own = colourOwnPhotos(map, skuPhotos);
  const general = images.filter((i) => !own.has(i));
  const first = v || skuPhotos[colour] || null;
  return { photos: (first ? [first, ...general] : general).slice(0, COLOUR_PHOTO_MAX), custom: false };
}

/** The SKU photo of each colour: the first variation of that colour that has one. */
export function skuPhotosByColour(kids: { image?: string | null; options: Record<string, string> }[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of kids) {
    const c = colourOf(k.options);
    if (c && k.image && !out[c]) out[c] = k.image;
  }
  return out;
}

/** Takes a photo out of every colour (used when it is removed from the product). */
export function withoutPhoto(map: ColourPhotos, name: string): ColourPhotos {
  const out: ColourPhotos = {};
  for (const [k, v] of Object.entries(map)) {
    if (Array.isArray(v)) out[k] = v.filter((n) => n !== name);
    else if (v !== name) out[k] = v;
  }
  return out;
}
