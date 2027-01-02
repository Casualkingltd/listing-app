import { db } from "./db";
import { ITEM_KEY } from "./unlisted";

// Orders are grouped by supplier: an order whose items all come from one supplier sits in that
// supplier's group. Everything else (no supplier, unknown SKU, or items from several suppliers)
// goes to Miscellaneous. An order can be moved by hand to any supplier or custom group;
// orders.group_key then holds "s:<supplier id>", "g:<group id>" or "misc".

export type GroupKey = string; // "s:3", "g:2", "misc"
export type OrderGroup = { key: GroupKey; label: string; kind: "supplier" | "group" | "misc"; count: number };

export const MISC = "misc";

export function listOrderGroupNames() {
  return db().prepare(`SELECT id, name FROM order_groups ORDER BY name COLLATE NOCASE`).all() as { id: number; name: string }[];
}

export function addOrderGroup(name: string) {
  const n = name.trim().slice(0, 60);
  if (!n) return;
  db().prepare(`INSERT INTO order_groups (name) VALUES (?)`).run(n);
}

export function deleteOrderGroup(id: number) {
  db().prepare(`UPDATE orders SET group_key = NULL WHERE group_key = ?`).run(`g:${id}`);
  db().prepare(`DELETE FROM order_groups WHERE id = ?`).run(id);
}

/** Group of each order, by id. Pass ids, or omit to use every order still to ship. */
export function groupKeys(orderIds?: number[]): Map<number, GroupKey> {
  const d = db();
  const where = orderIds ? (orderIds.length ? `o.id IN (${orderIds.map(() => "?").join(",")})` : "0") : `o.status IN ('new','labelling')`;
  const rows = d
    .prepare(
      `SELECT o.id, o.group_key,
         (SELECT GROUP_CONCAT(DISTINCT COALESCE(i.buy_from, p.supplier_id, pp.supplier_id, u.supplier_id, 0)) FROM order_items i
            LEFT JOIN products p ON p.id = i.product_id LEFT JOIN products pp ON pp.id = p.parent_id
            LEFT JOIN unlisted_items u ON i.product_id IS NULL AND u.key = ${ITEM_KEY}
            WHERE i.order_id = o.id) AS sups
       FROM orders o WHERE ${where}`,
    )
    .all(...(orderIds ?? [])) as { id: number; group_key: string | null; sups: string | null }[];
  const m = new Map<number, GroupKey>();
  for (const r of rows) {
    if (r.group_key) m.set(r.id, r.group_key);
    else {
      const ids = (r.sups ?? "").split(",").filter(Boolean);
      m.set(r.id, ids.length === 1 && ids[0] !== "0" ? `s:${ids[0]}` : MISC);
    }
  }
  return m;
}

/** Supplier groups, custom groups and Miscellaneous, with how many orders each has awaiting dispatch. */
export function orderGroups(): OrderGroup[] {
  const counts = new Map<string, number>();
  for (const k of groupKeys().values()) counts.set(k, (counts.get(k) ?? 0) + 1);
  const sups = db().prepare(`SELECT id, name FROM suppliers ORDER BY name COLLATE NOCASE`).all() as { id: number; name: string }[];
  return [
    ...sups.map((s) => ({ key: `s:${s.id}`, label: s.name, kind: "supplier" as const, count: counts.get(`s:${s.id}`) ?? 0 })),
    ...listOrderGroupNames().map((g) => ({ key: `g:${g.id}`, label: g.name, kind: "group" as const, count: counts.get(`g:${g.id}`) ?? 0 })),
    { key: MISC, label: "Miscellaneous orders", kind: "misc" as const, count: counts.get(MISC) ?? 0 },
  ];
}

export function setGroup(orderIds: number[], key: string) {
  const ok = key === "" || key === MISC || /^[sg]:\d+$/.test(key);
  if (!ok) return;
  const st = db().prepare(`UPDATE orders SET group_key = ? WHERE id = ?`);
  for (const id of orderIds) st.run(key || null, id);
}
