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
