import fs from "node:fs";
import path from "node:path";
import { DATA_DIR, db, type User } from "./db";
import { audit } from "./audit";
import { BUYER_COLS, readBuyer } from "./secrets";
import { idFromOrderNo } from "./orderNo";
import { requireUser } from "./users";

// Who can see buyers' details, and erasing them from old orders.

export const canSeeBuyers = (u: User) => !!u.is_admin || !!u.see_buyers;
export const NO_ACCESS = "Your login cannot see buyers' details. An admin can change this on Settings, Users.";

/** The signed-in person if they may see buyers' details, else null (and the try is logged). */
export async function buyerAccess(what: string): Promise<User | null> {
  const u = await requireUser();
  if (canSeeBuyers(u)) return u;
  await audit("blocked", u, what);
  return null;
}

/** An order with the buyer's details covered. Empty ones stay empty, so "address incomplete" still shows. */
export function hideBuyer<T extends object>(row: T): T {
  const r = row as Record<string, unknown>;
  for (const k of BUYER_COLS) if (r[k]) r[k] = "Hidden";
  return row;
}

const WIPE = `buyer_name = 'Erased', address1 = NULL, address2 = NULL, address3 = NULL, city = NULL, county = NULL, postcode = NULL, phone = NULL, email = NULL, label_file = NULL`;
const FINISHED = `status IN ('shipped','cancelled','deleted') AND buyer_name IS NOT 'Erased'`;

/** Orders from Temu, also after its account was taken off ListFlow. */
const TEMU = `(account_id IN (SELECT id FROM accounts WHERE channel = 'temu') OR (account_id IS NULL AND channel_label = 'Temu'))`;
const marks = (n: unknown[]) => n.map(() => "?").join(",") || "NULL";

/** Erases buyers' details, and their saved labels, from finished orders: one order, some orders, all older than some months, or Temu's some days after despatch. */
export function eraseBuyers(which: { id: number; ref: string } | { ids: number[] } | { months: number } | { temuDays: number }): number {
  const d = db();
  const [where, args]: [string, unknown[]] =
    "months" in which ? [`${FINISHED} AND order_date < datetime('now', ?)`, [`-${Math.max(1, Math.floor(which.months))} months`]]
    : "temuDays" in which ? [`${FINISHED} AND ${TEMU} AND COALESCE(shipped_at, order_date) < datetime('now', ?)`, [`-${Math.max(1, Math.floor(which.temuDays))} days`]]
    : "ids" in which ? [`${FINISHED} AND id IN (${marks(which.ids)})`, which.ids]
    : [`${FINISHED} AND (id = ? OR order_ref = ?)`, [which.id, which.ref]];
  const rows = d.prepare(`SELECT id, label_file FROM orders WHERE ${where}`).all(...args) as { id: number; label_file: string | null }[];
  const wipe = d.prepare(`UPDATE orders SET ${WIPE} WHERE id = ?`);
  d.transaction(() => {
    for (const r of rows) wipe.run(r.id);
  })();
  for (const r of rows) if (r.label_file) fs.rmSync(path.join(DATA_DIR, "labels", path.basename(r.label_file)), { force: true });
  return rows.length;
}

/** Temu orders over 30 days old that nobody marked as despatched or cancelled: these are never erased by themselves. */
export function openTemuOrders(): number {
  return (db().prepare(`SELECT COUNT(*) n FROM orders WHERE ${TEMU} AND status NOT IN ('shipped','cancelled','deleted') AND order_date < datetime('now', '-30 days')`).get() as { n: number }).n;
}

export type BuyerOrder = { id: number; order_ref: string; order_date: string; status: string; account: string | null; total: number | null; tracking_number: string | null; country: string | null } & Record<(typeof BUYER_COLS)[number], string | null>;
const BUYER_ORDER = `SELECT o.id, o.order_ref, o.order_date, o.status, COALESCE(a.name, o.channel_label) AS account, o.total, o.tracking_number, o.country, ${BUYER_COLS.map((c) => `o.${c}`).join(", ")}
  FROM orders o LEFT JOIN accounts a ON a.id = o.account_id`;

/** One person's orders, for when they ask what is kept about them: by name, email, phone, postcode or order number. Deleted orders too. */
export function findBuyerOrders(q: string): BuyerOrder[] {
  const text = q.trim().toLowerCase();
  if (text.length < 3) return [];
  const bare = (v: string | null) => (v ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
  // 07700 900123 and +44 7700 900123 are the same phone.
  const phone = (v: string | null) => (v ?? "").replace(/\D/g, "").replace(/^(0044|44|0)/, "");
  const wanted = phone(/^[\d\s()+-]+$/.test(q.trim()) ? q : "");
  const own = idFromOrderNo(q);
  return (db().prepare(`${BUYER_ORDER} ORDER BY o.order_date DESC, o.id DESC`).all() as BuyerOrder[])
    .map(readBuyer)
    .filter(
      (o) =>
        o.id === own || o.order_ref.toLowerCase() === text || (o.email ?? "").toLowerCase() === text || (o.buyer_name !== "Erased" && (o.buyer_name ?? "").toLowerCase().includes(text)) ||
        (bare(text) !== "" && bare(o.postcode) === bare(text)) || (wanted.length >= 7 && phone(o.phone) === wanted),
    )
    .slice(0, 200);
}

export function buyerOrdersById(ids: number[]): BuyerOrder[] {
  return (db().prepare(`${BUYER_ORDER} WHERE o.id IN (${marks(ids)}) ORDER BY o.order_date DESC`).all(...ids) as BuyerOrder[]).map(readBuyer);
}
