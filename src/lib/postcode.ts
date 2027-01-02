/** What a UK address is sorted by, so that places near each other come one after another. */
export type AddressKey = { area: string; district: number; rest: string; number: number; text: string };

const POSTCODE = /\b([A-Z]{1,2})(\d{1,2})([A-Z]?)\s*(\d[A-Z]{2})\b/gi;

/** Reads the postcode (the last one in the address) and the building number. Null without an address. */
export function addressKey(address: string | null | undefined): AddressKey | null {
  const text = (address ?? "").replace(/\s+/g, " ").trim();
  if (!text) return null;
  const m = [...text.matchAll(POSTCODE)].pop();
  const number = Number(text.replace(m?.[0] ?? "", "").match(/\b\d+/)?.[0] ?? 0);
  return { area: m?.[1].toUpperCase() ?? "", district: Number(m?.[2] ?? 0), rest: m ? `${m[3]} ${m[4]}`.toUpperCase() : "", number, text };
}

/** By postcode (M3 before M12), then building number. Addresses without a postcode come next, and no address last. */
export function byAddress(a: AddressKey | null, b: AddressKey | null): number {
  if (!a || !b) return Number(!a) - Number(!b);
  return (
    Number(!a.area) - Number(!b.area) ||
    a.area.localeCompare(b.area) ||
    a.district - b.district ||
    a.rest.localeCompare(b.rest) ||
    (a.area ? a.number - b.number : 0) ||
    a.text.localeCompare(b.text, "en-GB", { numeric: true, sensitivity: "base" })
  );
}
