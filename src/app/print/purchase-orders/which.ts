export const PO_WHICH = { open: "All open", unsent: "Not sent yet", today: "Made today" } as const;
export type PoWhich = keyof typeof PO_WHICH;
