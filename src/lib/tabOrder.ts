/** The product tabs in workflow order: fill in the product, then photos and extras, publishing last. */
export const TAB_ORDER = ["details", "variations", "photos", "profit", "aplus", "listing"] as const;
export const TAB_LABEL: Record<(typeof TAB_ORDER)[number], string> = {
  details: "Details & stock",
  variations: "Variations",
  photos: "Photos",
  profit: "Profit",
  aplus: "A+ content",
  listing: "Listing & publish",
};
