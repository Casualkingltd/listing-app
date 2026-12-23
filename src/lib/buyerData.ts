import fs from "node:fs";
import path from "node:path";
import { DATA_DIR, db, type User } from "./db";
import { audit } from "./audit";
import { BUYER_COLS } from "./secrets";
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

/** Erases buyers' details, and their saved labels, from finished orders: one order, or all older than some months. */
export function eraseBuyers(which: { id: number; ref: string } | { months: number }): number {
  const d = db();
  const [where, args] = "months" in which
    ? [`${FINISHED} AND order_date < datetime('now', ?)`, [`-${Math.max(1, Math.floor(which.months))} months`]]
    : [`${FINISHED} AND (id = ? OR order_ref = ?)`, [which.id, which.ref]];
  const rows = d.prepare(`SELECT id, label_file FROM orders WHERE ${where}`).all(...args) as { id: number; label_file: string | null }[];
  const wipe = d.prepare(`UPDATE orders SET ${WIPE} WHERE id = ?`);
  d.transaction(() => {
    for (const r of rows) wipe.run(r.id);
  })();
  for (const r of rows) if (r.label_file) fs.rmSync(path.join(DATA_DIR, "labels", path.basename(r.label_file)), { force: true });
  return rows.length;
}
