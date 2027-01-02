import { db } from "./db";
import { saveBulkCost } from "./bulkCost";
import { offersFor, saveOffer, type Offer } from "./itemSuppliers";
import { TO_BUY_FOR } from "./orders";
import { deletePO, draftPO, editPO, FOR_ORDERS, getPO, insertPO, lineOf, PHOTO_SQL, shortfallOf, SUPPLIER_SQL, SWITCHED, UNSENT, updateDrafts, type FullPO } from "./purchasing";
import { setSupplierOos } from "./stockControl";
import { ITEM_KEY, setUnlistedSupplier } from "./unlisted";

// Buying an item from another supplier, because of price or stock: for some waiting orders only (order_items.buy_from),
// from now on (the product's own supplier), or a line that is already on a purchase order.

export type BuyOrder = { id: number; order_id: number; order_ref: string; order_date: string; qty: number; supplier_id: number | null };
export type BuyItem = {
  item: string;
  sku: string;
  title: string;
  photo: string | null;
  /** its usual supplier, and that one's code and cost */
  usual: number | null;
  code: string | null;
  cost: number | null;
  oos: boolean;
  /** how many other sizes and colours its main product has */
  sizes: number;
  orders: BuyOrder[];
  offers: Map<number, Offer>;
};

/** SQL: this order line (i) is on a purchase order the supplier already has. On one not sent yet it can still be switched. */
const WITH_SUPPLIER = `EXISTS (SELECT 1 FROM po_lines bl JOIN purchase_orders po ON po.id = bl.po_id WHERE bl.id = i.po_line_id AND po.status NOT IN ('deleted', 'cancelled') AND NOT (po.status = 'open' AND ${UNSENT}))`;

/** The lines of unsent purchase orders with this item, and the units on them for waiting orders. */
const unsentLines = (id: number, notFrom = 0) =>
  db().prepare(`SELECT l.id, l.po_id, l.qty, ${FOR_ORDERS} AS n FROM po_lines l JOIN purchase_orders po ON po.id = l.po_id WHERE l.product_id = ? AND po.supplier_id != ? AND l.received_qty = 0 AND po.status = 'open' AND ${UNSENT} ORDER BY l.id`).all(id, notFrom) as UnsentLine[];
type UnsentLine = { id: number; po_id: number; qty: number; n: number };

/** Takes units off an unsent purchase order, as they are bought from someone else. An order with nothing left on it goes. */
function takeOff(l: UnsentLine, units: number) {
  const q = Math.min(units, l.n);
  if (q <= 0) return 0;
  if (q >= l.qty && getPO(l.po_id)!.lines.length === 1) deletePO(l.po_id);
  else editPO(l.po_id, { [l.id]: l.qty - q }, null, true);
  return q;
}

const productOf = (item: string) => (item.startsWith("p:") ? Number(item.slice(2)) : null);

/** An item, who it can be bought from, and the waiting orders it is still to be bought for. */
export function buyItem(item: string): BuyItem | null {
  const d = db();
  const id = productOf(item);
  const waiting = `FROM order_items i JOIN orders o ON o.id = i.order_id WHERE ${TO_BUY_FOR} AND NOT ${WITH_SUPPLIER}`;
  const cols = `i.id, i.order_id, o.order_ref, o.order_date, i.qty, i.buy_from AS supplier_id`;
  const offers = offersFor(item);
  if (id == null) {
    if (!item.startsWith("u:")) return null;
    const key = item.slice(2);
    const own = d.prepare(`SELECT COALESCE(MAX(i.sku), '') AS sku, COALESCE(MAX(i.title), '') AS title, COUNT(*) AS n FROM order_items i WHERE i.product_id IS NULL AND ${ITEM_KEY} = ?`).get(key) as { sku: string; title: string; n: number };
    if (!own.n) return null;
    const usual = (d.prepare(`SELECT supplier_id FROM unlisted_items WHERE key = ?`).get(key) as { supplier_id: number } | undefined)?.supplier_id ?? null;
    const orders = (d.prepare(`SELECT ${cols} ${waiting} AND i.product_id IS NULL AND ${ITEM_KEY} = ? ORDER BY o.id DESC`).all(key) as BuyOrder[]).map((o) => ({ ...o, supplier_id: o.supplier_id ?? usual }));
    const o = usual ? offers.get(usual) : undefined;
    return { item, sku: own.sku, title: own.title, photo: null, usual, code: o?.code ?? null, cost: o?.cost ?? null, oos: false, sizes: 0, orders, offers };
  }
  const p = d
    .prepare(
      `SELECT p.sku, p.title, p.supplier_sku AS code, COALESCE(p.cost_price, pp.cost_price) AS cost, p.supplier_oos AS oos, ${SUPPLIER_SQL} AS usual, ${PHOTO_SQL} AS photo,
         (SELECT COUNT(*) FROM products k WHERE k.parent_id = p.parent_id AND k.id != p.id) AS sizes
       FROM products p LEFT JOIN products pp ON pp.id = p.parent_id WHERE p.id = ? AND NOT EXISTS (SELECT 1 FROM products c WHERE c.parent_id = p.id)`,
    )
    .get(id) as { sku: string; title: string | null; code: string | null; cost: number | null; oos: number; usual: number | null; photo: string | null; sizes: number } | undefined;
  if (!p) return null;
  // Stock and purchase orders cover the oldest orders; what is still to buy is for the newest, after any already switched.
  let need = shortfallOf(id) + unsentLines(id).reduce((n, l) => n + l.n, 0);
  const orders: BuyOrder[] = [];
  for (const o of d.prepare(`SELECT ${cols} ${waiting} AND i.product_id = ? ORDER BY ${SWITCHED} DESC, o.id DESC`).all(id) as BuyOrder[]) {
    if (need <= 0) break;
    need -= o.qty;
    orders.push({ ...o, supplier_id: o.supplier_id ?? p.usual });
  }
  return { item, ...p, title: p.title ?? "", oos: !!p.oos, orders, offers };
}

/** Saves other suppliers' codes and prices for an item, as typed next to each. */
export function savePrices(item: string, typed: Offer[]) {
  const it = buyItem(item);
  if (!it) return;
  for (const o of typed) if (!productOf(item) || o.supplier_id !== it.usual) saveOffer(item, o); // a product's own are changed on the product
}

/** Buys an item from another supplier for these order lines only. */
export function switchOrders(item: string, supplierId: number, orderItems: number[]) {
  const it = buyItem(item);
  if (!it) return 0;
  const cost = supplierId === it.usual ? it.cost : it.offers.get(supplierId)?.cost ?? null;
  // Profit of these orders is worked out with what this supplier charges, when that is known.
  const st = db().prepare(`UPDATE order_items SET buy_from = ?, po_line_id = NULL, unit_cost = COALESCE(?, unit_cost) WHERE id = ?`);
  const rows = it.orders.filter((o) => orderItems.includes(o.id) && o.supplier_id !== supplierId);
  const d = db();
  d.transaction(() => {
    const id = productOf(item);
    // What is on an unsent purchase order comes off it first: each order's own line, then any other.
    let free = id == null ? 0 : rows.reduce((n, o) => n + o.qty, 0) - shortfallOf(id);
    for (const o of rows) {
      const l = d.prepare(`SELECT l.id, l.po_id, l.qty, ${FOR_ORDERS} AS n FROM po_lines l JOIN purchase_orders po ON po.id = l.po_id WHERE l.id = (SELECT po_line_id FROM order_items WHERE id = ?) AND po.status = 'open' AND ${UNSENT}`).get(o.id) as UnsentLine | undefined;
      st.run(supplierId === it.usual && !it.oos ? null : supplierId, cost, o.id);
      if (l) free -= takeOff(l, id == null ? o.qty : Math.min(o.qty, free));
    }
    if (id != null) for (const l of unsentLines(id, supplierId)) if (free > 0) free -= takeOff(l, free);
    updateDrafts(); // on the new supplier's unsent order, if it has one
  })();
  return rows.reduce((n, o) => n + o.qty, 0);
}

/** Makes this the item's usual supplier. Its old one's code and cost are remembered, in case it goes back. Selling prices stay. */
export function switchAlways(item: string, supplierId: number, allSizes = false) {
  const d = db();
  const it = buyItem(item);
  if (!it) return;
  const id = productOf(item);
  d.transaction(() => {
    // Everything still to buy for waiting orders goes with it.
    switchOrders(item, supplierId, it.orders.map((o) => o.id));
    if (id == null) return setUnlistedSupplier(item.slice(2), supplierId);
    const typed = it.offers.get(supplierId);
    const family = d.prepare(`SELECT k.id, k.parent_id, k.supplier_sku, COALESCE(k.cost_price, pp.cost_price) AS cost_price, k.supplier_oos, COALESCE(k.supplier_id, pp.supplier_id) AS supplier_id FROM products k LEFT JOIN products pp ON pp.id = k.parent_id
      WHERE k.id = @id OR (@all = 1 AND (k.parent_id = @parent OR k.id = @parent))`);
    const parent = (d.prepare(`SELECT parent_id FROM products WHERE id = ?`).get(id) as { parent_id: number | null }).parent_id;
    for (const p of family.all({ id, all: allSizes && parent ? 1 : 0, parent }) as { id: number; parent_id: number | null; supplier_sku: string | null; cost_price: number | null; supplier_oos: number; supplier_id: number | null }[]) {
      if (p.supplier_id === supplierId) continue;
      const key = `p:${p.id}`;
      const main = parent != null && p.id === parent;
      const o = offersFor(key).get(supplierId);
      const cost = o?.cost ?? (main ? null : typed?.cost ?? null); // one price typed for all sizes, unless a size has its own
      if (p.supplier_id && !main) saveOffer(key, { supplier_id: p.supplier_id, code: p.supplier_sku, cost: p.cost_price });
      d.prepare(`UPDATE products SET supplier_id = ?, supplier_sku = ?, updated_at = datetime('now') WHERE id = ?`).run(supplierId, o?.code ?? null, p.id);
      d.prepare(`DELETE FROM item_suppliers WHERE item = ? AND supplier_id = ?`).run(key, supplierId); // it is on the product now
      if (cost != null && !main) saveBulkCost({ ids: [p.id], cost: String(cost), onlyMissing: false });
      if (p.supplier_oos) setSupplierOos(p.id, false, null);
      d.prepare(`UPDATE order_items SET buy_from = NULL WHERE id IN (SELECT i.id FROM order_items i WHERE i.product_id = ? AND i.buy_from = ? AND ${SWITCHED})`).run(p.id, supplierId);
    }
  })();
}

/** Moves what has not come yet of a purchase order line to another supplier: on that one's unsent purchase order, or a new one. Nothing is sent. Returns both orders, or null when it can't be moved. */
export function moveLine(lineId: number, supplierId: number): { from: FullPO; to: FullPO; gone: boolean } | null {
  const d = db();
  const at = d.prepare(`SELECT po_id FROM po_lines WHERE id = ?`).get(lineId) as { po_id: number } | undefined;
  const from = at && getPO(at.po_id);
  const l = from?.lines.find((x) => x.id === lineId);
  if (!from || !l || from.status !== "open" || from.supplier_id === supplierId || l.qty <= l.received_qty) return null;
  const units = l.qty - l.received_qty;
  let to = 0;
  d.transaction(() => {
    to = draftPO(supplierId) ?? insertPO(supplierId, null);
    const item = itemOfLine(l);
    const own = l.product_id ? (d.prepare(`SELECT p.supplier_sku AS code, p.cost_price AS cost, ${SUPPLIER_SQL} AS usual FROM products p LEFT JOIN products pp ON pp.id = p.parent_id WHERE p.id = ?`).get(l.product_id) as { code: string | null; cost: number | null; usual: number | null }) : null;
    const o = own?.usual === supplierId ? own : offersFor(item).get(supplierId);
    const line = lineOf(to, l) ?? Number(
      d.prepare(`INSERT INTO po_lines (po_id, product_id, sku, supplier_sku, title, stock_location, qty, unit_cost, by_hand) SELECT ?, product_id, sku, ?, title, stock_location, 0, ?, 0 FROM po_lines WHERE id = ?`).run(to, o?.code ?? null, o?.cost ?? null, lineId).lastInsertRowid,
    );
    d.prepare(`UPDATE po_lines SET added = ${FOR_ORDERS} + (SELECT MIN(@units, ${FOR_ORDERS}) FROM po_lines WHERE id = @from), qty = qty + @units, typed_at = NULL, topped_at = datetime('now'), by_hand = MAX(by_hand, (SELECT by_hand FROM po_lines WHERE id = @from)) WHERE id = @to`).run({ units, from: lineId, to: line });
    // The orders it was for go with it, oldest ones first served by what has come.
    let here = l.received_qty;
    for (const r of d.prepare(`SELECT id, qty FROM order_items WHERE po_line_id = ? ORDER BY order_id, id`).all(lineId) as { id: number; qty: number }[]) {
      if (r.qty <= here) here -= r.qty;
      else d.prepare(`UPDATE order_items SET po_line_id = ?, buy_from = ?, unit_cost = COALESCE(?, unit_cost) WHERE id = ?`).run(line, supplierId, o?.cost ?? null, r.id);
    }
    if (l.received_qty) d.prepare(`UPDATE po_lines SET qty = received_qty WHERE id = ?`).run(lineId);
    else if (from.lines.length > 1) d.prepare(`DELETE FROM po_lines WHERE id = ?`).run(lineId);
    d.prepare(`UPDATE purchase_orders SET edited_at = datetime('now') WHERE id IN (?, ?)`).run(from.id, to);
    if (!l.received_qty && from.lines.length === 1) deletePO(from.id);
    else if (!(d.prepare(`SELECT 1 FROM po_lines WHERE po_id = ? AND qty > received_qty`).get(from.id))) d.prepare(`UPDATE purchase_orders SET status = 'received', received_at = datetime('now') WHERE id = ?`).run(from.id);
  })();
  return { from, to: getPO(to)!, gone: !l.received_qty && from.lines.length === 1 };
}

/** The item a purchase order line is for. */
export const itemOfLine = (l: { product_id: number | null; sku: string; title: string | null }) => (l.product_id ? `p:${l.product_id}` : `u:${(l.sku.trim() || l.title || "").trim().toLowerCase()}`);

/** The items of these orders that are still to be bought, to switch whole orders. */
export function itemsOfOrders(orderIds: number[]): (BuyItem & { ticked: BuyOrder[] })[] {
  const keys = new Set(
    (db().prepare(`SELECT i.product_id, ${ITEM_KEY} AS key FROM order_items i JOIN orders o ON o.id = i.order_id WHERE i.order_id IN (${orderIds.map(() => "?").join(",") || "NULL"}) AND ${TO_BUY_FOR}`).all(...orderIds) as { product_id: number | null; key: string }[]).map((r) => (r.product_id ? `p:${r.product_id}` : `u:${r.key}`)),
  );
  return [...keys].flatMap((k) => {
    const it = buyItem(k);
    const ticked = it?.orders.filter((o) => orderIds.includes(o.order_id)) ?? [];
    return it && ticked.length ? [{ ...it, ticked }] : [];
  });
}
