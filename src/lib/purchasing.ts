import { db, type Supplier } from "./db";
import { sendEmail } from "./email";
import { getSettings, ukNow } from "./settings";
import { moveStock } from "./orders";
import { toCsv } from "./csv";

export type ShortfallLine = {
  product_id: number;
  sku: string;
  supplier_sku: string | null;
  title: string | null;
  stock_location: string | null;
  stock_qty: number;
  on_order: number;
  need: number;
  cost_price: number | null;
};

/**
 * What to order from a supplier: for each of its SKUs, the units sold beyond
 * stock in hand (negative stock), minus anything already on an open PO.
 * Bulk stock on the shelf absorbs sales, so it is never re-ordered.
 */
export function shortfall(supplierId: number): ShortfallLine[] {
  const rows = db()
    .prepare(
      `SELECT p.id AS product_id, p.sku, p.supplier_sku, p.title, p.stock_location, p.stock_qty, p.cost_price,
         COALESCE((SELECT SUM(l.qty - l.received_qty) FROM po_lines l JOIN purchase_orders po ON po.id = l.po_id
                   WHERE l.product_id = p.id AND po.status = 'open'), 0) AS on_order
       FROM products p WHERE p.supplier_id = ? AND p.stock_qty < 0`,
    )
    .all(supplierId) as Omit<ShortfallLine, "need">[];
  return rows
    .map((r) => ({ ...r, need: -r.stock_qty - r.on_order }))
    .filter((r) => r.need > 0)
    .sort((a, b) => a.sku.localeCompare(b.sku));
}

export function allShortfalls() {
  const suppliers = db().prepare(`SELECT * FROM suppliers ORDER BY name`).all() as Supplier[];
  return suppliers.map((s) => ({ supplier: s, lines: shortfall(s.id) }));
}

/** Creates a PO for the current shortfall. Returns the PO id, or null if nothing is needed. */
export function createPurchaseOrder(supplierId: number): number | null {
  const lines = shortfall(supplierId);
  if (!lines.length) return null;
  const d = db();
  const { date } = ukNow();
  const base = `PO-${date.replace(/-/g, "")}-${supplierId}`;
  const n = (d.prepare(`SELECT COUNT(*) n FROM purchase_orders WHERE po_number LIKE ?`).get(`${base}%`) as { n: number }).n;
  const poNumber = n ? `${base}-${n + 1}` : base;
  let id = 0;
  d.transaction(() => {
    id = Number(d.prepare(`INSERT INTO purchase_orders (supplier_id, po_number) VALUES (?, ?)`).run(supplierId, poNumber).lastInsertRowid);
    const ins = d.prepare(
      `INSERT INTO po_lines (po_id, product_id, sku, supplier_sku, title, stock_location, qty, unit_cost) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const l of lines) ins.run(id, l.product_id, l.sku, l.supplier_sku, l.title, l.stock_location, l.need, l.cost_price);
  })();
  return id;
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
  supplier_id: number;
  supplier_name: string;
  supplier_email: string | null;
};
export type POLine = { id: number; product_id: number | null; sku: string; supplier_sku: string | null; title: string | null; stock_location: string | null; qty: number; unit_cost: number | null; received_qty: number };

export function getPO(id: number): (PO & { lines: POLine[] }) | null {
  const po = db()
    .prepare(
      `SELECT po.*, s.name AS supplier_name, s.email AS supplier_email FROM purchase_orders po
       JOIN suppliers s ON s.id = po.supplier_id WHERE po.id = ?`,
    )
    .get(id) as PO | undefined;
  if (!po) return null;
  const lines = db().prepare(`SELECT * FROM po_lines WHERE po_id = ? ORDER BY sku`).all(id) as POLine[];
  return { ...po, lines };
}

export function listPOs(limit = 100): (PO & { line_count: number; units: number })[] {
  return db()
    .prepare(
      `SELECT po.*, s.name AS supplier_name, s.email AS supplier_email,
         (SELECT COUNT(*) FROM po_lines WHERE po_id = po.id) AS line_count,
         (SELECT COALESCE(SUM(qty), 0) FROM po_lines WHERE po_id = po.id) AS units
       FROM purchase_orders po JOIN suppliers s ON s.id = po.supplier_id
       ORDER BY po.created_at DESC, po.id DESC LIMIT ?`,
    )
    .all(limit) as (PO & { line_count: number; units: number })[];
}

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function poCsv(po: PO & { lines: POLine[] }) {
  return toCsv(po.lines.map((l) => ({ "Your code": l.supplier_sku ?? "", "Our SKU": l.sku, Description: l.title ?? "", Quantity: l.qty })));
}

export async function emailPurchaseOrder(id: number) {
  const po = getPO(id);
  if (!po) throw new Error("Purchase order not found");
  if (!po.supplier_email) {
    db().prepare(`UPDATE purchase_orders SET email_status = 'failed', email_error = ? WHERE id = ?`).run("Supplier has no email address", id);
    throw new Error(`${po.supplier_name} has no email address`);
  }
  const s = getSettings();
  const biz = s.business_name || "Our business";
  const rows = po.lines
    .map((l) => `<tr><td>${esc(l.supplier_sku)}</td><td>${esc(l.sku)}</td><td>${esc(l.title)}</td><td style="text-align:right">${l.qty}</td></tr>`)
    .join("");
  const html = `<p>Hello ${esc(po.supplier_name)},</p>
<p>Please supply the following for purchase order <strong>${esc(po.po_number)}</strong>.</p>
<table border="1" cellpadding="6" cellspacing="0" style="border-collapse:collapse">
<tr><th>Your code</th><th>Our SKU</th><th>Description</th><th>Qty</th></tr>${rows}</table>
<p>Total units: ${po.lines.reduce((a, l) => a + l.qty, 0)}</p>
${s.business_address ? `<p>Deliver to:<br>${esc(s.business_address).replace(/\n/g, "<br>")}</p>` : ""}
<p>Thank you,<br>${esc(biz)}${s.business_phone ? `<br>${esc(s.business_phone)}` : ""}</p>`;
  const text = `Purchase order ${po.po_number}\n\n${po.lines.map((l) => `${l.supplier_sku ?? ""}\t${l.sku}\t${l.title ?? ""}\tx${l.qty}`).join("\n")}\n\n${biz}`;
  try {
    await sendEmail({
      to: po.supplier_email,
      subject: `Purchase order ${po.po_number} from ${biz}`,
      html,
      text,
      replyTo: s.business_email || undefined,
      attachments: [{ filename: `${po.po_number}.csv`, content: poCsv(po), contentType: "text/csv" }],
    });
    db().prepare(`UPDATE purchase_orders SET email_status = 'sent', email_error = NULL, sent_at = datetime('now') WHERE id = ?`).run(id);
  } catch (e) {
    db().prepare(`UPDATE purchase_orders SET email_status = 'failed', email_error = ? WHERE id = ?`).run(e instanceof Error ? e.message : String(e), id);
    throw e;
  }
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

export function cancelPO(id: number) {
  db().prepare(`UPDATE purchase_orders SET status = 'cancelled' WHERE id = ? AND status = 'open'`).run(id);
}
