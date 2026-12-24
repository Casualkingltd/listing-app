import { db } from "./db";
import { parcelType } from "./basics";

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
  "erase_months", // erase buyers' details from finished orders older than this many months (empty = off)
  "temu_erase_days", // the same for Temu orders, this many days after despatch (Temu wants them gone within 30; empty = off)
  "privacy_email", // contact address shown on the public privacy page
  "vary_titles", // "0" to give every account the same title (default on: each account gets a slightly different one)
  // Product defaults: filled in on every new product on Add product (each can still be changed there).
  // Country of origin uses customs_origin, so it is typed once for listings and customs.
  "pd_condition",
  "pd_material",
  "pd_target",
  "pd_care",
  "pd_handling_days",
  "pd_parcel_type", // Royal Mail parcel type new products start with (empty: own size, Evri price)
  "pd_size_l",
  "pd_size_w",
  "pd_size_h",
  "pd_size_unit",
  "pd_weight",
  "pd_weight_unit",
  "pd_photo_mode", // "original" or "auto": photos choice new products start with (the last one chosen)
  "pd_quantity", // quantity for new listings, also the stock level (empty = 10)
  // Stock control
  "stock_auto", // "1": each stock level follows sales speed once a day (fast sellers keep more)
  "stock_cover_days", // days of sales to keep listed (default 7)
  "stock_min", // lowest level when it follows sales speed (default 5)
  "stock_max", // highest level (default 50)
  "stock_alert_email", // "1": email stock alerts to the business email
  // Price check
  "reprice_min_profit", // lowest profit (£) after every cost that the price check goes down to (default 2)
  "reprice_beat_by", // £ under the cheapest competitor (default 0.05)
] as const;
export type SettingKey = (typeof SETTING_KEYS)[number];

export function getSettings(): Record<SettingKey, string> {
  const rows = db().prepare(`SELECT key, value FROM settings`).all() as { key: string; value: string }[];
  const map = Object.fromEntries(rows.map((r) => [r.key, r.value ?? ""]));
  return Object.fromEntries(SETTING_KEYS.map((k) => [k, map[k] ?? ""])) as Record<SettingKey, string>;
}

/** The general details every new product starts with on Add product. */
export type ProductDefaults = {
  condition: string; material: string; target: string; care: string; origin: string; handling_days: string;
  parcel_type: string;
  size: { l: string; w: string; h: string; unit: string };
  weight: { value: string; unit: string };
  quantity: string;
  photo_mode: "auto" | "original";
};
export function productDefaults(s = getSettings()): ProductDefaults {
  const type = parcelType(s.pd_parcel_type);
  const typed = { l: s.pd_size_l, w: s.pd_size_w, h: s.pd_size_h, unit: s.pd_size_unit || "cm" };
  // A parcel type saved without a size starts with that type's largest size.
  const size = type && ![typed.l, typed.w, typed.h].every((x) => Number(x) > 0) ? { l: String(type.cm[0]), w: String(type.cm[1]), h: String(type.cm[2]), unit: "cm" } : typed;
  return {
    condition: s.pd_condition, material: s.pd_material, target: s.pd_target, care: s.pd_care, origin: s.customs_origin, handling_days: s.pd_handling_days,
    parcel_type: type?.key ?? "",
    size,
    weight: { value: s.pd_weight, unit: s.pd_weight_unit || "g" },
    quantity: /^\d+$/.test(s.pd_quantity.trim()) ? s.pd_quantity.trim() : "10",
    photo_mode: s.pd_photo_mode === "original" ? "original" : "auto",
  };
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
