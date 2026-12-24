import { db } from "./db";
import { decrypt, encrypt } from "./secrets";
import { ensureCouriers } from "./couriers";

// Shipping accounts: your accounts with each courier. Several per courier are fine
// (e.g. two Evri accounts), and one of them is the default for new orders.
// "file" accounts get a shipping file to upload on the courier's website;
// "api" accounts are connected with the courier's API key.

export type CourierInfo = { key: string; label: string; api: "live" | "stored" | "none"; how: string; fields: { key: string; label: string; secret?: boolean }[]; optional?: { key: string; label: string }[] };

export const COURIERS: CourierInfo[] = [
  {
    key: "evri",
    label: "Evri",
    api: "live",
    how: "Ask your Evri account manager for API access (the Evri routing and labelling web service). They send a username, password, client ID and client name. Type them here, press Test connection, and labels then print straight from Orders with the tracking number filled in. Until then, orders go out as an Evri bulk-upload file from the Despatch page.",
    fields: [
      { key: "username", label: "API username" },
      { key: "password", label: "API password", secret: true },
      { key: "client_id", label: "Client ID" },
      { key: "client_name", label: "Client name" },
    ],
    optional: [{ key: "api_url", label: "API address (only if Evri gives you a different one)" }],
  },
  {
    key: "royalmail",
    label: "Royal Mail (Click & Drop)",
    api: "live",
    how: "In Click & Drop: Settings → Integrations → Add → Click & Drop API. Copy the API key it shows and paste it here. Orders are then sent to Click & Drop, labels print from here and tracking comes back by itself.",
    fields: [{ key: "api_key", label: "Click & Drop API key", secret: true }],
  },
  {
    key: "dpd",
    label: "DPD",
    api: "stored",
    how: "DPD gives API logins to account holders (ask your DPD depot or account manager). Until it is connected, orders go out as a DPD upload file.",
    fields: [{ key: "username", label: "API username" }, { key: "password", label: "API password", secret: true }],
  },
  { key: "parcelforce", label: "Parcelforce", api: "stored", how: "Parcelforce API access comes through your Parcelforce account manager. Until then, use the Parcelforce upload file.", fields: [{ key: "username", label: "Username" }, { key: "password", label: "Password", secret: true }] },
  { key: "yodel", label: "Yodel", api: "stored", how: "Yodel API access comes through your Yodel account manager. Until then, use a Yodel upload file.", fields: [{ key: "api_key", label: "API key", secret: true }] },
  { key: "dhl", label: "DHL", api: "stored", how: "DHL Parcel UK API access comes from DHL's developer portal with your account number.", fields: [{ key: "api_key", label: "API key", secret: true }] },
  { key: "ups", label: "UPS", api: "stored", how: "UPS API access comes from the UPS developer portal with your account number.", fields: [{ key: "client_id", label: "Client ID" }, { key: "client_secret", label: "Client secret", secret: true }] },
  { key: "fedex", label: "FedEx", api: "stored", how: "FedEx API access comes from the FedEx developer portal with your account number.", fields: [{ key: "client_id", label: "API key" }, { key: "client_secret", label: "Secret key", secret: true }] },
  { key: "other", label: "Other courier", api: "none", how: "Orders go out as a shipping file in the courier's own layout (set it under Shipping services).", fields: [] },
];

export const courierInfo = (key: string) => COURIERS.find((c) => c.key === key) ?? COURIERS[COURIERS.length - 1];

export type ShippingAccount = {
  id: number;
  columns?: string | null;
  courier: string;
  name: string;
  account_number: string | null;
  mode: "file" | "api";
  credentials: string | null;
  is_default: number;
  active: number;
  notes: string | null;
};

/** Evri is the default courier: the first time, an Evri account is made and set as default. */
export function ensureShippingAccounts() {
  const n = (db().prepare(`SELECT COUNT(*) n FROM shipping_accounts`).get() as { n: number }).n;
  if (n) return;
  ensureCouriers();
  const r = db().prepare(`INSERT INTO shipping_accounts (courier, name, mode, is_default) VALUES ('evri', 'Evri', 'file', 1)`).run();
  // Link the Evri service (file layout) to it and make it the default service.
  const evri = db().prepare(`SELECT id FROM couriers WHERE name LIKE 'Evri%' ORDER BY sort, id LIMIT 1`).get() as { id: number } | undefined;
  if (evri) {
    db().prepare(`UPDATE couriers SET shipping_account_id = ? WHERE id = ?`).run(Number(r.lastInsertRowid), evri.id);
    if (!(db().prepare(`SELECT 1 FROM couriers WHERE is_default = 1`).get())) db().prepare(`UPDATE couriers SET is_default = 1 WHERE id = ?`).run(evri.id);
  }
}

export function listShippingAccounts(): ShippingAccount[] {
  ensureShippingAccounts();
  return db().prepare(`SELECT * FROM shipping_accounts ORDER BY is_default DESC, courier, name`).all() as ShippingAccount[];
}

export function getShippingAccount(id: number): ShippingAccount | null {
  return (db().prepare(`SELECT * FROM shipping_accounts WHERE id = ?`).get(id) as ShippingAccount | undefined) ?? null;
}

/** For the activity log. No id means the key from the hosting settings. */
export const shippingAccountName = (id: number | null) => (id && getShippingAccount(id)?.name) || "Default account";

export function shippingCreds(a: ShippingAccount | null): Record<string, string> {
  try {
    return (a && decrypt<Record<string, string>>(a.credentials)) || {};
  } catch {
    return {};
  }
}

export function saveShippingAccount(input: { id?: number | null; courier: string; name: string; account_number?: string; notes?: string; active?: boolean; creds?: Record<string, string> }) {
  const info = courierInfo(input.courier);
  const prev = input.id ? getShippingAccount(input.id) : null;
  // Secret boxes left empty keep what was saved before.
  const creds = { ...shippingCreds(prev) };
  for (const f of [...info.fields, ...(info.optional ?? [])]) {
    const v = (input.creds?.[f.key] ?? "").trim();
    if (v) creds[f.key] = v;
  }
  const hasCreds = info.fields.length > 0 && info.fields.every((f) => creds[f.key]);
  const mode = hasCreds ? "api" : "file";
  const enc = Object.keys(creds).length ? encrypt(creds) : null;
  if (prev) {
    db()
      .prepare(`UPDATE shipping_accounts SET courier = ?, name = ?, account_number = ?, notes = ?, active = ?, credentials = ?, mode = ? WHERE id = ?`)
      .run(input.courier, input.name, input.account_number || null, input.notes || null, input.active === false ? 0 : 1, enc, mode, prev.id);
    return prev.id;
  }
  const first = !(db().prepare(`SELECT 1 FROM shipping_accounts`).get());
  const r = db()
    .prepare(`INSERT INTO shipping_accounts (courier, name, account_number, notes, credentials, mode, is_default) VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(input.courier, input.name, input.account_number || null, input.notes || null, enc, mode, first ? 1 : 0);
  return Number(r.lastInsertRowid);
}

export function forgetShippingCreds(id: number) {
  db().prepare(`UPDATE shipping_accounts SET credentials = NULL, mode = 'file' WHERE id = ?`).run(id);
}

export function setDefaultShippingAccount(id: number) {
  db().transaction(() => {
    db().prepare(`UPDATE shipping_accounts SET is_default = (id = ?)`).run(id);
    // The default service follows: the first service linked to this account.
    const svc = db().prepare(`SELECT id FROM couriers WHERE shipping_account_id = ? AND active = 1 ORDER BY sort, id LIMIT 1`).get(id) as { id: number } | undefined;
    if (svc) db().prepare(`UPDATE couriers SET is_default = (id = ?)`).run(svc.id);
  })();
}

export function deleteShippingAccount(id: number) {
  const wasDefault = getShippingAccount(id)?.is_default;
  db().prepare(`DELETE FROM shipping_accounts WHERE id = ?`).run(id);
  if (wasDefault) {
    const next = db().prepare(`SELECT id FROM shipping_accounts ORDER BY id LIMIT 1`).get() as { id: number } | undefined;
    if (next) setDefaultShippingAccount(next.id);
  }
}

/** Click & Drop API keys: from Royal Mail shipping accounts, else the CLICKDROP_API_KEY hosting setting. */
export function clickDropKeys(): { accountId: number | null; key: string; isDefault: boolean }[] {
  const out = (db().prepare(`SELECT * FROM shipping_accounts WHERE courier = 'royalmail' AND active = 1 AND credentials IS NOT NULL ORDER BY is_default DESC, id`).all() as ShippingAccount[])
    .map((a) => ({ accountId: a.id as number | null, key: shippingCreds(a).api_key ?? "", isDefault: !!a.is_default }))
    .filter((k) => k.key);
  if (!out.length && process.env.CLICKDROP_API_KEY) out.push({ accountId: null, key: process.env.CLICKDROP_API_KEY, isDefault: true });
  return out;
}

/** Evri accounts connected with their API, default first. */
export function evriApiAccounts(): ShippingAccount[] {
  return (db().prepare(`SELECT * FROM shipping_accounts WHERE courier = 'evri' AND mode = 'api' AND active = 1 ORDER BY is_default DESC, id`).all() as ShippingAccount[]);
}

/** The shipping account an order's labels go through: its service's account, else the default account. */
export function shippingAccountForOrder(orderId: number): ShippingAccount | null {
  const r = db()
    .prepare(`SELECT c.shipping_account_id FROM orders o LEFT JOIN couriers c ON c.id = o.courier_id WHERE o.id = ?`)
    .get(orderId) as { shipping_account_id: number | null } | undefined;
  const own = r?.shipping_account_id ? getShippingAccount(r.shipping_account_id) : null;
  if (own && own.active) return own;
  return (db().prepare(`SELECT * FROM shipping_accounts WHERE is_default = 1 AND active = 1`).get() as ShippingAccount | undefined) ?? null;
}
