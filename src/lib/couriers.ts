import { db } from "./db";

// Each courier has a column layout: one line per CSV column, "Header = field".
// A field in quotes is fixed text, e.g. Parcels = "1".
// The presets are starting layouts: match the headers to each courier's own
// bulk-upload template once, in Settings → Shipping services, and they are kept.

export const FIELDS: Record<string, string> = {
  order_ref: "Order number",
  lf_no: "ListFlow order number, e.g. LF00065",
  units_sku: "Units x SKU, e.g. 1xCK16-BLK-XL",
  name: "Recipient name",
  address1: "Address line 1",
  address2: "Address line 2",
  address3: "Address line 3",
  town: "Town",
  county: "County",
  postcode: "Postcode",
  country: "Country code",
  email: "Email",
  phone: "Phone",
  order_date: "Order date",
  value: "Order value (£)",
  weight_g: "Weight (g)",
  weight_kg: "Weight (kg)",
  service: "Service",
  package: "Package size",
  description: "Item description",
  skus: "SKUs and quantities",
  units: "Total units",
  rows: "Stockroom rows",
  channel: "Selling account",
};

const PRESETS: { name: string; service: string; columns: string }[] = [
  {
    name: "Royal Mail Click & Drop",
    service: "Royal Mail Tracked 48",
    columns: `Order reference = lf_no
Reference 2 = units_sku
Full name = name
Address line 1 = address1
Address line 2 = address2
Address line 3 = address3
Town = town
County = county
Postcode = postcode
Country code = country
Email = email
Phone = phone
Order date = order_date
Order value = value
Weight (g) = weight_g
Package size = package
Shipping service = service
Channel = channel
SKUs = skus
Item description = description
Stock rows = rows`,
  },
  {
    name: "Evri",
    service: "Standard",
    columns: `Reference = lf_no
Reference 2 = units_sku
Recipient Name = name
Address Line 1 = address1
Address Line 2 = address2
Town = town
County = county
Postcode = postcode
Country = country
Email = email
Phone = phone
Weight (kg) = weight_kg
Contents = description
Value = value
Service = service`,
  },
  {
    name: "DPD",
    service: "Next Day",
    columns: `Customer Reference = lf_no
Reference 2 = units_sku
Contact Name = name
Address 1 = address1
Address 2 = address2
Town = town
County = county
Postcode = postcode
Country Code = country
Email = email
Mobile = phone
Number of Parcels = "1"
Weight (kg) = weight_kg
Contents = description
Value = value
Service = service`,
  },
  {
    name: "Parcelforce",
    service: "express48",
    columns: `Reference = lf_no
Reference 2 = units_sku
Recipient Name = name
Address Line 1 = address1
Address Line 2 = address2
Address Line 3 = address3
Town = town
County = county
Postcode = postcode
Country = country
Email = email
Phone = phone
Weight (kg) = weight_kg
Number of Items = "1"
Contents = description
Value = value
Service = service`,
  },
];

export type Courier = { id: number; name: string; default_service: string | null; columns: string; active: number; sort: number; shipping_account_id?: number | null; is_default?: number; service_code?: string | null; aliases?: string | null; favourite?: number };
export type CourierRule = {
  id: number;
  courier_id: number;
  account_id: number | null;
  min_weight_g: number | null;
  max_weight_g: number | null;
  min_value: number | null;
  max_value: number | null;
  postcode_prefix: string | null;
  sort: number;
};

export function ensureCouriers() {
  const n = (db().prepare(`SELECT COUNT(*) n FROM couriers`).get() as { n: number }).n;
  if (n) return;
  const ins = db().prepare(`INSERT INTO couriers (name, default_service, columns, sort) VALUES (?, ?, ?, ?)`);
  PRESETS.forEach((p, i) => ins.run(p.name, p.service, p.columns, i));
  db().prepare(`UPDATE couriers SET is_default = 1 WHERE id = (SELECT id FROM couriers WHERE name LIKE 'Evri%' ORDER BY sort, id LIMIT 1)`).run();
}

export function listCouriers(activeOnly = false): Courier[] {
  ensureCouriers();
  return db()
    .prepare(`SELECT * FROM couriers ${activeOnly ? "WHERE active = 1" : ""} ORDER BY sort, id`)
    .all() as Courier[];
}

export function getCourier(id: number): Courier | null {
  return (db().prepare(`SELECT * FROM couriers WHERE id = ?`).get(id) as Courier | undefined) ?? null;
}

export function listRules(): CourierRule[] {
  return db().prepare(`SELECT * FROM courier_rules ORDER BY sort, id`).all() as CourierRule[];
}

/** Parses "Header = field" lines. Unknown fields are kept as blank columns. */
export function parseColumns(text: string): { header: string; field: string | null; fixed: string | null }[] {
  return text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const i = l.lastIndexOf("=");
      if (i === -1) return { header: l, field: null, fixed: null };
      const header = l.slice(0, i).trim();
      const v = l.slice(i + 1).trim();
      const q = v.match(/^"(.*)"$/);
      if (q) return { header, field: null, fixed: q[1] };
      return { header, field: v in FIELDS ? v : null, fixed: null };
    });
}

/** Picks a courier for an order: first matching rule, else the default service, else the first active one. */
export function chooseCourier(o: { account_id: number | null; postcode: string | null; weight_g: number; value: number }, rules = listRules(), couriers = listCouriers(true)): number | null {
  const activeIds = new Set(couriers.map((c) => c.id));
  const pc = (o.postcode ?? "").toUpperCase().replace(/\s/g, "");
  for (const r of rules) {
    if (!activeIds.has(r.courier_id)) continue;
    if (r.account_id && r.account_id !== o.account_id) continue;
    if (r.min_weight_g != null && o.weight_g < r.min_weight_g) continue;
    if (r.max_weight_g != null && o.weight_g > r.max_weight_g) continue;
    if (r.min_value != null && o.value < r.min_value) continue;
    if (r.max_value != null && o.value > r.max_value) continue;
    if (r.postcode_prefix) {
      const prefixes = r.postcode_prefix.toUpperCase().split(/[,\s]+/).filter(Boolean);
      if (!prefixes.some((p) => pc.startsWith(p))) continue;
    }
    return r.courier_id;
  }
  // No rule matched: the default service (Evri unless you change it), else the first in the list.
  return couriers.find((c) => c.is_default)?.id ?? couriers[0]?.id ?? null;
}

const GENERIC = "Reference = lf_no\nReference 2 = units_sku\nName = name\nAddress 1 = address1\nAddress 2 = address2\nTown = town\nPostcode = postcode\nCountry = country\nEmail = email\nPhone = phone\nWeight (kg) = weight_kg\nContents = description\nValue = value";
const PRESET_FOR: Record<string, string> = { evri: "Evri", royalmail: "Royal Mail Click & Drop", dpd: "DPD", parcelforce: "Parcelforce" };

/** A courier's column layout: its own saved one, else its services', else the starting layout for that courier. */
export function courierColumns(a: { id: number; courier: string; columns?: string | null }): string {
  if (a.columns?.trim()) return a.columns;
  const svc = db().prepare(`SELECT columns FROM couriers WHERE shipping_account_id = ? ORDER BY sort, id LIMIT 1`).get(a.id) as { columns: string } | undefined;
  if (svc?.columns) return svc.columns;
  return PRESETS.find((p) => p.name === PRESET_FOR[a.courier])?.columns ?? GENERIC;
}
