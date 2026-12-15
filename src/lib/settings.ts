import { db } from "./db";

export const SETTING_KEYS = [
  "business_name",
  "business_address",
  "business_email",
  "business_phone",
  "vat_number",
  "dispatch_cutoff", // HH:MM, UK time
  "po_auto_send", // "1" to email POs automatically at each supplier's cut-off
  "shipping_auto", // "1" to create the shipping file automatically at the dispatch cut-off
  "default_service", // Click & Drop service, e.g. "Royal Mail Tracked 48"
  "default_weight_g",
  "default_package", // e.g. "Large letter", "Small parcel"
  "amazon_brand", // brand on every Amazon listing (the brand the GTIN exemption is for)
  "ean_default", // EAN on other channels when a product has none, e.g. "Does not apply"
  "return_address", // where returns go, if not the business address
  "returns_note", // printed on despatch notes
  "returns_days", // e.g. 30
  "label_size", // "6x4" thermal or "A4"
  "customs_contents", // Sale of goods, Gift, Commercial sample, Documents, Returned goods
  "customs_origin", // default country of origin
  "customs_hs", // default tariff (HS) code
  "eori", // EORI number
  "ioss", // IOSS number for EU sales
  "auto_amazon_grid", // "0" to stop making the Amazon colour-grid main photo (default on)
  "auto_ebay_banner", // "0" off, "main" (default) or "second": the eBay banner photo
  "ebay_banners", // banner words for the eBay photo, one per line
  "vary_titles", // "0" to give every account the same title (default on: each account gets a slightly different one)
] as const;
export type SettingKey = (typeof SETTING_KEYS)[number];

export function getSettings(): Record<SettingKey, string> {
  const rows = db().prepare(`SELECT key, value FROM settings`).all() as { key: string; value: string }[];
  const map = Object.fromEntries(rows.map((r) => [r.key, r.value ?? ""]));
  return Object.fromEntries(SETTING_KEYS.map((k) => [k, map[k] ?? ""])) as Record<SettingKey, string>;
}

export function setSetting(key: SettingKey, value: string) {
  db()
    .prepare(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
    .run(key, value);
}

/** Current date (YYYY-MM-DD) and time (HH:MM) in the UK. */
export function ukNow(d = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(d);
  const g = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return { date: `${g("year")}-${g("month")}-${g("day")}`, time: `${g("hour")}:${g("minute")}` };
}

/** "YYYY-MM-DD" + "HH:MM" in UK time -> UTC ISO string. */
export function ukToUtc(date: string, time: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return null;
  const guess = new Date(`${date}T${time}:00Z`);
  const shown = ukNow(guess);
  const diff = new Date(`${shown.date}T${shown.time}:00Z`).getTime() - guess.getTime();
  return new Date(guess.getTime() - diff).toISOString();
}
