import type { User } from "./db";
import { db } from "./db";
import { toCsv } from "./csv";
import { orderNo } from "./orderNo";
import { marketplaceLabel } from "./channels";
import { afterCutSql, cutArgs, cutText, NO_CUT, type Cut } from "./cutoff";

// Every orders CSV that was downloaded or imported is kept as a numbered file with the orders that were in it. So an order
// shows whether it was downloaded before, the same file can be downloaded again, and tracking can be handled for just its orders.

export type OrderFile = { id: number; kind: "export" | "import"; name: string | null; cut: string; created_at: string; username: string | null; orders: number; tracked: number; shipped: number; open: number };

export type LineRef = { order_id: number; item_id: number };

export function recordFile(kind: "export" | "import", lines: LineRef[], opts: { cut?: Cut; name?: string | null; userId?: number } = {}): number | null {
  if (!lines.length) return null;
  const d = db();
  return d.transaction(() => {
    const id = Number(d.prepare(`INSERT INTO order_files (kind, name, cut, user_id) VALUES (?, ?, ?, ?)`).run(kind, opts.name?.slice(0, 200) || null, cutText(opts.cut ?? NO_CUT), opts.userId ?? null).lastInsertRowid);
    const ins = d.prepare(`INSERT OR IGNORE INTO order_file_items (file_id, order_id, item_id) VALUES (?, ?, ?)`);
    for (const l of lines) ins.run(id, l.order_id, l.item_id);
    return id;
  })();
}

/** Every line of these orders. */
export const linesOf = (orderIds: number[]) =>
  db()
    .prepare(`SELECT o.id AS order_id, COALESCE(i.id, 0) AS item_id FROM orders o LEFT JOIN order_items i ON i.order_id = o.id WHERE o.id IN (SELECT value FROM json_each(?))`)
    .all(JSON.stringify(orderIds)) as LineRef[];

/** Which lines to take: one supplier ("none": no supplier), one shop ("none": no shop) and SKUs that contain a text. */
export type LineFilter = { sup?: string; acc?: string; sku?: string };
export type WaitingLine = LineRef & { sku: string | null; title: string | null; qty: number; supplier_id: number | null; supplier: string | null; downloaded: number };
export type Waiting = { id: number; order_ref: string; order_date: string; account_id: number | null; account: string | null; lines: WaitingLine[]; downloaded: "yes" | "part" | "no" };

/** Orders not dispatched yet, up to the cut-off, with only the lines that match. newOnly leaves out lines already downloaded. */
export function waitingOrders(cut: Cut, f: LineFilter = {}, newOnly = false): Waiting[] {
  const rows = db()
    .prepare(
      `SELECT o.id AS order_id, o.order_ref, o.order_date, o.account_id, COALESCE(a.name, o.channel_label) AS account,
         COALESCE(i.id, 0) AS item_id, COALESCE(p.sku, i.sku) AS sku, i.sku AS sold_sku, COALESCE(p.title, i.title) AS title, COALESCE(i.qty, 0) AS qty, s.id AS supplier_id, s.name AS supplier,
         EXISTS (SELECT 1 FROM order_file_items fi JOIN order_files x ON x.id = fi.file_id WHERE fi.order_id = o.id AND fi.item_id = COALESCE(i.id, 0) AND x.kind = 'export') AS downloaded
       FROM orders o LEFT JOIN accounts a ON a.id = o.account_id LEFT JOIN order_items i ON i.order_id = o.id
       LEFT JOIN products p ON p.id = i.product_id LEFT JOIN products pp ON pp.id = p.parent_id LEFT JOIN suppliers s ON s.id = COALESCE(i.buy_from, p.supplier_id, pp.supplier_id)
       WHERE o.status IN ('new','labelling') AND NOT (${afterCutSql(cut)}) ORDER BY replace(o.order_date, 'T', ' ') DESC, o.id DESC, i.id`,
    )
    .all(cutArgs(cut)) as (WaitingLine & { order_ref: string; order_date: string; account_id: number | null; account: string | null; sold_sku: string | null })[];
  const sku = f.sku?.trim().toLowerCase();
  const out = new Map<number, Waiting>();
  for (const r of rows) {
    if (newOnly && r.downloaded) continue;
    if (f.sup && String(r.supplier_id ?? "none") !== f.sup) continue;
    if (f.acc && String(r.account_id ?? "none") !== f.acc) continue;
    if (sku && !`${r.sku ?? ""}\n${r.sold_sku ?? ""}`.toLowerCase().includes(sku)) continue;
    const o = out.get(r.order_id) ?? { id: r.order_id, order_ref: r.order_ref, order_date: r.order_date, account_id: r.account_id, account: r.account, lines: [], downloaded: "no" as const };
    o.lines.push(r);
    out.set(r.order_id, o);
  }
  for (const o of out.values()) {
    const n = o.lines.filter((l) => l.downloaded).length;
    o.downloaded = n === 0 ? "no" : n === o.lines.length ? "yes" : "part";
  }
  return [...out.values()];
}

/** "Kapton Workwear, SKU JP10": what a file was made for. */
export function filterName(f: LineFilter) {
  const name = (table: string, id: string) => (db().prepare(`SELECT name FROM ${table} WHERE id = ?`).get(Number(id)) as { name: string } | undefined)?.name ?? "";
  return [f.sup && (f.sup === "none" ? "No supplier" : name("suppliers", f.sup)), f.acc && (f.acc === "none" ? "No shop" : name("accounts", f.acc)), f.sku?.trim() && `SKU ${f.sku.trim()}`].filter(Boolean).join(", ");
}

/** Makes a file of the ticked orders, with only their lines that match. Without again, lines already in a file are left out,
 *  also when somebody else downloaded them a moment ago. */
export function createOrderFile(cut: Cut, f: LineFilter, again: boolean, orderIds: number[], name: string, user: User): { id: number | null; count: number } {
  const ticked = new Set(orderIds);
  const orders = waitingOrders(cut, f, !again).filter((o) => ticked.has(o.id));
  return { id: recordFile("export", orders.flatMap((o) => o.lines), { cut, name, userId: user.id }), count: orders.length };
}

const FILE_SELECT = `SELECT f.id, f.kind, f.name, f.cut, f.created_at, u.username, COUNT(o.id) AS orders,
    COALESCE(SUM(o.tracking_number IS NOT NULL AND o.tracking_number != ''), 0) AS tracked, COALESCE(SUM(o.status = 'shipped'), 0) AS shipped,
    COALESCE(SUM(o.status IN ('new','labelling')), 0) AS open
  FROM order_files f LEFT JOIN users u ON u.id = f.user_id LEFT JOIN (SELECT DISTINCT file_id, order_id FROM order_file_items) fi ON fi.file_id = f.id
  LEFT JOIN orders o ON o.id = fi.order_id AND o.status != 'deleted'`;

export const listOrderFiles = (limit = 100) => db().prepare(`${FILE_SELECT} GROUP BY f.id ORDER BY f.id DESC LIMIT ?`).all(limit) as OrderFile[];
export const getOrderFile = (id: number) => db().prepare(`${FILE_SELECT} WHERE f.id = ? GROUP BY f.id`).get(id) as OrderFile | undefined;
export const fileLines = (id: number) => db().prepare(`SELECT order_id, item_id FROM order_file_items WHERE file_id = ?`).all(id) as LineRef[];

/** Forgets a download, so its orders count as not downloaded again. The orders themselves are not touched. */
export const removeOrderFile = (id: number) => db().prepare(`DELETE FROM order_files WHERE id = ? AND kind = 'export'`).run(id).changes > 0;

export type InFile = { order_id: number; id: number; kind: "export" | "import"; name: string | null; created_at: string };
/** The files each of these orders is in, newest first. */
export function filesOf(orderIds: number[]): Map<number, InFile[]> {
  const out = new Map<number, InFile[]>();
  const rows = db()
    .prepare(
      `SELECT DISTINCT fi.order_id, f.id, f.kind, f.name, f.created_at FROM order_file_items fi JOIN order_files f ON f.id = fi.file_id
       WHERE fi.order_id IN (SELECT value FROM json_each(?)) ORDER BY f.id DESC`,
    )
    .all(JSON.stringify(orderIds)) as InFile[];
  for (const r of rows) out.set(r.order_id, [...(out.get(r.order_id) ?? []), r]);
  return out;
}

/** Orders with every line in a downloaded file. (An order can be downloaded for one supplier and not yet for another.) */
export function fullyDownloaded(orderIds: number[]): Set<number> {
  const rows = db()
    .prepare(
      `SELECT o.id FROM orders o LEFT JOIN order_items i ON i.order_id = o.id WHERE o.id IN (SELECT value FROM json_each(?))
       GROUP BY o.id HAVING MIN(EXISTS (SELECT 1 FROM order_file_items fi JOIN order_files f ON f.id = fi.file_id
         WHERE fi.order_id = o.id AND fi.item_id = COALESCE(i.id, 0) AND f.kind = 'export')) = 1`,
    )
    .all(JSON.stringify(orderIds)) as { id: number }[];
  return new Set(rows.map((r) => r.id));
}

/** Tracking of the orders in one file. */
export function fileTrackingCsv(id: number) {
  const rows = db()
    .prepare(
      `SELECT o.id, o.order_ref, o.tracking_number, o.carrier, o.shipped_at, o.channel_label, a.name, a.channel FROM (SELECT DISTINCT file_id, order_id FROM order_file_items) fi
       JOIN orders o ON o.id = fi.order_id LEFT JOIN accounts a ON a.id = o.account_id
       WHERE fi.file_id = ? AND o.status NOT IN ('deleted','cancelled') AND o.tracking_number IS NOT NULL AND o.tracking_number != '' ORDER BY o.id`,
    )
    .all(id) as { id: number; order_ref: string; tracking_number: string; carrier: string | null; shipped_at: string | null; channel_label: string | null; name: string | null; channel: string | null }[];
  return toCsv(
    rows.map((r) => ({
      "Order number": r.order_ref,
      "ListFlow order no.": orderNo(r.id),
      Channel: r.channel ? marketplaceLabel(r.channel) : r.channel_label ?? "",
      Account: r.name ?? "",
      "Tracking number": r.tracking_number,
      Carrier: r.carrier || "Royal Mail",
      "Ship date": (r.shipped_at ?? "").slice(0, 10),
    })),
  );
}
