import { db } from "./db";
import { TO_BUY_FOR } from "./orders";
import { afterCutSql, cutArgs, NO_CUT, type Cut } from "./cutoff";

// Items sold that are not in Products, usually from listings made outside ListFlow. There is no stock count for them, so
// every unit in an order awaiting dispatch is bought. The seller says once which supplier an item comes from
// (unlisted_items), and each order line keeps the purchase order line it was bought on (order_items.po_line_id).

/** SQL: what tells one such order line (i) from another: its SKU, or its title when the shop gave no SKU. */
export const ITEM_KEY = `lower(trim(COALESCE(NULLIF(trim(i.sku), ''), i.title, '')))`;
/** SQL: this order line (i) is on a purchase order that still stands. */
export const BOUGHT = `EXISTS (SELECT 1 FROM po_lines bl JOIN purchase_orders bo ON bo.id = bl.po_id WHERE bl.id = i.po_line_id AND bo.status NOT IN ('deleted', 'cancelled'))`;

/** SQL: who this order line (i) is bought from: the supplier it was switched to, or the item's (u) usual one. */
const FROM = `CASE WHEN ${BOUGHT} THEN u.supplier_id ELSE COALESCE(i.buy_from, u.supplier_id) END`;

export type Unlisted = { key: string; sku: string; title: string; waiting: number; need: number; id: number | null; supplier_id: number | null; group_key: string | null };

/** Every item not in Products that an order awaiting dispatch needs, up to the cut-off. need: not on a purchase order yet.
 *  An item with some orders switched to another supplier comes once for each supplier. */
export function unlistedItems(cut: Cut = NO_CUT): Unlisted[] {
  return db()
    .prepare(
      `SELECT ${ITEM_KEY} AS key, COALESCE(MAX(i.sku), '') AS sku, COALESCE(MAX(i.title), '') AS title, SUM(i.qty) AS waiting,
         SUM(CASE WHEN ${BOUGHT} THEN 0 ELSE i.qty END) AS need, u.id, ${FROM} AS supplier_id, MAX(o.group_key) AS group_key
       FROM order_items i JOIN orders o ON o.id = i.order_id LEFT JOIN unlisted_items u ON u.key = ${ITEM_KEY}
       WHERE i.product_id IS NULL AND ${TO_BUY_FOR} AND NOT (${afterCutSql(cut)}) GROUP BY ${ITEM_KEY}, ${FROM} ORDER BY sku, title`,
    )
    .all(cutArgs(cut)) as Unlisted[];
}

/** Which supplier an item not in Products comes from, now and for later orders. null: not known after all. */
export function setUnlistedSupplier(key: string, supplierId: number | null) {
  if (supplierId) db().prepare(`INSERT INTO unlisted_items (key, supplier_id) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET supplier_id = excluded.supplier_id`).run(key, supplierId);
  else db().prepare(`DELETE FROM unlisted_items WHERE key = ?`).run(key);
}

/** Notes which waiting orders a purchase order line is for, oldest first, as far as its units go. Returns the units linked.
 *  supplierId: only orders bought from that supplier. */
export function linkToLine(lineId: number, key: string, units: number, cut: Cut = NO_CUT, supplierId: number | null = null): number {
  const d = db();
  const rows = d
    .prepare(
      `SELECT i.id, i.qty FROM order_items i JOIN orders o ON o.id = i.order_id LEFT JOIN unlisted_items u ON u.key = @key
       WHERE i.product_id IS NULL AND ${ITEM_KEY} = @key AND (@sup IS NULL OR COALESCE(i.buy_from, u.supplier_id) = @sup) AND ${TO_BUY_FOR} AND NOT (${afterCutSql(cut)}) AND NOT ${BOUGHT} ORDER BY o.id, i.id`,
    )
    .all({ key, sup: supplierId, ...cutArgs(cut) }) as { id: number; qty: number }[];
  let used = 0;
  for (const r of rows) {
    if (used + r.qty > units) break;
    d.prepare(`UPDATE order_items SET po_line_id = ? WHERE id = ?`).run(lineId, r.id);
    used += r.qty;
  }
  return used;
}

/** A line's quantity was lowered: the newest orders it no longer covers go back under To order. */
export function fitLine(lineId: number, units: number) {
  const d = db();
  const rows = d.prepare(`SELECT id, qty FROM order_items WHERE po_line_id = ? ORDER BY order_id, id`).all(lineId) as { id: number; qty: number }[];
  let used = 0;
  for (const r of rows) {
    if (used + r.qty <= units) used += r.qty;
    else d.prepare(`UPDATE order_items SET po_line_id = NULL WHERE id = ?`).run(r.id);
  }
}
