import { db } from "./db";
import { getSettings } from "./settings";
import { toCsv } from "./csv";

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
};

export type ItemRow = {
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
};

const ORDER_SELECT = `SELECT o.*, a.name AS account_name, a.channel AS account_channel FROM orders o LEFT JOIN accounts a ON a.id = o.account_id`;

export function listOrders(filter: { status?: string; batch?: number; q?: string } = {}): OrderRow[] {
  const where: string[] = [];
  const args: unknown[] = [];
  if (filter.status) {
    where.push(`o.status = ?`);
    args.push(filter.status);
  }
  if (filter.batch) {
    where.push(`o.shipping_batch_id = ?`);
    args.push(filter.batch);
  }
  if (filter.q) {
    where.push(`(o.order_ref LIKE ? OR o.buyer_name LIKE ? OR o.postcode LIKE ? OR o.tracking_number LIKE ?)`);
    const l = `%${filter.q}%`;
    args.push(l, l, l, l);
  }
  return db()
    .prepare(`${ORDER_SELECT} ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY o.order_date DESC, o.id DESC LIMIT 500`)
    .all(...args) as OrderRow[];
}

export function itemsFor(orderIds: number[]): ItemRow[] {
  if (!orderIds.length) return [];
  return db()
    .prepare(
      `SELECT oi.order_id, o.order_ref, oi.product_id, oi.sku, oi.title, oi.qty, oi.price,
         p.stock_location, p.weight_g, p.title AS product_title, s.name AS supplier_name
       FROM order_items oi JOIN orders o ON o.id = oi.order_id
       LEFT JOIN products p ON p.id = oi.product_id LEFT JOIN suppliers s ON s.id = p.supplier_id
       WHERE oi.order_id IN (${orderIds.map(() => "?").join(",")})`,
    )
    .all(...orderIds) as ItemRow[];
}

/** Puts every new order into a shipping batch (the labels for today's dispatch). */
export function createShippingBatch(auto = false): number | null {
  const d = db();
  const ids = (d.prepare(`SELECT id FROM orders WHERE status = 'new'`).all() as { id: number }[]).map((r) => r.id);
  if (!ids.length) return null;
  let batch = 0;
  d.transaction(() => {
    batch = Number(d.prepare(`INSERT INTO shipping_batches (order_count, auto) VALUES (?, ?)`).run(ids.length, auto ? 1 : 0).lastInsertRowid);
    d.prepare(`UPDATE orders SET status = 'labelling', shipping_batch_id = ? WHERE status = 'new'`).run(batch);
  })();
  return batch;
}

export function listBatches() {
  return db().prepare(`SELECT * FROM shipping_batches ORDER BY id DESC LIMIT 60`).all() as { id: number; created_at: string; order_count: number; auto: number }[];
}

/**
 * CSV for Royal Mail Click & Drop's order import (or any courier's bulk upload).
 * Click & Drop lets you match these column names once and saves the mapping.
 */
export function clickAndDropCsv(batchId: number) {
  const s = getSettings();
  const orders = listOrders({ batch: batchId }).filter((o) => o.status !== "cancelled");
  const items = itemsFor(orders.map((o) => o.id));
  const rows = orders.map((o) => {
    const its = items.filter((i) => i.order_id === o.id);
    const weight = its.reduce((a, i) => a + (i.weight_g ?? (Number(s.default_weight_g) || 0)) * i.qty, 0);
    return {
      "Order reference": o.order_ref,
      "Full name": o.buyer_name ?? "",
      "Address line 1": o.address1 ?? "",
      "Address line 2": o.address2 ?? "",
      "Address line 3": o.address3 ?? "",
      Town: o.city ?? "",
      County: o.county ?? "",
      Postcode: o.postcode ?? "",
      "Country code": o.country ?? "GB",
      Email: o.email ?? "",
      Phone: o.phone ?? "",
      "Order date": o.order_date.slice(0, 10),
      "Order value": o.total ?? its.reduce((a, i) => a + (i.price ?? 0) * i.qty, 0),
      "Weight (g)": weight || "",
      "Package size": s.default_package || "",
      "Shipping service": o.shipping_service || s.default_service || "",
      Channel: o.account_name ?? "",
      SKUs: its.map((i) => `${i.sku ?? "?"} x${i.qty}`).join("; "),
      "Item description": its.map((i) => i.product_title || i.title || i.sku).join("; "),
      "Stock rows": [...new Set(its.map((i) => i.stock_location).filter(Boolean))].join(", "),
    };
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
