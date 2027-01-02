import { db, type Supplier } from "./db";
import { sendEmail } from "./email";
import { getSettings, ukNow } from "./settings";
import { moveStock, TO_BUY_FOR } from "./orders";
import { afterCutSql, cutArgs, cutText, NO_CUT, readCut, type Cut } from "./cutoff";
import { toCsv } from "./csv";
import { BOUGHT, fitLine, linkToLine, setUnlistedSupplier, unlistedItems } from "./unlisted";
import { offersFor } from "./itemSuppliers";
import sharp from "sharp";
import fs from "node:fs";
import { imagePath } from "./images";

export type ShortfallLine = {
  /** below 0: not in Products, the id in unlisted_items with a minus */
  product_id: number;
  sku: string;
  supplier_sku: string | null;
  title: string | null;
  stock_location: string | null;
  stock_qty: number;
  on_order: number;
  /** stock level (0 = order only what was sold beyond stock) */
  level: number;
  /** units in orders awaiting dispatch, up to the cut-off */
  awaiting: number;
  need: number;
  /** units sold and dispatched that were never on a purchase order: not bought again */
  sent: number;
  cost_price: number | null;
  /** units of waiting orders switched to this supplier from the usual one */
  switched: number;
};

/** SQL: a purchase order (po) that has not gone to the supplier. */
export const UNSENT = `(po.done_at IS NULL AND po.sent_at IS NULL AND po.whatsapp_sent_at IS NULL AND po.paid_at IS NULL)`;

/** SQL: how many units of a purchase order line are there for waiting orders, so they come off when those are dispatched.
 *  The rest was typed by hand and stays. */
export const FOR_ORDERS = `(CASE WHEN by_hand = 1 THEN added ELSE qty END)`;

/** SQL for a product's (p) own supplier, or its main product's (pp). */
export const SUPPLIER_SQL = `COALESCE(p.supplier_id, pp.supplier_id)`;

/**
 * Every SKU in an order awaiting dispatch, whatever day it was placed, and every SKU sold beyond stock: how many units
 * to buy for those orders. Stock in hand (above the level) and open purchase orders are used first, so nothing is ordered
 * twice. Never more than the orders awaiting dispatch need: units already dispatched
 * came off a purchase order already with the supplier, or were bought some other way.
 * With a cut-off, only orders up to it count; later ones wait for the next purchase order.
 */
function needs(cut: Cut, where = "1", args: Record<string, unknown> = {}) {
  const sold = (extra: string) => `COALESCE((SELECT SUM(i.qty) FROM order_items i JOIN orders o ON o.id = i.order_id WHERE i.product_id = p.id AND ${TO_BUY_FOR} AND ${extra}), 0)`;
  const rows = db()
    .prepare(
      `SELECT p.id AS product_id, p.sku, p.supplier_sku, p.title, p.stock_location, p.stock_qty, p.cost_price, p.supplier_oos AS oos, ${SUPPLIER_SQL} AS supplier_id,
         EXISTS (SELECT 1 FROM products c WHERE c.parent_id = p.id) AS main,
         MAX(COALESCE(p.keep_qty, 0), 0) AS level,
         COALESCE((SELECT SUM(l.qty - l.received_qty) FROM po_lines l JOIN purchase_orders po ON po.id = l.po_id
                   WHERE l.product_id = p.id AND po.status = 'open'), 0) AS on_order,
         COALESCE((SELECT SUM(l.qty - l.received_qty) FROM po_lines l JOIN purchase_orders po ON po.id = l.po_id
                   WHERE l.product_id = p.id AND po.status = 'open' AND ${UNSENT}), 0) AS unsent,
         ${sold(`NOT (${afterCutSql(cut)})`)} AS awaiting, ${sold(afterCutSql(cut))} AS later
       FROM products p LEFT JOIN products pp ON pp.id = p.parent_id
       WHERE ${where} AND (p.stock_qty < MAX(COALESCE(p.keep_qty, 0), 0) OR p.id IN (SELECT i.product_id FROM order_items i JOIN orders o ON o.id = i.order_id WHERE ${TO_BUY_FOR}))`,
    )
    .all({ ...args, ...cutArgs(cut) }) as (Omit<ShortfallLine, "need" | "sent" | "switched"> & { oos: number; supplier_id: number | null; main: number; later: number; unsent: number })[];
  return rows.map((r) => {
    const spare = r.awaiting + r.later - (r.level - r.stock_qty); // above 0: in stock for them. Below: dispatched, never booked in
    const sentPo = r.on_order - r.unsent;
    const have = Math.max(0, spare) + r.unsent + Math.max(0, sentPo + Math.min(0, spare));
    return { ...r, need: Math.max(0, r.awaiting - have), sent: Math.max(0, -spare - sentPo), over: r.unsent - Math.max(0, r.awaiting + r.later - Math.max(0, spare) - Math.max(0, sentPo + Math.min(0, spare))) };
  });
}

/** SQL: this order line (i) was switched to another supplier, and is not on that supplier's purchase order yet. */
export const SWITCHED = `(i.buy_from IS NOT NULL AND NOT ${BOUGHT})`;

type Need = ReturnType<typeof needs>[number];

/** Who the units still to buy come from: first the suppliers some orders were switched to, the rest from the usual one. */
function bySupplier(rows: Need[], cut: Cut) {
  const d = db();
  const moved = new Map<number, { supplier_id: number; qty: number }[]>();
  for (const m of d
    .prepare(
      `SELECT i.product_id, i.buy_from AS supplier_id, SUM(i.qty) AS qty FROM order_items i JOIN orders o ON o.id = i.order_id
       WHERE ${SWITCHED} AND i.product_id IS NOT NULL AND ${TO_BUY_FOR} AND NOT (${afterCutSql(cut)}) GROUP BY i.product_id, i.buy_from ORDER BY i.buy_from`,
    )
    .all(cutArgs(cut)) as { product_id: number; supplier_id: number; qty: number }[])
    moved.set(m.product_id, [...(moved.get(m.product_id) ?? []), m]);
  return rows.flatMap((r) => {
    let left = r.need;
    const parts: (Need & { switched: number })[] = [];
    for (const m of r.main ? [] : moved.get(r.product_id) ?? []) {
      const q = Math.min(left, m.qty);
      if (!q || (m.supplier_id === r.supplier_id && !r.oos)) continue;
      left -= q;
      if (m.supplier_id === r.supplier_id) parts.push({ ...r, need: q, oos: 0, switched: 0 });
      else {
        const o = offersFor(`p:${r.product_id}`).get(m.supplier_id);
        parts.push({ ...r, supplier_id: m.supplier_id, supplier_sku: o?.code ?? null, cost_price: o?.cost ?? null, need: q, oos: 0, switched: q });
      }
    }
    return left > 0 ? [...parts, { ...r, need: left, switched: 0 }] : parts;
  });
}

/** Which supplier a sold item comes from, chosen under To order. A size or colour gets it through its main product, with all the others. */
export function setItemSupplier(what: string, supplierId: number | null) {
  const d = db();
  if (supplierId && !d.prepare(`SELECT 1 FROM suppliers WHERE id = ?`).get(supplierId)) return;
  if (what.startsWith("u:")) return setUnlistedSupplier(what.slice(2), supplierId);
  const id = Number(what.slice(2));
  if (what.startsWith("p:") && supplierId)
    d.prepare(`UPDATE products SET supplier_id = ? WHERE id = (SELECT COALESCE(parent_id, id) FROM products WHERE id = ?) AND supplier_id IS NULL`).run(supplierId, id);
}

/** What to order from a supplier. SKUs whose supplier is out of stock are left off. */
export function shortfall(supplierId: number, cut: Cut = NO_CUT): ShortfallLine[] {
  const usual = new Map((db().prepare(`SELECT id, supplier_id FROM unlisted_items`).all() as { id: number; supplier_id: number }[]).map((u) => [u.id, u.supplier_id]));
  const unlisted = unlistedItems(cut)
    .filter((u) => u.id && u.supplier_id === supplierId && u.need > 0)
    .map((u) => ({ u, offer: offersFor(`u:${u.key}`).get(supplierId) }))
    .map(({ u, offer }): ShortfallLine => ({
      product_id: -u.id!, sku: u.sku, supplier_sku: offer?.code ?? null, title: u.title || null, stock_location: null, stock_qty: 0, on_order: u.waiting - u.need,
      level: 0, awaiting: u.waiting, need: u.need, sent: 0, cost_price: offer?.cost ?? null, switched: usual.get(u.id!) === supplierId ? 0 : u.need,
    }));
  const rows = needs(cut, `(${SUPPLIER_SQL} = @sid OR p.id IN (SELECT product_id FROM order_items WHERE buy_from = @sid))`, { sid: supplierId });
  return [...bySupplier(rows, cut).filter((r) => r.supplier_id === supplierId && !r.oos && !r.main), ...unlisted]
    .sort((a, b) => a.sku.localeCompare(b.sku));
}

/** Units of one product still to buy, from whoever. */
export const shortfallOf = (productId: number) => needs(NO_CUT, `p.id = @id`, { id: productId })[0]?.need ?? 0;

/** How the orders awaiting dispatch add up to the lists under "To order now", and what needs a look because it is on none of them. */
export function awaitingCheck(cut: Cut = NO_CUT) {
  const d = db();
  const upTo = `${TO_BUY_FOR} AND NOT (${afterCutSql(cut)})`;
  const { orders, units } = d
    .prepare(`SELECT COUNT(DISTINCT o.id) AS orders, COALESCE(SUM(i.qty), 0) AS units FROM orders o LEFT JOIN order_items i ON i.order_id = o.id WHERE ${upTo}`)
    .get(cutArgs(cut)) as { orders: number; units: number };
  const all = needs(cut);
  // choose: the seller can say which supplier it comes from ("p:<product id>" or "u:<unlisted key>", for setItemSupplier)
  const look: { sku: string; title: string; qty: number; why: string; item?: string; choose?: string; group?: string | null }[] = [];
  const have: { sku: string; title: string; qty: number; where: string }[] = [];
  let toOrder = 0;
  for (const r of all) {
    const ready = r.awaiting - r.need;
    const onPo = Math.min(ready, r.on_order);
    if (onPo > 0) have.push({ sku: r.sku, title: r.title ?? "", qty: onPo, where: "On a purchase order" });
    if (ready > onPo) have.push({ sku: r.sku, title: r.title ?? "", qty: ready - onPo, where: "In stock" });
  }
  for (const r of bySupplier(all, cut)) {
    const why = r.oos ? "Supplier out of stock" : r.main ? "Sold without a size or colour" : !r.supplier_id ? "No supplier set" : "";
    if (why) look.push({ sku: r.sku, title: r.title ?? "", qty: r.need, why, item: r.main ? undefined : `p:${r.product_id}`, choose: !r.oos && !r.main ? `p:${r.product_id}` : undefined });
    else toOrder += r.need;
  }
  for (const u of unlistedItems(cut)) {
    if (u.waiting > u.need) have.push({ sku: u.sku, title: u.title, qty: u.waiting - u.need, where: "On a purchase order" });
    if (u.need && u.supplier_id && u.id) toOrder += u.need;
    else if (u.need) look.push({ sku: u.sku, title: u.title, qty: u.need, why: "Not in your Products", choose: u.key ? `u:${u.key}` : undefined, group: u.group_key });
  }
  return {
    orders, units, toOrder, look, have,
    covered: units - toOrder - look.reduce((a, x) => a + x.qty, 0),
    sent: all.filter((r) => r.sent > 0 && !r.main).map((r) => ({ sku: r.sku, title: r.title ?? "", qty: r.sent })),
  };
}

export function allShortfalls(cut: Cut = NO_CUT) {
  const suppliers = db().prepare(`SELECT * FROM suppliers ORDER BY name`).all() as Supplier[];
  return suppliers.map((s) => ({ supplier: s, lines: shortfall(s.id, cut) }));
}

/** A new, empty PO with the supplier's next number for today. cut: null for one typed by hand. */
export function insertPO(supplierId: number, cut: Cut | null): number {
  const d = db();
  const base = `PO-${ukNow().date.replace(/-/g, "")}-${supplierId}`;
  const used = d.prepare(`SELECT 1 FROM purchase_orders WHERE po_number = ?`);
  let number = base;
  for (let n = 2; used.get(number); n++) number = `${base}-${n}`;
  const sup = d.prepare(`SELECT fulfilment FROM suppliers WHERE id = ?`).get(supplierId) as { fulfilment: string | null } | undefined;
  return Number(
    d.prepare(`INSERT INTO purchase_orders (supplier_id, po_number, fulfilment, cut) VALUES (?, ?, ?, ?)`)
      .run(supplierId, number, sup?.fulfilment === "delivery" ? "delivery" : "collection", cut && cutText(cut)).lastInsertRowid,
  );
}

/** The one purchase order of a supplier that has not gone to it yet, or null. Several are merged into the oldest. */
export function draftPO(supplierId: number): number | null {
  const d = db();
  const ids = (d
    .prepare(`SELECT id FROM purchase_orders po WHERE supplier_id = ? AND status = 'open' AND ${UNSENT} AND NOT EXISTS (SELECT 1 FROM po_lines WHERE po_id = po.id AND received_qty > 0) ORDER BY id`)
    .all(supplierId) as { id: number }[]).map((r) => r.id);
  if (ids.length > 1) d.transaction(() => ids.slice(1).forEach((id) => mergePO(ids[0], id)))();
  return ids[0] ?? null;
}

/** Puts everything on one unsent purchase order on another, and hides the first. */
function mergePO(toId: number, fromId: number) {
  const d = db();
  const from = getPO(fromId)!;
  for (const l of from.lines) {
    const twin = lineOf(toId, l);
    if (twin) {
      d.prepare(`UPDATE po_lines SET qty = qty + @qty, added = ${FOR_ORDERS} + (SELECT ${FOR_ORDERS} FROM po_lines WHERE id = @from), by_hand = MAX(by_hand, (SELECT by_hand FROM po_lines WHERE id = @from)), typed_at = NULL, topped_at = datetime('now') WHERE id = @to`).run({ qty: l.qty, from: l.id, to: twin });
      d.prepare(`UPDATE order_items SET po_line_id = ? WHERE po_line_id = ?`).run(twin, l.id);
      d.prepare(`DELETE FROM po_lines WHERE id = ?`).run(l.id);
    } else d.prepare(`UPDATE po_lines SET po_id = ?, topped_at = COALESCE(topped_at, ?) WHERE id = ?`).run(toId, from.created_at, l.id);
  }
  d.prepare(`UPDATE purchase_orders SET message = COALESCE(message, ?), subject = COALESCE(subject, ?), edited_at = datetime('now') WHERE id = ?`).run(from.message, from.subject, toId);
  deletePO(fromId);
}

/** The line of a PO with this item already on it. */
export function lineOf(poId: number, l: { product_id: number | null; sku: string; title: string | null }): number | undefined {
  return (db()
    .prepare(`SELECT id FROM po_lines WHERE po_id = @po AND CASE WHEN @product IS NULL THEN product_id IS NULL AND sku = @sku AND COALESCE(title, '') = @title ELSE product_id = @product END`)
    .get({ po: poId, product: l.product_id, sku: l.sku, title: l.title ?? "" }) as { id: number } | undefined)?.id;
}

/** A purchase order marked as sent by mistake: not sent after all. What was dispatched meanwhile comes off it, it is merged
 *  with the supplier's other unsent one, and everything else awaiting dispatch is added. Returns the id of the one left, or null. */
export function putBackPO(id: number): number | null {
  const d = db();
  const po = getPO(id);
  if (!po || po.status !== "open") return null;
  return d.transaction(() => {
    d.prepare(`UPDATE purchase_orders SET done_at = NULL, sent_at = NULL, whatsapp_sent_at = NULL, email_status = 'not_sent', email_error = NULL WHERE id = ?`).run(id);
    if (po.paid_at || po.lines.some((l) => l.received_qty)) return id; // stays as it is, only not sent
    const byHand = new Set((d.prepare(`SELECT id FROM po_lines WHERE po_id = ? AND by_hand = 1`).all(id) as { id: number }[]).map((r) => r.id));
    const qty: Record<number, number> = {};
    for (const l of po.lines) {
      if (!l.product_id) {
        d.prepare(`UPDATE order_items SET po_line_id = NULL WHERE id IN (SELECT i.id FROM order_items i JOIN orders o ON o.id = i.order_id WHERE i.po_line_id = ? AND NOT ${TO_BUY_FOR})`).run(l.id);
        const wanted = (d.prepare(`SELECT COALESCE(SUM(qty), 0) AS n FROM order_items WHERE po_line_id = ?`).get(l.id) as { n: number }).n;
        if (!byHand.has(l.id)) qty[l.id] = Math.min(l.qty, wanted);
        continue;
      }
      const need = () => needs(NO_CUT, `p.id = @id`, { id: l.product_id })[0];
      // Dispatched while this looked sent: those goods came from elsewhere, so they are counted in (as createPurchaseOrder does).
      const sent = need()?.sent ?? 0;
      if (sent) moveStock(l.product_id, sent, "dispatched, not on a purchase order", po.po_number);
      if (!byHand.has(l.id)) qty[l.id] = Math.max(0, l.qty - Math.max(0, need()?.over ?? l.qty));
    }
    if (po.lines.every((l) => qty[l.id] === 0)) deletePO(id);
    else editPO(id, qty, null, true);
    return createPurchaseOrder(po.supplier_id) ?? draftPO(po.supplier_id);
  })();
}

/** Purchase orders being emailed right now: nothing is put on them, or it would look sent. */
const sending = () => ((globalThis as unknown as { __poSending?: Set<number> }).__poSending ??= new Set());

/**
 * Brings a supplier's unsent purchase order up to date with the orders awaiting dispatch. New ones are added, whatever day they
 * are from (up to its date and time, if it was made with one). Units for orders dispatched, cancelled or deleted since come off.
 * What the seller typed stays: numbers typed by hand are never lowered, and units taken off by hand (po_left_off) are not put back.
 * Nothing is sent. Returns the order's id and how many units were added, or null when the supplier has no unsent order (left).
 */
export function updateDraft(supplierId: number, add = true): { id: number; added: number } | null {
  const d = db();
  return d.transaction(() => {
    const id = draftPO(supplierId);
    if (!id) return null;
    if (sending().has(id)) return { id, added: 0 };
    let added = 0;
    trim(id); // first, so what is left off is counted without orders that are gone
    if (add) {
      const made = readCut((d.prepare(`SELECT cut FROM purchase_orders WHERE id = ?`).get(id) as { cut: string | null }).cut);
      const cut = made.mode === "time" ? made : NO_CUT;
      const waiting = new Map(shortfall(supplierId).map((l) => [l.product_id, l.need]));
      const left = new Map<number, number>();
      for (const [item, was] of leftOff(id)) {
        const n = Math.min(was, waiting.get(item) ?? 0); // the rest is not waiting any more
        if (n !== was) setLeftOff(id, item, n);
        left.set(item, n);
      }
      const lines = shortfall(supplierId, cut).map((l) => ({ ...l, need: l.need - (left.get(l.product_id) ?? 0) })).filter((l) => l.need > 0);
      added = lines.reduce((n, l) => n + l.need, 0);
      if (added) putOn(id, supplierId, lines, cut);
    }
    if (trim(id)) return { id, added };
    deletePO(id);
    return null;
  })();
}

/** Takes what no waiting order needs off an unsent purchase order. Returns false, with nothing changed, when that is all of it. */
function trim(id: number): boolean {
  const po = getPO(id)!;
  const qty: Record<number, number> = {};
  for (const l of po.lines) {
    const off = notNeeded(l);
    if (off > 0) qty[l.id] = l.qty - off;
  }
  if (!Object.keys(qty).length) return true;
  if (po.lines.every((l) => qty[l.id] === 0)) return false;
  editPO(id, qty, null, true);
  return true;
}

/** Every supplier's unsent purchase order, once a minute and when the page is opened. */
export function updateDrafts() {
  const sups = db().prepare(`SELECT DISTINCT s.* FROM suppliers s JOIN purchase_orders po ON po.supplier_id = s.id WHERE po.status = 'open' AND ${UNSENT}`).all() as Supplier[];
  for (const s of sups) updateDraft(s.id, !sentStraightAway(s));
}
/** Auto and "straight away", by email: new orders are put on and sent together (sendInstantOrders), so they are not added before that. */
const sentStraightAway = (s: Supplier) => !!s.auto_send && s.order_mode === "instant" && sendsByEmail(s.send_via);

/** Some of it is for waiting orders, not only typed by hand. */
export const hasWaiting = (id: number) => !!db().prepare(`SELECT 1 FROM po_lines WHERE po_id = ? AND ${FOR_ORDERS} > 0`).get(id);

/** How many units of an unsent purchase order's line were put there for waiting orders, and are not needed by any now. */
function notNeeded(l: POLine): number {
  const d = db();
  const me = d.prepare(`SELECT l.by_hand, l.typed_at, ${FOR_ORDERS} AS n, po.supplier_id FROM po_lines l JOIN purchase_orders po ON po.id = l.po_id WHERE l.id = ?`).get(l.id) as { by_hand: number; typed_at: string | null; n: number; supplier_id: number };
  const waiting = d.prepare(`SELECT COALESCE(SUM(i.qty), 0) AS n FROM order_items i JOIN orders o ON o.id = i.order_id WHERE i.po_line_id = ? AND ${TO_BUY_FOR}`);
  const linked = (line: number) => (waiting.get(line) as { n: number }).n;
  if (!l.product_id) d.prepare(`UPDATE order_items SET po_line_id = NULL WHERE id IN (SELECT i.id FROM order_items i JOIN orders o ON o.id = i.order_id WHERE i.po_line_id = ? AND NOT ${TO_BUY_FOR})`).run(l.id);
  if (!me.n) return 0;
  let gone = 0;
  if (me.by_hand && me.typed_at) {
    // Its number was typed, and orders since then came on top: only those can come off.
    const since = d
      .prepare(
        `SELECT COALESCE(SUM(i.qty), 0) AS n FROM order_items i JOIN orders o ON o.id = i.order_id WHERE ${TO_BUY_FOR} AND o.created_at >= @at
         AND (i.po_line_id = @line OR (i.product_id = @product AND i.po_line_id IS NULL AND (i.buy_from IS NULL OR i.buy_from = @supplier)))`,
      )
      .get({ at: me.typed_at, line: l.id, product: l.product_id, supplier: me.supplier_id }) as { n: number };
    gone = me.n - since.n;
  }
  let spare = l.qty - linked(l.id);
  if (l.product_id) {
    const n = needs(NO_CUT, `p.id = @id`, { id: l.product_id })[0];
    let over = l.qty - (n ? n.unsent - n.over : 0);
    // The same item on other suppliers' unsent orders. What those have too many of comes off there.
    for (const x of d
      .prepare(`SELECT l.id, ${FOR_ORDERS} AS n, EXISTS (SELECT 1 FROM order_items WHERE po_line_id = l.id) AS linked FROM po_lines l JOIN purchase_orders po ON po.id = l.po_id WHERE l.product_id = ? AND l.id != ? AND po.status = 'open' AND ${UNSENT}`)
      .all(l.product_id, l.id) as { id: number; n: number; linked: number }[])
      over += x.linked ? Math.min(x.n, linked(x.id)) : x.n;
    spare = Math.min(spare, over);
  }
  return Math.min(me.n, Math.max(0, gone, me.by_hand && !l.product_id ? 0 : spare));
}

/** Units the seller took off an unsent purchase order by hand, by item (product id, or below 0 as in ShortfallLine). */
const leftOff = (id: number) => new Map((db().prepare(`SELECT item, qty FROM po_left_off WHERE po_id = ?`).all(id) as { item: number; qty: number }[]).map((x) => [x.item, x.qty]));
function setLeftOff(id: number, item: number, qty: number) {
  if (qty > 0) db().prepare(`INSERT INTO po_left_off (po_id, item, qty) VALUES (?, ?, ?) ON CONFLICT(po_id, item) DO UPDATE SET qty = excluded.qty`).run(id, item, qty);
  else db().prepare(`DELETE FROM po_left_off WHERE po_id = ? AND item = ?`).run(id, item);
}

/** A purchase order as it was on the screen when its send button was pressed: {line id: quantity}. */
export const poSeen = (po: FullPO) => JSON.stringify(Object.fromEntries(po.lines.map((l) => [l.id, l.qty])));

/** Just before it is marked as sent: units added since the page was opened come off again and wait for the next order, as the
 *  supplier is not told about them. exact: the message is already out (WhatsApp, or paid on their website), so units taken off since
 *  are put back too. Returns false when nothing of what was shown is left on it. */
export function asSeen(id: number, seen: unknown, exact: boolean): boolean {
  const po = getPO(id);
  if (!po || po.status !== "open") return false;
  if (!seen || po.done_at) return true;
  const was = JSON.parse(String(seen)) as Record<string, number>;
  const qty: Record<number, number> = {};
  for (const l of po.lines) {
    const q = Number(was[l.id]) || 0;
    if (q < l.qty || (exact && q > l.qty)) qty[l.id] = q;
  }
  if (po.lines.every((l) => qty[l.id] === 0)) return false;
  editPO(id, qty, null, true);
  for (const l of po.lines) if (l.product_id && qty[l.id] < l.qty) fitLine(l.id, qty[l.id]);
  return true;
}

/** Puts the current shortfall on the supplier's purchase order that is not sent yet, or on a new one. Returns its id, or null if nothing is needed.
 *  With done (product id -> units shown on the screen), the PO is saved as already ordered: nothing is sent,
 *  and units sold since the page was opened are left for the next order. */
export function createPurchaseOrder(supplierId: number, cut: Cut = NO_CUT, done?: Map<number, number>): number | null {
  let lines = shortfall(supplierId, cut);
  if (done) lines = lines.map((l) => ({ ...l, need: Math.min(l.need, done.get(l.product_id) ?? 0) })).filter((l) => l.need > 0);
  if (!lines.length) return null;
  const d = db();
  return d.transaction(() => {
    const draft = done ? null : draftPO(supplierId);
    const id = draft ?? insertPO(supplierId, cut);
    if (draft && cut.mode !== "time") d.prepare(`UPDATE purchase_orders SET cut = 'none' WHERE id = ?`).run(id);
    if (done) markPO(id, "done");
    for (const l of lines) setLeftOff(id, l.product_id, 0);
    putOn(id, supplierId, lines, cut);
    return id;
  })();
}

/** Adds units waiting orders need to a purchase order, on the line of the item when it has one. */
function putOn(id: number, supplierId: number, lines: ShortfallLine[], cut: Cut) {
  const d = db();
  d.prepare(`UPDATE purchase_orders SET edited_at = datetime('now') WHERE id = ? AND EXISTS (SELECT 1 FROM po_lines WHERE po_id = purchase_orders.id)`).run(id);
  const poNumber = (d.prepare(`SELECT po_number FROM purchase_orders WHERE id = ?`).get(id) as { po_number: string }).po_number;
  const ins = d.prepare(
    `INSERT INTO po_lines (po_id, product_id, sku, supplier_sku, title, stock_location, qty, unit_cost) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const more = d.prepare(`UPDATE po_lines SET added = ${FOR_ORDERS} + @n, qty = qty + @n, topped_at = datetime('now') WHERE id = @id`);
  for (const l of lines) {
    const on = lineOf(id, { ...l, product_id: l.product_id < 0 ? null : l.product_id });
    if (on) more.run({ n: l.need, id: on });
    if (l.product_id < 0) {
      const line = on ?? Number(ins.run(id, null, l.sku, l.supplier_sku, l.title, null, l.need, l.cost_price).lastInsertRowid);
      const key = (d.prepare(`SELECT key FROM unlisted_items WHERE id = ?`).get(-l.product_id) as { key: string }).key;
      linkToLine(line, key, l.need, cut, supplierId);
      continue;
    }
    const line = on ?? ins.run(id, l.product_id, l.sku, l.supplier_sku, l.title, l.stock_location, l.need, l.cost_price).lastInsertRowid;
    // Orders switched to this supplier are on its purchase order now. If that is deleted, they wait for this supplier again.
    d.prepare(
      `UPDATE order_items SET po_line_id = @line WHERE id IN (SELECT i.id FROM order_items i JOIN orders o ON o.id = i.order_id
         WHERE i.product_id = @product AND i.buy_from = @supplier AND ${SWITCHED} AND ${TO_BUY_FOR} AND NOT (${afterCutSql(cut)}))`,
    ).run({ line, product: l.product_id, supplier: supplierId, ...cutArgs(cut) });
    // Dispatched without a purchase order, so those goods were here: counted in now, or this order's own goods would seem to go to them.
    if (l.sent) moveStock(l.product_id, l.sent, "dispatched, not on a purchase order", poNumber);
  }
}

export type PO = {
  id: number;
  po_number: string;
  status: string;
  email_status: string;
  email_error: string | null;
  sent_at: string | null;
  received_at: string | null;
  created_at: string;
  /** Its own words, when they were changed for this order. Empty: the template's (poWords). */
  message: string | null;
  subject: string | null;
  template_id: number | null;
  supplier_id: number;
  supplier_name: string;
  supplier_email: string | null;
  supplier_whatsapp: string | null;
  supplier_phone: string | null;
  send_via: string;
  /** whatsapp, email or both, when last chosen by hand */
  last_send: string | null;
  webstore_url: string | null;
  basket_mode: string | null;
  basket_url: string | null;
  fulfilment: string;
  whatsapp_sent_at: string | null;
  paid_at: string | null;
  collected_at: string | null;
  /** "Done": sent or already ordered, so it no longer waits to be sent. */
  done_at: string | null;
  /** Last time its items or quantities were changed. */
  edited_at: string | null;
  /** The cut-off it was made with (src/lib/cutoff.ts); null on ones made before this was kept. */
  cut: string | null;
};
export type POLine = {
  id: number;
  product_id: number | null;
  sku: string;
  supplier_sku: string | null;
  title: string | null;
  stock_location: string | null;
  qty: number;
  unit_cost: number | null;
  received_qty: number;
  /** Upload file name of the item's photo: the variation's own photo, else its first photo, else its parent's first photo. */
  photo?: string | null;
};

/** SQL for a product's photo (p = the product, pp = its parent). */
export const PHOTO_SQL = `COALESCE(NULLIF(p.image, ''), json_extract(CASE WHEN json_valid(p.images) THEN p.images END, '$[0]'), json_extract(CASE WHEN json_valid(pp.images) THEN pp.images END, '$[0]'))`;

export function getPO(id: number): (PO & { lines: POLine[] }) | null {
  const po = db()
    .prepare(
      `SELECT po.*, s.name AS supplier_name, s.email AS supplier_email, s.whatsapp AS supplier_whatsapp, s.phone AS supplier_phone, s.send_via, s.last_send, s.webstore_url, s.basket_mode, s.basket_url FROM purchase_orders po
       JOIN suppliers s ON s.id = po.supplier_id WHERE po.id = ?`,
    )
    .get(id) as PO | undefined;
  if (!po) return null;
  const lines = db()
    .prepare(
      `SELECT l.*, ${PHOTO_SQL} AS photo FROM po_lines l
       LEFT JOIN products p ON p.id = l.product_id LEFT JOIN products pp ON pp.id = p.parent_id
       WHERE l.po_id = ? ORDER BY l.sku`,
    )
    .all(id) as POLine[];
  for (const l of lines) if (l.photo && !fs.existsSync(imagePath(l.photo))) l.photo = null; // deleted photo: show none rather than a broken one
  return { ...po, lines };
}

/** Upload file name of each product's photo, for the products that have one. */
export function productPhotos(ids: number[]): Map<number, string> {
  const q = db().prepare(`SELECT ${PHOTO_SQL} AS photo FROM products p LEFT JOIN products pp ON pp.id = p.parent_id WHERE p.id = ?`);
  const out = new Map<number, string>();
  for (const id of ids) {
    const photo = (q.get(id) as { photo: string | null } | undefined)?.photo;
    if (photo && fs.existsSync(imagePath(photo))) out.set(id, photo);
  }
  return out;
}

export function listPOs(limit = 100): (PO & { line_count: number; units: number })[] {
  return db()
    .prepare(
      `SELECT po.*, s.name AS supplier_name, s.email AS supplier_email, s.whatsapp AS supplier_whatsapp, s.phone AS supplier_phone, s.send_via, s.webstore_url, s.basket_mode, s.basket_url,
         (SELECT COUNT(*) FROM po_lines WHERE po_id = po.id) AS line_count,
         (SELECT COALESCE(SUM(qty), 0) FROM po_lines WHERE po_id = po.id) AS units
       FROM purchase_orders po JOIN suppliers s ON s.id = po.supplier_id
       WHERE po.status != 'deleted' ORDER BY po.created_at DESC, po.id DESC LIMIT ?`,
    )
    .all(limit) as (PO & { line_count: number; units: number })[];
}

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function poCsv(po: PO & { lines: POLine[] }) {
  return toCsv(po.lines.map((l) => ({ "Your code": l.supplier_sku ?? "", "Our SKU": l.sku, Description: l.title ?? "", Quantity: l.qty })));
}

export type FullPO = PO & { lines: POLine[] };
export type Template = { id: number; name: string; subject: string; body: string };

export function listTemplates(): Template[] {
  return db().prepare(`SELECT * FROM message_templates ORDER BY id`).all() as Template[];
}

export function getTemplate(id?: number | null): Template | null {
  if (!id) return null;
  return (db().prepare(`SELECT * FROM message_templates WHERE id = ?`).get(id) as Template | undefined) ?? null;
}

/** Fills {placeholders} in a template for this PO. */
export function renderTemplate(text: string, po: PO & { lines: POLine[] }, contactName?: string | null) {
  const s = getSettings();
  const values: Record<string, string> = {
    supplier_name: po.supplier_name,
    contact_name: contactName || po.supplier_name,
    po_number: po.po_number,
    business_name: s.business_name || "Our business",
    business_phone: s.business_phone,
    total_units: String(po.lines.reduce((a, l) => a + l.qty, 0)),
    line_count: String(po.lines.length),
    date: ukNow().date.split("-").reverse().join("/"),
    vat_number: s.vat_number,
    fulfilment: po.fulfilment === "delivery" ? "for delivery" : "for collection",
  };
  return text.replace(/\{(\w+)\}/g, (m, k) => values[k] ?? m);
}

export const PLACEHOLDERS = ["{supplier_name}", "{contact_name}", "{po_number}", "{business_name}", "{business_phone}", "{total_units}", "{line_count}", "{date}", "{fulfilment}", "{vat_number}"];

/** The template a supplier uses by default (falls back to the first one). */
export function supplierTemplate(supplierId: number): Template | null {
  const row = db().prepare(`SELECT template_id FROM suppliers WHERE id = ?`).get(supplierId) as { template_id: number | null } | undefined;
  return getTemplate(row?.template_id) ?? listTemplates()[0] ?? null;
}

/** The words of a PO's message and the email's subject: the ones saved on it, or else its template filled in. */
export function poWords(po: FullPO) {
  const contact = (db().prepare(`SELECT contact_name FROM suppliers WHERE id = ?`).get(po.supplier_id) as { contact_name: string | null } | undefined)?.contact_name;
  const template = getTemplate(po.template_id) ?? supplierTemplate(po.supplier_id);
  return {
    template,
    message: renderTemplate(po.message ?? template?.body ?? "Please supply the items below.", po, contact),
    subject: renderTemplate(po.subject || (template?.subject ?? "Purchase order {po_number} from {business_name}"), po, contact),
  };
}

/** Saves the words of a PO's message, for its email and WhatsApp alike. Words left as the template has them are not kept,
 *  so they stay right when the order's quantities change. Emptied ones go back to the template's. */
export function savePOWords(id: number, w: { subject: string; message: string }) {
  const po = getPO(id);
  if (!po || po.status !== "open") return;
  const usual = poWords({ ...po, message: null, subject: null });
  const own = (typed: string, same: string, template = "") => {
    const t = typed.replace(/\r\n/g, "\n").trim();
    return t && t !== same.replace(/\r\n/g, "\n").trim() ? keepCounts(t, template, po) : null;
  };
  db().prepare(`UPDATE purchase_orders SET subject = ?, message = ? WHERE id = ?`).run(own(w.subject.replace(/\s+/g, " "), usual.subject, usual.template?.subject), own(w.message, usual.message, usual.template?.body), id);
}

/** In changed words, a number of units or items the template filled in stays one that follows the order: it is stored as its placeholder again. */
function keepCounts(text: string, template: string, po: FullPO) {
  for (const m of template.replace(/\r\n/g, "\n").matchAll(/([^\s{}]*)\{(total_units|line_count)\}([^\n{}]{0,6})/g)) text = text.replace(renderTemplate(m[0], po), () => m[0]);
  return text;
}

/** Starts a PO's message again from another template. */
export function setPOTemplate(id: number, templateId: number) {
  if (getTemplate(templateId)) db().prepare(`UPDATE purchase_orders SET template_id = ?, subject = NULL, message = NULL WHERE id = ? AND status = 'open'`).run(templateId, id);
}

/** The email for a PO, exactly as it is sent. The preview shows this too. */
export async function poEmail(po: FullPO) {
  const s = getSettings();
  const { message, subject } = poWords(po);

  // Each item's photo goes in the email itself (attached inline), so the supplier sees exactly what to pick.
  const photos = await poThumbnails(po.lines);
  const withPhotos = photos.size > 0;
  const rows = po.lines
    .map((l) => {
      const ph = photos.get(l.id);
      const img = withPhotos ? `<td style="width:110px;text-align:center">${ph ? `<img src="cid:${ph.cid}" width="100" alt="" style="display:block;max-width:100px;height:auto;margin:auto">` : ""}</td>` : "";
      return `<tr>${img}<td>${esc(l.supplier_sku)}</td><td>${esc(l.sku)}</td><td>${esc(l.title)}</td><td style="text-align:right">${l.qty}</td></tr>`;
    })
    .join("");
  const html = `<div>${esc(message).replace(/\n/g, "<br>")}</div>
<p><strong>Purchase order ${esc(po.po_number)}</strong></p>
<table border="1" cellpadding="6" cellspacing="0" style="border-collapse:collapse">
<tr>${withPhotos ? "<th>Photo</th>" : ""}<th>Your code</th><th>Our SKU</th><th>Description</th><th>Qty</th></tr>${rows}</table>
${po.fulfilment === "delivery"
    ? s.business_address ? `<p><strong>Please deliver to:</strong><br>${esc(s.business_address).replace(/\n/g, "<br>")}</p>` : "<p><strong>Please deliver.</strong></p>"
    : "<p><strong>We will collect this order. Please let us know when it is ready.</strong></p>"}
${s.vat_number ? `<p>Our VAT number: ${esc(s.vat_number)}</p>` : ""}`;
  const text = `${message}\n\nPurchase order ${po.po_number}\n${po.lines.map((l) => `${l.supplier_sku ?? ""}\t${l.sku}\t${l.title ?? ""}\tx${l.qty}`).join("\n")}\n\n${po.fulfilment === "delivery" ? "Please deliver." : "We will collect this order."}${s.vat_number ? `\nOur VAT number: ${s.vat_number}` : ""}`;
  return {
    to: po.supplier_email ?? "",
    subject,
    html,
    text,
    replyTo: s.business_email || undefined,
    attachments: [
      { filename: `${po.po_number}.csv`, content: poCsv(po), contentType: "text/csv" },
      ...[...photos.values()].map((p) => ({ filename: `${p.cid.split("@")[0]}.jpg`, content: p.buf, contentType: "image/jpeg", cid: p.cid })),
    ],
  };
}

/** Emails a PO to its supplier. */
export async function emailPurchaseOrder(id: number) {
  const po = getPO(id);
  if (!po) throw new Error("Purchase order not found");
  if (!po.supplier_email) {
    db().prepare(`UPDATE purchase_orders SET email_status = 'failed', email_error = ? WHERE id = ?`).run("Supplier has no email address", id);
    throw new Error(`${po.supplier_name} has no email address`);
  }
  sending().add(id);
  try {
    await sendEmail(await poEmail(po));
    db().prepare(`UPDATE purchase_orders SET email_status = 'sent', email_error = NULL, sent_at = datetime('now') WHERE id = ?`).run(id);
    doneOnceSent(id);
  } catch (e) {
    db().prepare(`UPDATE purchase_orders SET email_status = 'failed', email_error = ? WHERE id = ?`).run(e instanceof Error ? e.message : String(e), id);
    throw e;
  } finally {
    sending().delete(id);
  }
}

/** Small JPEG copies of each line's photo for the email, keyed by line id. Lines sharing a photo share one copy. */
async function poThumbnails(lines: POLine[]): Promise<Map<number, { cid: string; buf: Buffer }>> {
  const byFile = new Map<string, { cid: string; buf: Buffer } | null>();
  const out = new Map<number, { cid: string; buf: Buffer }>();
  for (const l of lines) {
    if (!l.photo) continue;
    if (!byFile.has(l.photo)) {
      try {
        const buf = await sharp(imagePath(l.photo)).resize(240, 240, { fit: "inside", withoutEnlargement: true }).flatten({ background: "#ffffff" }).jpeg({ quality: 78 }).toBuffer();
        byFile.set(l.photo, { cid: `po-photo-${byFile.size + 1}@listflow`, buf });
      } catch {
        byFile.set(l.photo, null); // file missing or unreadable: send the line without a photo
      }
    }
    const t = byFile.get(l.photo);
    if (t) out.set(l.id, t);
  }
  return out;
}

/** Auto or Manual for one supplier's purchase orders. */
export function setAutoSend(supplierId: number, on: boolean) {
  const old = db().prepare(`SELECT auto_send FROM suppliers WHERE id = ?`).get(supplierId) as { auto_send: number } | undefined;
  if (!old || !!old.auto_send === on) return;
  if (on) skipPassedCutoff(supplierId);
  db().prepare(`UPDATE suppliers SET auto_send = ? WHERE id = ?`).run(on ? 1 : 0, supplierId);
}

/** When Auto is pressed, or a cut-off is typed, after that time has gone today, the first automatic order is tomorrow's.
 *  Otherwise the supplier would be emailed within a minute, before the seller could look at it. */
export function skipPassedCutoff(supplierId: number): boolean {
  const { date, time } = ukNow();
  const s = db().prepare(`SELECT cutoff_time FROM suppliers WHERE id = ?`).get(supplierId) as { cutoff_time: string | null } | undefined;
  if (!s?.cutoff_time || s.cutoff_time > time) return false;
  db()
    .prepare(`INSERT INTO job_runs (key, last_date) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET last_date = excluded.last_date`)
    .run(`po:${supplierId}`, date);
  return true;
}

/** For suppliers on Auto set to "send straight away": order any shortfall now. */
export async function sendInstantOrders(): Promise<number[]> {
  const ids: number[] = [];
  const sups = db().prepare(`SELECT id, send_via FROM suppliers WHERE order_mode = 'instant' AND auto_send = 1`).all() as { id: number; send_via: string }[];
  for (const s of sups) {
    const draft = updateDraft(s.id);
    const id = draft ? (draft.added ? draft.id : null) : createPurchaseOrder(s.id);
    if (!id) continue;
    ids.push(id);
    if (!sendsByEmail(s.send_via)) continue; // WhatsApp and webstore orders wait in the "ready to send" list
    try {
      await emailPurchaseOrder(id);
    } catch {
      /* stored on the PO */
    }
  }
  return ids;
}

/** Runs after every sync: when customer orders have come in since last time (a shop, a CSV or typed by hand),
 *  suppliers on Auto and "straight away" are ordered from. */
export async function sendInstantForNewOrders(): Promise<number[]> {
  const d = db();
  const last = (d.prepare(`SELECT COALESCE(MAX(id), 0) n FROM orders`).get() as { n: number }).n;
  const seen = Number((d.prepare(`SELECT last_date FROM job_runs WHERE key = 'po-last-order'`).get() as { last_date: string } | undefined)?.last_date ?? 0);
  if (last <= seen) return [];
  d.prepare(`INSERT INTO job_runs (key, last_date) VALUES ('po-last-order', ?) ON CONFLICT(key) DO UPDATE SET last_date = excluded.last_date`).run(String(last));
  return sendInstantOrders();
}

/** Book goods in: adds received units to stock. Closes the PO when everything has arrived. */
export function receivePO(id: number, received: Record<number, number>, userId?: number) {
  const po = getPO(id);
  if (!po || po.status !== "open") return;
  const d = db();
  d.transaction(() => {
    for (const l of po.lines) {
      const q = Math.max(0, Math.min(received[l.id] ?? 0, l.qty - l.received_qty));
      if (!q) continue;
      d.prepare(`UPDATE po_lines SET received_qty = received_qty + ? WHERE id = ?`).run(q, l.id);
      if (l.product_id) moveStock(l.product_id, q, "goods in", po.po_number, userId);
    }
    const left = (d.prepare(`SELECT COALESCE(SUM(qty - received_qty), 0) n FROM po_lines WHERE po_id = ?`).get(id) as { n: number }).n;
    if (left <= 0) d.prepare(`UPDATE purchase_orders SET status = 'received', received_at = datetime('now') WHERE id = ?`).run(id);
  })();
}

/** Everything still to come on this PO is in. */
export function receiveAll(id: number, userId?: number) {
  const po = getPO(id);
  if (po) receivePO(id, Object.fromEntries(po.lines.map((l) => [l.id, l.qty - l.received_qty])), userId);
}

export function cancelPO(id: number) {
  db().prepare(`UPDATE purchase_orders SET status = 'cancelled' WHERE id = ? AND status = 'open'`).run(id);
}

/** A PO is done by itself once it has gone to the supplier. A website order also has to be paid first. */
function doneOnceSent(id: number) {
  db()
    .prepare(
      `UPDATE purchase_orders SET done_at = datetime('now') WHERE id = ? AND done_at IS NULL
         AND (paid_at IS NOT NULL OR supplier_id NOT IN (SELECT id FROM suppliers WHERE send_via = 'webstore'))`,
    )
    .run(id);
}

/** Hides a PO. It is kept as "deleted" so its number is never used again and it can be brought back.
 *  Anything not received goes back on the To order list; goods already booked in stay in stock. */
export function deletePO(id: number) {
  db().prepare(`UPDATE purchase_orders SET deleted_from = status, status = 'deleted' WHERE id = ? AND status != 'deleted'`).run(id);
}

export function restorePO(id: number) {
  db().prepare(`UPDATE purchase_orders SET status = COALESCE(deleted_from, 'open'), deleted_from = NULL WHERE id = ? AND status = 'deleted'`).run(id);
}

/** Every SKU that can go on a purchase order, this supplier's own first. Products with sizes or colours are left out: one of those has to be picked. */
export function orderableItems(supplierId = 0): OrderItem[] {
  return db()
    .prepare(
      `SELECT p.id, p.sku, p.title, p.supplier_sku, ${SUPPLIER_SQL} AS supplier_id FROM products p LEFT JOIN products pp ON pp.id = p.parent_id
       WHERE NOT EXISTS (SELECT 1 FROM products c WHERE c.parent_id = p.id) ORDER BY ${SUPPLIER_SQL} = ? DESC, p.sku`,
    )
    .all(supplierId) as OrderItem[];
}
export type OrderItem = { id: number; sku: string; title: string | null; supplier_sku: string | null; supplier_id: number | null };

/** An item typed by hand: one of our SKUs, or any words for something that is not in Products. */
export type NewLine = { item: string; code?: string; qty: number };

/** Adds a typed item to a PO. sum: units of an item already on it are added up. Returns what is wrong, or null. */
function addLine(poId: number, supplierId: number, x: NewLine, sum = false): string | null {
  const d = db();
  const text = x.item.trim();
  const code = x.code?.trim() || null;
  const qty = Math.max(1, x.qty);
  const p = d
    .prepare(`SELECT p.*, ${SUPPLIER_SQL} AS sup, EXISTS (SELECT 1 FROM products c WHERE c.parent_id = p.id) AS main FROM products p LEFT JOIN products pp ON pp.id = p.parent_id WHERE p.sku = ? COLLATE NOCASE`)
    .get(text) as { id: number; sku: string; title: string | null; supplier_sku: string | null; stock_location: string | null; cost_price: number | null; sup: number | null; main: number } | undefined;
  if (p?.main) return `${p.sku} comes in sizes or colours. Choose one of those.`;
  const twice = p
    ? d.prepare(`SELECT id FROM po_lines WHERE po_id = ? AND product_id = ?`).get(poId, p.id)
    : d.prepare(`SELECT id FROM po_lines WHERE po_id = ? AND product_id IS NULL AND title = ? COLLATE NOCASE AND COALESCE(supplier_sku, '') = ?`).get(poId, text, code ?? "");
  if (twice && sum) {
    d.prepare(`UPDATE po_lines SET added = ${FOR_ORDERS}, qty = qty + ?, by_hand = 1, typed_at = NULL, topped_at = datetime('now') WHERE id = ?`).run(qty, (twice as { id: number }).id);
    return null;
  }
  if (twice) return `${text} is already on this order. Change its quantity instead.`;
  const own = p?.sup === supplierId; // another supplier's code and cost mean nothing here
  // An item waiting orders need that is not in Products, typed by its SKU or title: this line is for those orders.
  const u = p ? undefined : unlistedItems().find((x) => x.key === text.toLowerCase());
  const line = d.prepare(`INSERT INTO po_lines (po_id, product_id, sku, supplier_sku, title, stock_location, qty, unit_cost, by_hand) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`).run(
    poId, p?.id ?? null, p?.sku ?? u?.sku ?? "", code ?? (own ? p!.supplier_sku : null), p ? p.title : u?.title || text, p?.stock_location ?? null, qty, own ? p!.cost_price : null,
  );
  if (u) linkToLine(Number(line.lastInsertRowid), u.key, qty);
  return null;
}

/** A purchase order typed by hand, added to the supplier's unsent one if there is one. Nothing is sent. Returns its id, or what is wrong. */
export function createManualPO(supplier: number | NewSupplier, lines: NewLine[]): number | string {
  const d = db();
  if (!lines.length) return "Add at least one item.";
  try {
    return d.transaction(() => {
      const supplierId = typeof supplier === "number" ? supplier : addSupplier(supplier);
      if (!d.prepare(`SELECT 1 FROM suppliers WHERE id = ?`).get(supplierId)) throw new Problem("Choose a supplier.");
      const draft = draftPO(supplierId);
      const id = draft ?? insertPO(supplierId, null);
      if (draft) d.prepare(`UPDATE purchase_orders SET edited_at = datetime('now') WHERE id = ?`).run(id);
      for (const l of lines) {
        const wrong = addLine(id, supplierId, l, !!draft);
        if (wrong) throw new Problem(wrong); // nothing is kept, the new supplier neither
      }
      return id;
    })();
  } catch (e) {
    if (e instanceof Problem) return e.message;
    throw e;
  }
}
class Problem extends Error {}

export type NewSupplier = { name: string; code: string; email: string; whatsapp: string; fulfilment: string };

/** A supplier typed on a new purchase order. The rest of its details can be added later under Suppliers. Starts on Manual. */
function addSupplier(s: NewSupplier): number {
  const d = db();
  const name = s.name.trim();
  if (!name) throw new Problem("Type the new supplier's name.");
  if (d.prepare(`SELECT 1 FROM suppliers WHERE name = ? COLLATE NOCASE`).get(name)) throw new Problem(`${name} is already in your suppliers. Choose it from the list.`);
  const email = s.email.trim() || null;
  const whatsapp = s.whatsapp.trim() || null;
  const code = s.code.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8) || null;
  return Number(
    d.prepare(`INSERT INTO suppliers (name, short_code, email, whatsapp, send_via, fulfilment) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(name, code, email, whatsapp, email && whatsapp ? "both" : whatsapp ? "whatsapp" : "email", s.fulfilment === "delivery" ? "delivery" : "collection").lastInsertRowid,
  );
}

/** Changes quantities on an open PO (0 takes the item off, never below what has arrived) and can add one item.
 *  What is changed by hand is kept as typed: orders dispatched later do not lower it (auto = ListFlow lowering a line itself).
 *  Returns what is wrong, or null when saved. */
export function editPO(id: number, qty: Record<number, number>, add?: NewLine | null, auto = false): string | null {
  let po = getPO(id);
  if (po?.status === "open" && !auto && !po.done_at && !po.paid_at) {
    updateDraft(po.supplier_id); // what came in until now is on it, so the typed number is about those orders too
    po = getPO(id);
  }
  if (!po || po.status !== "open") return "Only an open purchase order can be edited.";
  const d = db();
  const wanted = po.lines.map((l) => ({ l, q: Math.max(l.received_qty, qty[l.id] ?? l.qty) }));
  if (!add && wanted.every((w) => w.q === 0)) return "That would leave the order empty. Use Delete instead.";
  if (!add && wanted.every((w) => w.q === w.l.qty)) return null;
  // A saved message that is just a filled-in template can hold the old total, so it is written again when next sent.
  const contact = (d.prepare(`SELECT contact_name FROM suppliers WHERE id = ?`).get(po.supplier_id) as { contact_name: string | null }).contact_name;
  const plain = !!po.message && listTemplates().some((t) => renderTemplate(t.body, po, contact).trim() === po.message!.replace(/\r\n/g, "\n").trim());
  let wrong: string | null = null;
  const notOn = () => new Map(shortfall(po.supplier_id).map((l) => [l.product_id, l.need]));
  const byHand = !auto && !po.done_at && !po.paid_at;
  d.transaction(() => {
    const before = byHand ? notOn() : null;
    wrong = add ? addLine(id, po.supplier_id, add) : null;
    if (wrong) return;
    for (const { l, q } of wanted) {
      if (q === 0) d.prepare(`DELETE FROM po_lines WHERE id = ?`).run(l.id);
      else if (q !== l.qty) d.prepare(`UPDATE po_lines SET qty = @q, added = ${auto ? "MAX(0, MIN(added, added + @q - qty))" : "0, typed_at = datetime('now')"}, by_hand = MAX(by_hand, @hand) WHERE id = @id`).run({ q, hand: auto ? 0 : 1, id: l.id });
      if (!l.product_id && q < l.qty) fitLine(l.id, q);
    }
    // Waiting orders it no longer covers were left off on purpose, so updateDraft does not put them back.
    if (before) {
      const after = notOn();
      const left = leftOff(id);
      for (const item of new Set([...before.keys(), ...after.keys()])) {
        const more = (after.get(item) ?? 0) - (before.get(item) ?? 0);
        if (more) setLeftOff(id, item, (left.get(item) ?? 0) + more);
      }
    }
    d.prepare(`UPDATE purchase_orders SET edited_at = datetime('now')${plain ? ", message = NULL" : ""} WHERE id = ?`).run(id);
    const left = (d.prepare(`SELECT COALESCE(SUM(qty - received_qty), 0) n FROM po_lines WHERE po_id = ?`).get(id) as { n: number }).n;
    if (left <= 0) d.prepare(`UPDATE purchase_orders SET status = 'received', received_at = datetime('now') WHERE id = ?`).run(id);
  })();
  return wrong;
}

/**
 * Orders that were just dispatched (on their shop, or marked here) or deleted no longer need goods bought.
 *  - Goods on a purchase order already with the supplier and not booked in yet are taken to be the ones they used.
 *  - Otherwise the goods came from elsewhere: those units are counted in, and come off a purchase order made for them
 *    that has not gone to the supplier. What other waiting orders need, and anything added by hand, stays on it.
 * What was counted in is kept on the order (goods_in), so goodsNeededAgain can take it back.
 * Returns the numbers of the purchase orders changed.
 */
export function goodsNotNeeded(orderIds: number[]): string[] {
  const d = db();
  const changed = new Set<string>();
  const order = d.prepare(`SELECT o.created_at, o.order_ref FROM orders o WHERE o.id = ? AND (o.status = 'shipped' OR (o.status = 'deleted' AND o.deleted_from != 'cancelled')) AND NOT ${TO_BUY_FOR} AND COALESCE(o.goods_in, '') = ''`);
  const items = d.prepare(`SELECT product_id AS id, SUM(qty) AS qty FROM order_items WHERE order_id = ? AND product_id IS NOT NULL GROUP BY product_id`);
  const poLines = d.prepare(
    `SELECT l.id, l.po_id, l.qty, l.qty - l.received_qty AS open, COALESCE(l.topped_at, po.created_at) AS created_at, ${UNSENT} AS unsent, ${FOR_ORDERS} AS mine
     FROM po_lines l JOIN purchase_orders po ON po.id = l.po_id WHERE l.product_id = ? AND po.status = 'open' ORDER BY po.id DESC`,
  );
  const linked = d.prepare(`SELECT po_line_id AS line FROM order_items WHERE order_id = ? AND product_id = ? AND po_line_id IS NOT NULL`);
  const linkedWaiting = d.prepare(`SELECT i.po_line_id AS line FROM order_items i JOIN orders o ON o.id = i.order_id WHERE i.product_id = ? AND i.po_line_id IS NOT NULL AND ${TO_BUY_FOR}`);
  const level = d.prepare(
    `SELECT MAX(COALESCE(p.keep_qty, 0), 0) - p.stock_qty AS short,
       COALESCE((SELECT SUM(i.qty) FROM order_items i JOIN orders o ON o.id = i.order_id WHERE i.product_id = p.id AND ${TO_BUY_FOR}), 0) AS waiting
     FROM products p WHERE p.id = ?`,
  );
  const sum = (x: { open: number }[]) => x.reduce((a, l) => a + l.open, 0);
  d.transaction(() => {
    for (const orderId of orderIds) {
      const o = order.get(orderId) as { created_at: string; order_ref: string } | undefined;
      if (!o) continue;
      const counted: Record<number, number> = {};
      for (const n of unlistedNotNeeded(orderId)) changed.add(n);
      for (const g of items.all(orderId) as { id: number; qty: number }[]) {
        const lines = poLines.all(g.id) as { id: number; po_id: number; qty: number; open: number; created_at: string; unsent: number; mine: number }[];
        const { short, waiting } = level.get(g.id) as { short: number; waiting: number };
        const elsewhere = Math.min(g.qty, short - waiting - sum(lines.filter((l) => !l.unsent)));
        if (elsewhere <= 0) continue;
        counted[g.id] = elsewhere;
        moveStock(g.id, elsewhere, "dispatched, not on a purchase order", o.order_ref);
        // First the purchase order this order's item was switched to, last the ones other waiting orders were switched to.
        const mine = linked.all(orderId, g.id) as { line: number }[];
        const others = linkedWaiting.all(g.id) as { line: number }[];
        const rank = (l: { id: number }) => (mine.some((x) => x.line === l.id) ? 0 : others.some((x) => x.line === l.id) ? 2 : 1);
        const unsent = lines.filter((l) => l.unsent).sort((a, b) => rank(a) - rank(b));
        let off = Math.min(elsewhere, sum(unsent) - Math.max(0, Math.min(short - elsewhere, waiting)));
        for (const l of unsent) {
          if (off <= 0) break;
          if (l.created_at < o.created_at) continue; // made before this order came in, so not for it
          const q = Math.min(off, l.open, l.mine); // not what the seller typed
          if (q <= 0) continue;
          off -= q;
          const po = getPO(l.po_id)!;
          // Nothing left on it: the whole purchase order goes.
          if (q >= l.qty && po.lines.length === 1) deletePO(po.id);
          else editPO(po.id, { [l.id]: l.qty - q }, null, true);
          changed.add(po.po_number);
        }
      }
      d.prepare(`UPDATE orders SET goods_in = ? WHERE id = ?`).run(JSON.stringify(counted), orderId);
    }
  })();
  return [...changed];
}

/** The order's items that are not in Products come off the purchase order they were put on, unless the supplier has it or the
 *  seller typed the number. They are free to be ordered again if the order is put back. Returns the purchase orders changed. */
export function unlistedNotNeeded(orderId: number): string[] {
  const d = db();
  const rows = d
    .prepare(
      `SELECT i.id, i.qty, l.id AS line, l.po_id FROM order_items i JOIN po_lines l ON l.id = i.po_line_id JOIN purchase_orders po ON po.id = l.po_id
       WHERE i.order_id = ? AND i.product_id IS NULL AND po.status = 'open' AND l.by_hand = 0 AND l.received_qty = 0 AND ${UNSENT}`,
    )
    .all(orderId) as { id: number; qty: number; line: number; po_id: number }[];
  return rows.map((x) => {
    const po = getPO(x.po_id)!;
    const qty = po.lines.find((l) => l.id === x.line)?.qty ?? 0;
    d.prepare(`UPDATE order_items SET po_line_id = NULL WHERE id = ?`).run(x.id);
    if (x.qty >= qty && po.lines.length === 1) deletePO(po.id);
    else editPO(po.id, { [x.line]: qty - x.qty }, null, true);
    return po.po_number;
  });
}

/** An order put back to awaiting dispatch needs its goods again: undoes goodsNotNeeded, so they show under To order. */
export function goodsNeededAgain(orderId: number) {
  const d = db();
  const o = d.prepare(`SELECT o.goods_in, o.order_ref FROM orders o WHERE o.id = ? AND ${TO_BUY_FOR} AND o.goods_in != ''`).get(orderId) as { goods_in: string; order_ref: string } | undefined;
  if (!o) return;
  for (const [id, qty] of Object.entries(JSON.parse(o.goods_in) as Record<string, number>)) moveStock(Number(id), -qty, "waiting for dispatch again", o.order_ref);
  d.prepare(`UPDATE orders SET goods_in = NULL WHERE id = ?`).run(orderId);
}

export const sendsByEmail = (via: string | null | undefined) => !via || via === "email" || via === "both";

/** International number for wa.me links: UK 07... becomes 447... */
export function waNumber(n: string | null | undefined) {
  let d = String(n ?? "").replace(/[^\d+]/g, "");
  if (d.startsWith("+")) d = d.slice(1);
  else if (d.startsWith("00")) d = d.slice(2);
  else if (d.startsWith("0")) d = "44" + d.slice(1);
  return d.length >= 10 ? d : null;
}

/** The WhatsApp message for a PO, exactly as it is typed in for you: the message, then the item list.
 *  A website order that is paid only tells the supplier so. */
export function whatsappText(po: FullPO) {
  const s = getSettings();
  const paid = po.send_via === "webstore" && !!po.paid_at;
  const message = paid ? "" : poWords(po).message;
  const note = paid ? "We have paid online for this order. Please notify us when it is ready to collect." : null;
  // Plain text only: no links. Photos go in the emailed PO.
  const lines = po.lines.map((l) => `• ${l.qty} x ${l.supplier_sku ? l.supplier_sku + " " : ""}${l.title ?? l.sku}`).join("\n");
  return [
    message.trim(),
    "",
    `*Purchase order ${po.po_number}*`,
    lines,
    "",
    note ?? (po.fulfilment === "delivery" ? "Please deliver." : "We will collect. Please notify us when it is ready to collect."),
    s.vat_number ? `VAT no. ${s.vat_number}` : "",
  ].filter((x, i, a) => x !== "" || a[i - 1] !== "").join("\n").trim();
}

export function waLink(number: string | null | undefined, text: string) {
  const n = waNumber(number);
  return n ? `https://wa.me/${n}?text=${encodeURIComponent(text)}` : `https://wa.me/?text=${encodeURIComponent(text)}`;
}

/** Open POs sorted into the piles shown on the Purchase orders page. One stays in a pile until its goods are booked in. */
export function poQueues() {
  const open = listPOs(5000).filter((p) => p.status === "open");
  const waiting = open.filter((p) => !p.done_at);
  return {
    toSend: waiting.filter((p) => p.send_via !== "webstore"),
    toPay: waiting.filter((p) => p.send_via === "webstore" && !p.paid_at),
    paidToNotify: waiting.filter((p) => p.send_via === "webstore" && p.paid_at),
    toCollect: open.filter((p) => p.done_at && p.fulfilment !== "delivery"),
    toArrive: open.filter((p) => p.done_at && p.fulfilment === "delivery"),
  };
}

export function markPO(id: number, what: "whatsapp" | "paid" | "unpaid" | "done" | "undone" | "fulfilment", value?: string) {
  const d = db();
  if (what === "whatsapp") {
    const po = getPO(id);
    if (!waNumber(po?.supplier_whatsapp || po?.supplier_phone)) return; // nobody to send it to
  }
  if (what === "whatsapp") d.prepare(`UPDATE purchase_orders SET whatsapp_sent_at = datetime('now') WHERE id = ?`).run(id);
  if (what === "whatsapp") doneOnceSent(id);
  if (what === "paid") d.prepare(`UPDATE purchase_orders SET paid_at = datetime('now') WHERE id = ?`).run(id);
  if (what === "paid" && getPO(id)?.whatsapp_sent_at) doneOnceSent(id);
  if (what === "unpaid") d.prepare(`UPDATE purchase_orders SET paid_at = NULL, done_at = NULL WHERE id = ?`).run(id);
  if (what === "done") d.prepare(`UPDATE purchase_orders SET done_at = datetime('now') WHERE id = ?`).run(id);
  if (what === "undone") d.prepare(`UPDATE purchase_orders SET done_at = NULL WHERE id = ?`).run(id);
  if (what === "fulfilment") d.prepare(`UPDATE purchase_orders SET fulfilment = ? WHERE id = ?`).run(value === "delivery" ? "delivery" : "collection", id);
}

/** Emails the PO if this supplier takes orders by email; WhatsApp and webstore POs wait for a button press. */
export async function autoSend(id: number): Promise<"emailed" | "waiting" | "failed"> {
  const po = getPO(id);
  if (!po || !sendsByEmail(po.send_via)) return "waiting";
  try {
    await emailPurchaseOrder(id);
    return "emailed";
  } catch {
    return "failed";
  }
}

/** The supplier's basket on their website, filled with this PO, where the site allows it.
 *  The link opens in the seller's own browser, where they are already signed in: ListFlow never needs the password.
 *  shopify: {site}/cart/{variant}:{qty},…  (supplier code = the Shopify variant ID)
 *  custom:  a link with {items}, each item as {code}:{qty} joined by commas, or with {code}/{qty} for one item.
 *  quick:   opens their quick-order page; the CSV (code,qty) is downloaded to upload or paste there. */
export function basketFor(po: PO & { lines: POLine[] }): { href: string | null; csv: boolean; missing: string[]; mode: string } {
  const mode = po.basket_mode || "list";
  const site = (po.webstore_url || "").replace(/\/+$/, "");
  const lines = po.lines.filter((l) => l.qty > 0);
  const missing = lines.filter((l) => !l.supplier_sku?.trim()).map((l) => l.sku || l.title || "");
  const items = lines.filter((l) => l.supplier_sku?.trim()).map((l) => ({ code: encodeURIComponent(l.supplier_sku!.trim()), qty: l.qty }));
  if (mode === "shopify" && site) {
    let origin = site;
    try {
      origin = new URL(site).origin;
    } catch {}
    return { href: items.length ? `${origin}/cart/${items.map((i) => `${i.code}:${i.qty}`).join(",")}` : null, csv: false, missing, mode };
  }
  if (mode === "custom" && po.basket_url) {
    const t = po.basket_url;
    const href = t.includes("{items}")
      ? t.replace("{items}", items.map((i) => `${i.code}:${i.qty}`).join(","))
      : items.length === 1
        ? t.replace("{code}", items[0].code).replace("{qty}", String(items[0].qty))
        : null;
    return { href: items.length ? href : null, csv: !t.includes("{items}") && items.length > 1, missing, mode };
  }
  if (mode === "quick") return { href: po.basket_url || site || null, csv: true, missing, mode };
  return { href: site || null, csv: false, missing, mode: "list" };
}

/** Code,quantity rows for a supplier's quick-order upload. */
export function basketCsv(po: PO & { lines: POLine[] }): string {
  const q = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  return ["code,quantity", ...po.lines.filter((l) => l.qty > 0).map((l) => `${q(l.supplier_sku || l.sku)},${l.qty}`)].join("\n") + "\n";
}
