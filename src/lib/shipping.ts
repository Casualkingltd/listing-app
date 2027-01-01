import { orderNo } from "@/lib/orderNo";
import { idFromOrderNo } from "./orderNo";
import { db } from "./db";
import { readBuyer } from "./secrets";
import { getSettings } from "./settings";
import { toCsv } from "./csv";
import { chooseCourier, getCourier, listCouriers, listRules, parseColumns } from "./couriers";

export type OrderRow = {
  id: number;
  account_id: number | null;
  account_name: string | null;
  account_channel: string | null;
  order_ref: string;
  order_date: string;
  buyer_name: string | null;
  address1: string | null;
  address2: string | null;
  address3: string | null;
  city: string | null;
  county: string | null;
  postcode: string | null;
  country: string | null;
  phone: string | null;
  email: string | null;
  shipping_service: string | null;
  total: number | null;
  status: string;
  tracking_number: string | null;
  carrier: string | null;
  shipping_batch_id: number | null;
  shipped_at: string | null;
  tracking_sent: number;
  courier_id: number | null;
  tags?: string | null;
  channel_label?: string | null;
  group_key?: string | null;
  tracking_error?: string | null;
  label_file?: string | null;
  label_error?: string | null;
  clickdrop_id?: string | null;
  clone_of?: number | null;
  label_printed_at?: string | null;
  note_printed_at?: string | null;
  channel_shipped_at?: string | null;
  ship_by?: string | null;
  archived_at?: string | null;
};

export type ItemRow = {
  id: number;
  order_id: number;
  order_ref: string;
  product_id: number | null;
  sku: string | null;
  title: string | null;
  qty: number;
  price: number | null;
  stock_location: string | null;
  supplier_name: string | null;
  weight_g: number | null;
  product_title: string | null;
  item_ref?: string | null;
  image_url?: string | null;
};

const ORDER_SELECT = `SELECT o.*, a.name AS account_name, a.channel AS account_channel FROM orders o LEFT JOIN accounts a ON a.id = o.account_id`;

export function listOrders(filter: { status?: string | string[]; batch?: number; q?: string; limit?: number } = {}): OrderRow[] {
  const where: string[] = [];
  const args: unknown[] = [];
  if (filter.status) {
    const list = [filter.status].flat();
    where.push(`o.status IN (${list.map(() => "?").join(",")})`);
    args.push(...list);
  } else where.push(`o.status != 'deleted'`);
  if (filter.batch) {
    where.push(`o.shipping_batch_id = ?`);
    args.push(filter.batch);
  }
  if (filter.q) {
    // Our own order number (LF00065) finds that order; otherwise search the usual fields.
    const own = idFromOrderNo(filter.q);
    where.push(`(o.id = ? OR o.order_ref LIKE ? OR dec(o.buyer_name) LIKE ? OR dec(o.postcode) LIKE ? OR o.tracking_number LIKE ?)`);
    const l = `%${filter.q}%`;
    args.push(own ?? -1, l, l, l, l);
  }
  return (db()
    .prepare(`${ORDER_SELECT} ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY o.order_date DESC, o.id DESC LIMIT ${Math.min(filter.limit ?? 500, 20000)}`)
    .all(...args) as OrderRow[]).map(readBuyer);
}

export function itemsFor(orderIds: number[]): ItemRow[] {
  if (!orderIds.length) return [];
  return db()
    .prepare(
      `SELECT oi.id, oi.order_id, o.order_ref, oi.product_id, oi.sku, oi.title, oi.qty, oi.price, oi.item_ref, oi.image_url,
         p.stock_location, p.weight_g, p.title AS product_title, s.name AS supplier_name
       FROM order_items oi JOIN orders o ON o.id = oi.order_id
       LEFT JOIN products p ON p.id = oi.product_id LEFT JOIN suppliers s ON s.id = p.supplier_id
       WHERE oi.order_id IN (${orderIds.map(() => "?").join(",")})`,
    )
    .all(...orderIds) as ItemRow[];
}

function orderWeightValue(o: OrderRow, its: ItemRow[], defaultWeight: number) {
  const weight_g = its.reduce((a, i) => a + (i.weight_g ?? defaultWeight) * i.qty, 0);
  const value = o.total ?? its.reduce((a, i) => a + (i.price ?? 0) * i.qty, 0);
  return { weight_g, value };
}

/** Gives each new order without a courier one, using the courier rules. */
export function assignCouriers(orderIds?: number[]) {
  const d = db();
  const s = getSettings();
  const defW = Number(s.default_weight_g) || 0;
  const orders = (listOrders({ status: "new" }) as OrderRow[]).filter((o) => !o.courier_id && (!orderIds || orderIds.includes(o.id)));
  if (!orders.length) return;
  const items = itemsFor(orders.map((o) => o.id));
  const rules = listRules();
  const couriers = listCouriers(true);
  const upd = d.prepare(`UPDATE orders SET courier_id = ? WHERE id = ?`);
  for (const o of orders) {
    const its = items.filter((i) => i.order_id === o.id);
    const { weight_g, value } = orderWeightValue(o, its, defW);
    const c = chooseCourier({ account_id: o.account_id, postcode: o.postcode, weight_g, value }, rules, couriers);
    if (c) upd.run(c, o.id);
  }
}

/** Puts every new order into a shipping batch (the labels for today's dispatch). */
export function createShippingBatch(auto = false): number | null {
  const d = db();
  assignCouriers();
  const ids = (d.prepare(`SELECT id FROM orders WHERE status = 'new'`).all() as { id: number }[]).map((r) => r.id);
  if (!ids.length) return null;
  let batch = 0;
  d.transaction(() => {
    batch = Number(d.prepare(`INSERT INTO shipping_batches (order_count, auto) VALUES (?, ?)`).run(ids.length, auto ? 1 : 0).lastInsertRowid);
    d.prepare(
      `UPDATE orders SET status = 'labelling', shipping_batch_id = ?,
         carrier = COALESCE((SELECT name FROM couriers WHERE couriers.id = orders.courier_id), carrier)
       WHERE status = 'new'`,
    ).run(batch);
  })();
  return batch;
}

export function listBatches() {
  return db().prepare(`SELECT * FROM shipping_batches ORDER BY id DESC LIMIT 60`).all() as { id: number; created_at: string; order_count: number; auto: number }[];
}

/** How many orders in a batch go with each courier. */
export function batchCouriers(batchId: number) {
  return db()
    .prepare(
      `SELECT o.courier_id, COALESCE(c.name, 'No courier') AS name, COUNT(*) n FROM orders o LEFT JOIN couriers c ON c.id = o.courier_id
       WHERE o.shipping_batch_id = ? AND o.status != 'cancelled' GROUP BY o.courier_id ORDER BY c.sort`,
    )
    .all(batchId) as { courier_id: number | null; name: string; n: number }[];
}

/** The orders in a shipping file that go with one courier. */
export const courierOrders = (batchId: number, courierId: number) => listOrders({ batch: batchId }).filter((o) => o.status !== "cancelled" && o.courier_id === courierId);

/** The upload file for one courier, in that courier's column layout. */
export function courierCsv(batchId: number, courierId: number) {
  const s = getSettings();
  const courier = getCourier(courierId);
  if (!courier) return "";
  const cols = parseColumns(courier.columns);
  const orders = courierOrders(batchId, courierId);
  const items = itemsFor(orders.map((o) => o.id));
  const defW = Number(s.default_weight_g) || 0;
  const rows = orders.map((o) => {
    const its = items.filter((i) => i.order_id === o.id);
    const { weight_g, value } = orderWeightValue(o, its, defW);
    const v: Record<string, string | number> = {
      order_ref: o.order_ref,
      name: o.buyer_name ?? "",
      address1: o.address1 ?? "",
      address2: o.address2 ?? "",
      address3: o.address3 ?? "",
      town: o.city ?? "",
      county: o.county ?? "",
      postcode: o.postcode ?? "",
      country: o.country ?? "GB",
      email: o.email ?? "",
      phone: o.phone ?? "",
      order_date: o.order_date.slice(0, 10),
      value: Math.round(value * 100) / 100,
      weight_g: weight_g || "",
      weight_kg: weight_g ? Math.round(weight_g) / 1000 : "",
      service: o.shipping_service || courier.default_service || s.default_service || "",
      package: s.default_package || "",
      description: its.map((i) => i.product_title || i.title || i.sku).join("; ").slice(0, 200),
      skus: its.map((i) => `${i.sku ?? "?"} x${i.qty}`).join("; "),
      units_sku: its.map((i) => `${i.qty}x${i.sku ?? "?"}`).join(", "),
      lf_no: orderNo(o.id),
      units: its.reduce((a, i) => a + i.qty, 0),
      rows: [...new Set(its.map((i) => i.stock_location).filter(Boolean))].join(", "),
      channel: o.account_name ?? "",
    };
    return Object.fromEntries(cols.map((c) => [c.header, c.fixed ?? (c.field ? v[c.field] : "")]));
  });
  return toCsv(rows);
}

/** Tracking file for one account, for its bulk tracking upload (until the account is connected). */
export function trackingCsv(accountId: number) {
  const rows = db()
    .prepare(
      `SELECT order_ref, tracking_number, carrier, shipped_at FROM orders
       WHERE account_id = ? AND status = 'shipped' AND tracking_sent = 0 AND tracking_number IS NOT NULL ORDER BY shipped_at`,
    )
    .all(accountId) as { order_ref: string; tracking_number: string; carrier: string | null; shipped_at: string | null }[];
  return toCsv(
    rows.map((r) => ({
      "Order number": r.order_ref,
      "Tracking number": r.tracking_number,
      Carrier: r.carrier || "Royal Mail",
      "Ship date": (r.shipped_at ?? "").slice(0, 10),
    })),
  );
}

export function markTrackingSent(accountId: number) {
  db().prepare(`UPDATE orders SET tracking_sent = 1 WHERE account_id = ? AND status = 'shipped' AND tracking_number IS NOT NULL`).run(accountId);
}
