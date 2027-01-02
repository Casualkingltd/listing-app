import fs from "node:fs";
import { db } from "./db";
import { imagePath } from "./images";
import { OFF_STOCK, TO_BUY_FOR } from "./orders";
import { PHOTO_SQL, SWITCHED } from "./purchasing";
import { ITEM_KEY } from "./unlisted";
import { variantLabel } from "./variants";

// The packing list: every order waiting to be packed, under the place its goods come from (one supplier's
// purchase orders, or our own stock), so the pile picked up with a purchase order is packed in one go.
//
// Where each unit comes from is worked out per SKU, newest sale first, with the same numbers the purchase orders use:
//   1. units sold but on no purchase order yet (what the To order tab shows): the newest sales;
//   2. units on open purchase orders, not booked in yet: the sales before those;
//   3. units booked in from a purchase order: sales that were already in when that order was made;
//   4. everything else was covered by stock in hand.

export type Source =
  | { kind: "po"; poId: number; supplierId: number }
  | { kind: "stock" }
  | { kind: "toorder"; supplierId: number }
  | { kind: "check" }; // SKU not in Products, or short with no supplier set

export type Piece = { source: Source; qty: number };
export type PackLine = { itemId: number; sku: string; title: string; row: string; variant: string; photo: string | null; qty: number; oos: boolean; pieces: Piece[] };
export type PackOrder = { id: number; orderDate: string; shipped: boolean; lines: PackLine[] };

/** One line of a purchase order (sent: already packed or dispatched; spare: for no order, so it goes on the shelf), with where every unit of it goes. The numbers always add up to qty. */
export type PoCheck = { sku: string; supplierSku: string; title: string; qty: number; here: number; mixed: number; waiting: number; sent: number; notShown: number; spare: number };
export type PoSummary = { id: number; poNumber: string; status: string; qty: number; lines: PoCheck[] };

export type SupplierSection = { supplierId: number; name: string; orders: PackOrder[]; pos: PoSummary[]; asideFor: { box: string; sku: string; qty: number }[] };
export type PackingList = {
  suppliers: SupplierSection[];
  stock: PackOrder[];
  stockAside: { box: string; sku: string; row: string; qty: number }[];
  /** Goods from more than one place: each has a numbered box (M1, M2...) that the pieces are put aside in. */
  mixed: (PackOrder & { box: string })[];
  waiting: PackOrder[];
  check: PackOrder[];
  /** Every order that can be packed, in the order it is printed. */
  ids: number[];
  supplierNames: Map<number, string>;
};

const nat = (a: string, b: string) => a.localeCompare(b, "en-GB", { numeric: true, sensitivity: "base" });
const marks = (a: unknown[]) => a.map(() => "?").join(",") || "NULL";
const units = (o: PackOrder) => o.lines.reduce((a, l) => a + l.qty, 0);

type Item = { id: number; order_id: number; product_id: number | null; sku: string | null; title: string | null; qty: number; order_date: string; created_at: string; status: string };
type Prod = { id: number; sku: string; title: string | null; stock_location: string | null; stock_qty: number; keep_qty: number | null; supplier_oos: number; supplier_id: number | null; variant: string | null; photo: string | null };
type Line = { id: number; po_id: number; product_id: number | null; sku: string; supplier_sku: string | null; title: string | null; qty: number; received_qty: number; status: string; supplier_id: number; created_at: string };

/** Splits every sale of these products between purchase orders, stock and "not ordered yet". Keyed by order item id. */
function allocate(productIds: number[]) {
  const d = db();
  const out = new Map<number, { source: Source; qty: number; poLineId?: number }[]>();
  if (!productIds.length) return out;
  const prods = d.prepare(`SELECT p.id, p.stock_qty, p.keep_qty, p.supplier_oos, COALESCE(p.supplier_id, pp.supplier_id) AS supplier_id FROM products p LEFT JOIN products pp ON pp.id = p.parent_id WHERE p.id IN (${marks(productIds)})`).all(...productIds) as Prod[];
  // Sales that are off stock, deleted ones too when their units were not given back.
  const sales = d
    .prepare(
      `SELECT i.id, i.product_id, i.qty, o.created_at, ${TO_BUY_FOR} AS waiting, i.po_line_id, CASE WHEN ${SWITCHED} THEN i.buy_from END AS switched FROM order_items i JOIN orders o ON o.id = i.order_id
       WHERE i.product_id IN (${marks(productIds)}) AND ${OFF_STOCK}
       ORDER BY replace(o.order_date, 'T', ' ') DESC, o.id DESC, i.id DESC`,
    )
    .all(...productIds) as { id: number; product_id: number; qty: number; created_at: string; waiting: number; po_line_id: number | null; switched: number | null }[];
  const poLines = d
    .prepare(
      `SELECT l.*, po.status, po.supplier_id, COALESCE(l.topped_at, po.created_at) AS created_at FROM po_lines l JOIN purchase_orders po ON po.id = l.po_id
       WHERE l.product_id IN (${marks(productIds)}) ORDER BY po.created_at DESC, po.id DESC, l.id DESC`,
    )
    .all(...productIds) as Line[];
  const by = <T extends { product_id: number | null }>(rows: T[]) => {
    const m = new Map<number, T[]>();
    for (const r of rows) m.set(r.product_id!, [...(m.get(r.product_id!) ?? []), r]);
    return m;
  };
  const salesBy = by(sales);
  const linesBy = by(poLines);

  for (const p of prods) {
    const left = (salesBy.get(p.id) ?? []).map((s) => ({ ...s, left: s.qty }));
    const ls = linesBy.get(p.id) ?? [];
    // Orders still waiting for their goods come before dispatched ones.
    const first = [...left.filter((s) => s.waiting), ...left.filter((s) => !s.waiting)];
    const take = (n: number, source: Source, poLineId?: number, madeBy?: string, only?: (s: (typeof left)[number]) => boolean) => {
      for (const s of (madeBy ? left : first).filter(only ?? (() => true))) {
        if (n <= 0) break;
        if (!s.left || (madeBy && s.created_at > madeBy)) continue;
        const q = Math.min(n, s.left);
        s.left -= q;
        n -= q;
        out.set(s.id, [...(out.get(s.id) ?? []), { source, qty: q, poLineId }]);
      }
    };
    const open = ls.filter((l) => l.status === "open").map((l) => ({ l, n: l.qty - l.received_qty }));
    const onOrder = open.reduce((a, x) => a + x.n, 0);
    // Units sold and not in hand yet: the same sum the purchase orders are made from.
    const all = Math.max(0, Math.max(p.keep_qty ?? 0, 0) - p.stock_qty);
    const waiting = left.reduce((a, s) => a + (s.waiting ? s.qty : 0), 0);
    // Beyond what waiting orders need and what is on order: dispatched without a purchase order, so not bought again.
    const short = all - Math.max(0, all - onOrder - waiting);
    // Orders switched to another supplier wait for that one.
    let toBuy = Math.max(0, short - onOrder);
    for (const s of first.filter((x) => x.waiting && x.switched)) {
      const q = Math.min(toBuy, s.left);
      take(q, { kind: "toorder", supplierId: s.switched! }, undefined, undefined, (x) => x === s);
      toBuy -= q;
    }
    if (!p.supplier_oos) take(toBuy, p.supplier_id ? { kind: "toorder", supplierId: p.supplier_id } : { kind: "check" });
    let coming = Math.min(short, onOrder);
    for (const x of open) {
      // The orders a line was made for come first.
      const own = Math.min(coming, x.n, left.reduce((a, s) => a + (s.po_line_id === x.l.id ? s.left : 0), 0));
      take(own, { kind: "po", poId: x.l.po_id, supplierId: x.l.supplier_id }, x.l.id, undefined, (s) => s.po_line_id === x.l.id);
      coming -= own;
      x.n -= own;
    }
    for (const { l, n } of open) {
      const q = Math.min(coming, n);
      take(q, { kind: "po", poId: l.po_id, supplierId: l.supplier_id }, l.id);
      coming -= q;
    }
    for (const l of ls) {
      const own = Math.min(l.received_qty, left.reduce((a, s) => a + (s.po_line_id === l.id ? s.left : 0), 0));
      take(own, { kind: "po", poId: l.po_id, supplierId: l.supplier_id }, l.id, undefined, (s) => s.po_line_id === l.id);
      l.received_qty -= own;
    }
    for (const l of ls) take(l.received_qty, { kind: "po", poId: l.po_id, supplierId: l.supplier_id }, l.id, l.created_at);
    take(Infinity, { kind: "stock" });
  }
  return out;
}

const DISPATCHED = `o.status = 'shipped' AND datetime(o.shipped_at) >= datetime(?)`;

export type PackFilter = { ids?: number[]; batch?: number; po?: number; supplier?: number; since?: string; allDispatched?: boolean };

/** The packing list for every order still to pack, or only some: ticked orders, a shipping file, one purchase order or one supplier.
 *  Click & Drop marks an order as dispatched as soon as its label is printed, before it is packed, so those stay on
 *  the list when dispatched after `since` (UTC). allDispatched adds the ones dispatched any other way since then too. */
export function packingList(f: PackFilter = {}): PackingList {
  const d = db();
  const which = f.ids?.length
    ? { sql: `o.id IN (${marks(f.ids)}) AND o.status NOT IN ('cancelled','deleted')`, args: f.ids as unknown[] }
    : {
        sql: `o.packed_at IS NULL AND (o.status IN ('new','labelling')${f.since ? ` OR (${DISPATCHED}${f.allDispatched ? "" : " AND o.clickdrop_id IS NOT NULL"})` : ""})${f.batch ? " AND o.shipping_batch_id = ?" : ""}`,
        args: [...(f.since ? [f.since] : []), ...(f.batch ? [f.batch] : [])] as unknown[],
      };
  const items = d
    .prepare(
      `SELECT i.id, i.order_id, i.product_id, i.sku, i.title, i.qty, o.order_date, o.created_at, o.status
       FROM order_items i JOIN orders o ON o.id = i.order_id WHERE ${which.sql} ORDER BY replace(o.order_date, 'T', ' '), o.id, i.id`,
    )
    .all(...which.args) as Item[];
  // Items not in Products that have a supplier: on their purchase order, or still to order.
  const unlisted = d
    .prepare(
      `SELECT i.id, i.qty, COALESCE(i.buy_from, u.supplier_id) AS later, l.id AS line, l.po_id, po.supplier_id FROM order_items i LEFT JOIN unlisted_items u ON u.key = ${ITEM_KEY}
       LEFT JOIN purchase_orders po ON po.status NOT IN ('deleted','cancelled') AND po.id = (SELECT po_id FROM po_lines WHERE id = i.po_line_id) LEFT JOIN po_lines l ON l.id = i.po_line_id AND l.po_id = po.id
       WHERE i.product_id IS NULL AND (l.id IS NOT NULL OR u.id IS NOT NULL)`,
    )
    .all() as { id: number; qty: number; later: number | null; line: number | null; po_id: number; supplier_id: number }[];
  const shown = new Set(items.map((i) => i.id));
  // Purchase orders that share a product with these orders, so each can be checked line by line.
  const wanted = [...new Set(items.map((i) => i.product_id).filter((x): x is number => !!x))];
  const ownLines = unlisted.filter((u) => u.line && shown.has(u.id)).map((u) => u.line!);
  const poIds = (d
    .prepare(`SELECT DISTINCT l.po_id FROM po_lines l JOIN purchase_orders po ON po.id = l.po_id WHERE po.status != 'deleted' AND (l.product_id IN (${marks(wanted)}) OR po.id = ? OR l.id IN (${marks(ownLines)}))`)
    .all(...wanted, f.po ?? -1, ...ownLines) as { po_id: number }[]).map((r) => r.po_id);
  const poRows = d
    .prepare(`SELECT l.*, po.status, po.supplier_id, po.created_at FROM po_lines l JOIN purchase_orders po ON po.id = l.po_id WHERE l.po_id IN (${marks(poIds)}) ORDER BY l.sku`)
    .all(...poIds) as Line[];
  const productIds = [...new Set([...wanted, ...poRows.map((l) => l.product_id).filter((x): x is number => !!x)])];
  const alloc = allocate(productIds);
  for (const u of unlisted) {
    if (u.line && poIds.includes(u.po_id)) alloc.set(u.id, [{ source: { kind: "po", poId: u.po_id, supplierId: u.supplier_id }, qty: u.qty, poLineId: u.line }]);
    else if (!u.line && u.later) alloc.set(u.id, [{ source: { kind: "toorder", supplierId: u.later }, qty: u.qty }]);
  }
  const prods = new Map(
    (d
      .prepare(
        `SELECT p.id, p.sku, p.title, p.stock_location, p.supplier_oos, p.variant, ${PHOTO_SQL} AS photo
         FROM products p LEFT JOIN products pp ON pp.id = p.parent_id WHERE p.id IN (${marks(productIds)})`,
      )
      .all(...productIds) as Prod[]).map((p) => [p.id, { ...p, photo: p.photo && fs.existsSync(imagePath(p.photo)) ? p.photo : null }]),
  );

  const orders = new Map<number, PackOrder>();
  for (const i of items) {
    if (!orders.has(i.order_id)) orders.set(i.order_id, { id: i.order_id, orderDate: i.order_date, shipped: i.status === "shipped", lines: [] });
    const p = i.product_id ? prods.get(i.product_id) : undefined;
    orders.get(i.order_id)!.lines.push({
      itemId: i.id, sku: p?.sku ?? i.sku ?? "", title: p?.title || i.title || "", row: p?.stock_location ?? "", variant: p?.variant ? variantLabel(JSON.parse(p.variant)) : "", photo: p?.photo ?? null, qty: i.qty, oos: !!p?.supplier_oos,
      pieces: alloc.get(i.id) ?? [{ source: { kind: p ? "stock" : "check" }, qty: i.qty }],
    });
  }

  const out: PackingList = { suppliers: [], stock: [], stockAside: [], mixed: [], waiting: [], check: [], ids: [], supplierNames: new Map() };
  const bySupplier = new Map<number, PackOrder[]>();
  const mixed: PackOrder[] = [];
  const placeOf = new Map<number, "here" | "mixed" | "waiting">(); // order id -> where it is on the list
  for (const o of orders.values()) {
    o.lines.sort((a, b) => nat(a.sku, b.sku));
    const src = o.lines.flatMap((l) => l.pieces.map((x) => x.source));
    if (f.po && !src.some((s) => s.kind === "po" && s.poId === f.po)) continue;
    if (f.supplier && !src.some((s) => "supplierId" in s && s.supplierId === f.supplier)) continue;
    const from = new Set(src.map((s) => (s.kind === "po" ? `s${s.supplierId}` : s.kind)));
    if (from.has("check")) out.check.push(o), placeOf.set(o.id, "waiting");
    else if (from.has("toorder")) out.waiting.push(o), placeOf.set(o.id, "waiting");
    else if (from.size > 1) mixed.push(o), placeOf.set(o.id, "mixed");
    else if (from.has("stock")) out.stock.push(o), placeOf.set(o.id, "here");
    else {
      const id = (src[0] as { supplierId: number }).supplierId;
      bySupplier.set(id, [...(bySupplier.get(id) ?? []), o]);
      placeOf.set(o.id, "here");
    }
  }

  // Orders with one unit first, then bigger ones; within that in SKU order, like the purchase order.
  const inOrder = (a: PackOrder, b: PackOrder) => Number(units(a) > 1) - Number(units(b) > 1) || nat(a.lines[0].sku, b.lines[0].sku) || a.id - b.id;
  const byRow = (a: PackOrder, b: PackOrder) =>
    Number(units(a) > 1) - Number(units(b) > 1) || Number(!a.lines[0].row) - Number(!b.lines[0].row) || nat(a.lines[0].row, b.lines[0].row) || inOrder(a, b);
  out.stock.sort(byRow);
  out.waiting.sort(inOrder);
  out.check.sort(inOrder);
  out.mixed = mixed.sort((a, b) => a.id - b.id).map((o, i) => ({ ...o, box: `M${i + 1}` }));

  const names = new Map((d.prepare(`SELECT id, name FROM suppliers`).all() as { id: number; name: string }[]).map((s) => [s.id, s.name]));
  out.supplierNames = names;
  const aside = new Map<number, SupplierSection["asideFor"]>();
  for (const o of out.mixed)
    for (const l of o.lines)
      for (const p of l.pieces) {
        if (p.source.kind === "po") aside.set(p.source.supplierId, [...(aside.get(p.source.supplierId) ?? []), { box: o.box, sku: l.sku, qty: p.qty }]);
        else out.stockAside.push({ box: o.box, sku: l.sku, row: l.row, qty: p.qty });
      }

  // Where the units of each purchase order line go.
  const orderOf = new Map(items.map((i) => [i.id, i.order_id]));
  const shippedItems = new Set(
    (d.prepare(`SELECT i.id FROM order_items i JOIN orders o ON o.id = i.order_id WHERE (o.status IN ('shipped','deleted') OR o.packed_at IS NOT NULL) AND (i.product_id IN (${marks(productIds)}) OR (i.product_id IS NULL AND i.po_line_id IS NOT NULL))`).all(...productIds) as { id: number }[]).map((r) => r.id),
  );
  const used = new Map<number, { here: number; mixed: number; waiting: number; sent: number; notShown: number }>();
  for (const [itemId, pieces] of alloc)
    for (const p of pieces) {
      if (!p.poLineId) continue;
      const u = used.get(p.poLineId) ?? { here: 0, mixed: 0, waiting: 0, sent: 0, notShown: 0 };
      const place = placeOf.get(orderOf.get(itemId) ?? 0);
      u[place ?? (shippedItems.has(itemId) ? "sent" : "notShown")] += p.qty;
      used.set(p.poLineId, u);
    }
  const summaries = new Map<number, PoSummary[]>();
  for (const id of poIds) {
    const rows = poRows.filter((l) => l.po_id === id);
    const lines = rows.map((l) => {
      const u = used.get(l.id) ?? { here: 0, mixed: 0, waiting: 0, sent: 0, notShown: 0 };
      // A cancelled order only ever brought in what was received.
      const qty = l.status === "cancelled" ? l.received_qty : l.qty;
      return { sku: l.sku, supplierSku: l.supplier_sku ?? "", title: l.title ?? "", qty, ...u, spare: qty - u.here - u.mixed - u.waiting - u.sent - u.notShown };
    });
    const onList = lines.some((l) => l.here || l.mixed || l.waiting);
    if (f.po ? id !== f.po : !onList || (f.supplier && rows[0].supplier_id !== f.supplier)) continue;
    const no = (d.prepare(`SELECT po_number FROM purchase_orders WHERE id = ?`).get(id) as { po_number: string }).po_number;
    const sid = rows[0]?.supplier_id;
    if (sid) summaries.set(sid, [...(summaries.get(sid) ?? []), { id, poNumber: no, status: rows[0].status, qty: lines.reduce((a, l) => a + l.qty, 0), lines }]);
  }

  // For one purchase order or supplier, only that supplier's part (its mixed orders are still shown whole).
  const only = f.supplier ?? (f.po ? poRows.find((l) => l.po_id === f.po)?.supplier_id : undefined);
  out.suppliers = [...new Set([...bySupplier.keys(), ...aside.keys(), ...summaries.keys()])]
    .filter((id) => !only || id === only)
    .map((id) => ({
      supplierId: id, name: names.get(id) ?? "Supplier", orders: (bySupplier.get(id) ?? []).sort(inOrder),
      pos: (summaries.get(id) ?? []).sort((a, b) => a.id - b.id), asideFor: aside.get(id) ?? [],
    }))
    .sort((a, b) => nat(a.name, b.name));
  out.ids = [...out.suppliers.flatMap((s) => s.orders), ...out.stock, ...out.mixed].map((o) => o.id);
  return out;
}

/** Orders not packed that were dispatched since then without Click & Drop, so they are left off unless asked for. */
export function dispatchedLeftOff(since: string): number {
  return (db().prepare(`SELECT COUNT(*) n FROM orders o WHERE o.packed_at IS NULL AND o.clickdrop_id IS NULL AND ${DISPATCHED}`).get(since) as { n: number }).n;
}

/** Takes orders off the packing list. `at` marks this press, so exactly these can be put back. */
export function markPacked(ids: number[], at: string): number {
  if (!ids.length) return 0;
  return db().prepare(`UPDATE orders SET packed_at = ? WHERE packed_at IS NULL AND id IN (${marks(ids)})`).run(at, ...ids).changes;
}
export function undoPacked(at: string): number {
  return db().prepare(`UPDATE orders SET packed_at = NULL WHERE packed_at = ?`).run(at).changes;
}
