import { db } from "./db";

// What other suppliers charge for an item, and their code for it (item_suppliers). An item is "p:<product id>" or, when it is
// not in Products, "u:<its key>" (src/lib/unlisted.ts). A product's usual supplier is not kept here: its supplier, code and cost
// are on the product itself.

export type Offer = { supplier_id: number; code: string | null; cost: number | null };

export function offersFor(item: string): Map<number, Offer> {
  return new Map((db().prepare(`SELECT supplier_id, code, cost FROM item_suppliers WHERE item = ?`).all(item) as Offer[]).map((o) => [o.supplier_id, o]));
}

export function saveOffer(item: string, o: Offer) {
  if (!o.code && o.cost == null) db().prepare(`DELETE FROM item_suppliers WHERE item = ? AND supplier_id = ?`).run(item, o.supplier_id);
  else
    db()
      .prepare(`INSERT INTO item_suppliers (item, supplier_id, code, cost) VALUES (?, ?, ?, ?) ON CONFLICT(item, supplier_id) DO UPDATE SET code = excluded.code, cost = excluded.cost`)
      .run(item, o.supplier_id, o.code, o.cost);
}
