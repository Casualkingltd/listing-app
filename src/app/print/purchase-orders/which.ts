export const PO_WHICH = { open: "All open", unsent: "To send", ordered: "Ordered", today: "Made today" } as const;
export type PoWhich = keyof typeof PO_WHICH;

/** What is printed. Remembered in this browser, so the boxes stay as they were left. */
export const PO_SHOW = { person: "Contact person", phone: "Contact number", address: "Address", photos: "Photos" } as const;
export type PoShow = keyof typeof PO_SHOW;
export const PO_SHOW_COOKIE = "po_print_show";
export const NEW_PAGE = "newpage";

/** The order the suppliers are printed in. Saved in the same cookie as PO_SHOW, so no key may be in both. */
export const PO_SORT = { byaddress: "By address (postcode)", byname: "By name" } as const;
export type PoSort = keyof typeof PO_SORT;
