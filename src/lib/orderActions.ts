import { db } from "./db";
import { cancelOrder, deleteOrder, moveStock, restoreOrder } from "./orders";
import { goodsNeededAgain, goodsNotNeeded } from "./purchasing";
import { assignCouriers } from "./shipping";
import { setGroup } from "./orderGroups";

// Actions from the Orders page menu. Each takes a list of order ids and returns a short message.

const ph = (ids: number[]) => ids.map(() => "?").join(",");
const statusOf = (id: number) => (db().prepare(`SELECT status FROM orders WHERE id = ?`).get(id) as { status: string } | undefined)?.status;

/** Runs the courier rules again for these orders (only ones not yet despatched). */
export function applyPostage(ids: number[]) {
  const open = db().prepare(`SELECT id FROM orders WHERE id IN (${ph(ids)}) AND status = 'new'`).all(...ids) as { id: number }[];
  if (!open.length) return "Only orders still to ship can get postage.";
  db().prepare(`UPDATE orders SET courier_id = NULL WHERE id IN (${ph(open.map((o) => o.id))})`).run(...open.map((o) => o.id));
  assignCouriers(open.map((o) => o.id));
  const got = (db().prepare(`SELECT COUNT(*) n FROM orders WHERE id IN (${ph(open.map((o) => o.id))}) AND courier_id IS NOT NULL`).get(...open.map((o) => o.id)) as { n: number }).n;
  return `Postage applied to ${got} of ${open.length} order(s) using your courier rules.${got < open.length ? " The rest match no rule: choose a shipping service for them." : ""}`;
}

/** Puts these orders (still to ship) into a new shipping batch. */
export function createBatchFor(ids: number[]): { batch: number | null; msg: string } {
  const d = db();
  const open = (d.prepare(`SELECT id FROM orders WHERE id IN (${ph(ids)}) AND status = 'new'`).all(...ids) as { id: number }[]).map((r) => r.id);
  if (!open.length) return { batch: null, msg: "None of these orders are waiting to ship, so no batch was made." };
  assignCouriers(open);
  let batch = 0;
  d.transaction(() => {
    batch = Number(d.prepare(`INSERT INTO shipping_batches (order_count, auto) VALUES (?, 0)`).run(open.length).lastInsertRowid);
    d.prepare(
      `UPDATE orders SET status = 'labelling', shipping_batch_id = ?,
         carrier = COALESCE((SELECT name FROM couriers WHERE couriers.id = orders.courier_id), carrier)
       WHERE id IN (${ph(open)})`,
    ).run(batch, ...open);
  })();
  return { batch, msg: `Batch ${batch} made with ${open.length} order(s). Find its courier files on the Despatch page.` };
}

/** Copies an order (for a replacement or resend). The copy takes its items off stock. */
export function cloneOrder(id: number, userId?: number) {
  const d = db();
  const o = d.prepare(`SELECT * FROM orders WHERE id = ?`).get(id) as Record<string, unknown> | undefined;
  if (!o) return null;
  const base = String(o.order_ref);
  let ref = `${base}-C1`;
  for (let n = 2; d.prepare(`SELECT 1 FROM orders WHERE order_ref = ?`).get(ref); n++) ref = `${base}-C${n}`;
  let newId = 0;
  d.transaction(() => {
    newId = Number(
      d
        .prepare(
          `INSERT INTO orders (account_id, channel_label, order_ref, order_date, buyer_name, address1, address2, address3, city, county, postcode, country, phone, email, shipping_service, total, courier_id, tags, group_key, clone_of)
           VALUES (?, ?, ?, datetime('now'), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(o.account_id, o.channel_label, ref, o.buyer_name, o.address1, o.address2, o.address3, o.city, o.county, o.postcode, o.country, o.phone, o.email, o.shipping_service, o.total, o.courier_id, o.tags, o.group_key, id)
        .lastInsertRowid,
    );
    const items = d.prepare(`SELECT product_id, sku, title, qty, price FROM order_items WHERE order_id = ?`).all(id) as { product_id: number | null; sku: string | null; title: string | null; qty: number; price: number | null }[];
    for (const i of items) {
      d.prepare(`INSERT INTO order_items (order_id, product_id, sku, title, qty, price) VALUES (?, ?, ?, ?, ?, ?)`).run(newId, i.product_id, i.sku, i.title, i.qty, i.price);
      if (i.product_id) moveStock(i.product_id, -i.qty, "cloned order", ref, userId);
    }
  })();
  return { id: newId, ref };
  // A copy is your own resend: its tracking is never sent to the marketplace (see pushTracking).
}

/** Marks orders as despatched. With a tracking number, it is sent back to the marketplace on the next sync. */
export function markDespatched(ids: number[], opts: { carrier?: string; tracking?: string } = {}) {
  const d = db();
  const done: number[] = [];
  for (const id of ids) {
    const st = statusOf(id);
    if (st !== "new" && st !== "labelling") continue;
    const tracking = ids.length === 1 ? opts.tracking?.trim() || null : null;
    const carrier = opts.carrier?.trim() || null;
    d.prepare(
      `UPDATE orders SET status = 'shipped', shipped_at = datetime('now'),
         carrier = COALESCE(?, carrier), tracking_number = COALESCE(?, tracking_number),
         tracking_sent = CASE WHEN COALESCE(?, tracking_number) IS NULL THEN 1 ELSE 0 END,
         goods_in = '' -- by hand, so its goods are not waited for, also with a Click & Drop label
       WHERE id = ?`,
    ).run(carrier, tracking, tracking, id);
    done.push(id);
  }
  const pos = goodsNotNeeded(done);
  return done.length ? `Marked ${done.length} order(s) as dispatched.${pos.length ? ` Their items came off ${pos.join(", ")}, which you have not sent yet.` : ""}` : "Only orders still to ship can be marked as dispatched.";
}

/** Puts orders back to "To ship". A cancelled order takes its items off stock again. */
export function resetStatus(ids: number[], userId?: number) {
  const d = db();
  let n = 0;
  for (const id of ids) {
    const o = d.prepare(`SELECT status, order_ref FROM orders WHERE id = ?`).get(id) as { status: string; order_ref: string } | undefined;
    if (!o || o.status === "new" || o.status === "deleted") continue;
    d.transaction(() => {
      if (o.status === "cancelled") {
        const items = d.prepare(`SELECT product_id, qty FROM order_items WHERE order_id = ? AND product_id IS NOT NULL`).all(id) as { product_id: number; qty: number }[];
        for (const i of items) moveStock(i.product_id, -i.qty, "order reset", o.order_ref, userId);
      }
      d.prepare(
        `UPDATE orders SET status = 'new', shipping_batch_id = NULL, shipped_at = NULL, clickdrop_id = NULL, tracking_number = NULL, tracking_sent = 0, tracking_error = NULL, packed_at = NULL, archived_at = NULL,
           channel_shipped_at = NULL, channel_check = CASE WHEN status IN ('shipped','cancelled') THEN 0 ELSE channel_check END WHERE id = ?`, // put back by hand: not marked as dispatched or cancelled again by itself
      ).run(id);
      goodsNeededAgain(id);
    })();
    n++;
  }
  return n ? `${n} order(s) put back to To ship.` : "These orders are already waiting to ship.";
}

export type OrderEdit = {
  buyer_name: string;
  address1: string;
  address2: string;
  address3: string;
  city: string;
  county: string;
  postcode: string;
  country: string;
  phone: string;
  email: string;
  total: number | null;
  courier_id: number | null;
  items: { id?: number; sku: string; title: string; qty: number; price: number | null }[];
};

/** Saves address (only for people who can see it) and package contents. Stock follows the item changes while the order is still to ship. */
export function updateOrder(id: number, e: OrderEdit, userId?: number, withBuyer = true) {
  const d = db();
  const o = d.prepare(`SELECT status, order_ref FROM orders WHERE id = ?`).get(id) as { status: string; order_ref: string } | undefined;
  if (!o) throw new Error("Order not found");
  const live = o.status === "new" || o.status === "labelling";
  const findProduct = d.prepare(`SELECT id FROM products WHERE sku = ? COLLATE NOCASE`);
  d.transaction(() => {
    if (withBuyer)
      d.prepare(
        `UPDATE orders SET buyer_name = enc(?), address1 = enc(?), address2 = enc(?), address3 = enc(?), city = enc(?), county = enc(?), postcode = enc(?), country = ?, phone = enc(?), email = enc(?) WHERE id = ?`,
      ).run(
        e.buyer_name || null, e.address1 || null, e.address2 || null, e.address3 || null, e.city || null, e.county || null, e.postcode.toUpperCase() || null,
        e.country || "GB", e.phone || null, e.email || null, id,
      );
    d.prepare(
      `UPDATE orders SET total = ?,
         courier_id = CASE WHEN ? THEN ? ELSE courier_id END,
         carrier = CASE WHEN ? AND ? IS NOT NULL THEN (SELECT name FROM couriers WHERE id = ?) ELSE carrier END
       WHERE id = ?`,
    ).run(e.total, live ? 1 : 0, e.courier_id, live ? 1 : 0, e.courier_id, e.courier_id, id);
    const old = d.prepare(`SELECT id, product_id, qty FROM order_items WHERE order_id = ?`).all(id) as { id: number; product_id: number | null; qty: number }[];
    const keep = new Set(e.items.filter((i) => i.id).map((i) => i.id!));
    // Removed lines: stock back.
    for (const l of old) {
      if (keep.has(l.id)) continue;
      if (live && l.product_id) moveStock(l.product_id, l.qty, "order edited", o.order_ref, userId);
      d.prepare(`DELETE FROM order_items WHERE id = ?`).run(l.id);
    }
    for (const i of e.items) {
      if (!i.sku && !i.title) continue;
      const qty = Math.max(1, Math.round(i.qty) || 1);
      const p = i.sku ? (findProduct.get(i.sku) as { id: number } | undefined) : undefined;
      const prev = i.id ? old.find((l) => l.id === i.id) : undefined;
      if (prev) {
        if (live && prev.product_id) moveStock(prev.product_id, prev.qty, "order edited", o.order_ref, userId);
        d.prepare(`UPDATE order_items SET product_id = ?, sku = ?, title = ?, qty = ?, price = ? WHERE id = ?`).run(p?.id ?? null, i.sku || null, i.title || null, qty, i.price, prev.id);
      } else {
        d.prepare(`INSERT INTO order_items (order_id, product_id, sku, title, qty, price) VALUES (?, ?, ?, ?, ?, ?)`).run(id, p?.id ?? null, i.sku || null, i.title || null, qty, i.price);
      }
      if (live && p) moveStock(p.id, -qty, "order edited", o.order_ref, userId);
    }
  })();
}

export function runSimple(op: string, ids: number[], userId: number, data: Record<string, string>) {
  const d = db();
  switch (op) {
    case "postage":
      return applyPostage(ids);
    case "service": {
      const c = Number(data.courier_id) || null;
      const st = d.prepare(`UPDATE orders SET courier_id = ?, carrier = COALESCE((SELECT name FROM couriers WHERE id = ?), carrier) WHERE id = ? AND status IN ('new', 'labelling')`);
      for (const id of ids) st.run(c, c, id);
      return c ? "Shipping service set." : "Shipping service cleared.";
    }
    case "group":
      setGroup(ids, data.group ?? "");
      return "Moved.";
    case "tag": {
      const tag = (data.tag ?? "").trim();
      if (!tag) return "Type a tag first.";
      for (const id of ids) {
        const cur = (d.prepare(`SELECT tags FROM orders WHERE id = ?`).get(id) as { tags: string | null } | undefined)?.tags;
        const list = (cur || "").split(",").map((t) => t.trim()).filter(Boolean);
        if (!list.includes(tag)) list.push(tag);
        d.prepare(`UPDATE orders SET tags = ? WHERE id = ?`).run(list.join(", "), id);
      }
      return `Tag “${tag}” added.`;
    }
    case "untag":
      for (const id of ids) d.prepare(`UPDATE orders SET tags = NULL WHERE id = ?`).run(id);
      return "Tags removed.";
    case "despatched":
      return markDespatched(ids);
    case "despatched_other":
      return markDespatched(ids, { carrier: data.carrier, tracking: data.tracking });
    case "reset":
      return resetStatus(ids, userId);
    case "cancel": {
      let n = 0;
      for (const id of ids) {
        const st = statusOf(id);
        if (st === "new" || st === "labelling") {
          cancelOrder(id, userId);
          n++;
        }
      }
      return n ? `Cancelled ${n} order(s). Their items are back in stock.` : "Only orders still to ship can be cancelled.";
    }
    case "archive": {
      const n = d.prepare(`UPDATE orders SET archived_at = datetime('now') WHERE id IN (${ph(ids)}) AND status IN ('shipped','cancelled') AND archived_at IS NULL`).run(...ids).changes;
      const left = ids.length - n;
      return n ? `Archived ${n} order(s).${left ? ` ${left} left where they were: only dispatched or cancelled orders can be archived.` : ""} Find them under Status, Archived.` : "Only dispatched or cancelled orders can be archived.";
    }
    case "unarchive":
      return `Moved ${d.prepare(`UPDATE orders SET archived_at = NULL WHERE id IN (${ph(ids)}) AND archived_at IS NOT NULL`).run(...ids).changes} order(s) out of Archived.`;
    case "delete":
      for (const id of ids) deleteOrder(id);
      return `Deleted ${ids.length} order(s) from ListFlow. Nothing changed on your shops. They are under Deleted if you need them back.`;
    case "restore":
      return `Restored ${ids.filter((id) => restoreOrder(id)).length} order(s).`;
  }
  return "Unknown action.";
}
