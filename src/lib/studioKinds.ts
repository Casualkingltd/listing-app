// The kinds of picture the Image studio makes (safe to use in the browser).

export const STUDIO_KINDS = [
  { key: "main", label: "Main image (pure white)", text: false, hint: "Amazon, eBay and TikTok main photo: the product alone on pure white, no text." },
  { key: "infographic", label: "Hero infographic", text: true, hint: "The product with 3 or 4 icon feature callouts. No badges, so it is safe for Amazon and A+." },
  { key: "ebayhero", label: "eBay hero (flag and badges)", text: true, hint: "Hero infographic with a UK flag, free-shipping badge and dispatch ribbons. eBay only." },
  { key: "features", label: "Feature callouts", text: true, hint: "Arrows or lines pointing to the details that matter." },
  { key: "lifestyle", label: "Lifestyle", text: false, hint: "The product in use in a real UK home or setting." },
  { key: "model", label: "On a model", text: false, hint: "Worn by a person (clothing, bags, jewellery)." },
  { key: "dimensions", label: "Dimensions", text: true, hint: "Size with measurement lines, only from the sizes you give." },
  { key: "sizechart", label: "Size chart", text: true, hint: "A clean size chart from the product's chart or your details." },
  { key: "care", label: "Care instructions", text: true, hint: "Laundry care icons beside the folded product, from your care details." },
  { key: "closeup", label: "Close-up detail", text: false, hint: "Fabric, stitching or material up close." },
  { key: "inbox", label: "What's in the box", text: true, hint: "Everything the buyer gets, laid out." },
  { key: "colours", label: "All colours", text: true, hint: "Every colour side by side, each named." },
  { key: "angles", label: "Another angle (white)", text: false, hint: "The product from another side, on white." },
] as const;
export type StudioKind = (typeof STUDIO_KINDS)[number]["key"];
export const isKind = (k: string): k is StudioKind => STUDIO_KINDS.some((x) => x.key === k);
export const kindLabel = (k: string) => STUDIO_KINDS.find((x) => x.key === k)?.label ?? k;
// The core 7-image stack of the seller's Listing-gallery skill.
export const DEFAULT_KINDS: StudioKind[] = ["main", "infographic", "lifestyle", "features", "closeup", "colours", "care"];
/** Pictures that only go to one channel (badges that Amazon and A+ do not allow). */
export const CHANNEL_ONLY: Partial<Record<StudioKind, string>> = { ebayhero: "ebay" };
