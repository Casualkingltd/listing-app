import { db, type Supplier } from "./db";
import { sendEmail } from "./email";
import { getSettings, ukNow } from "./settings";
import { moveStock, OFF_STOCK } from "./orders";
import { afterCutSql, cutArgs, cutText, NO_CUT, type Cut } from "./cutoff";
import { toCsv } from "./csv";
import sharp from "sharp";
import fs from "node:fs";
import { imagePath } from "./images";

export type ShortfallLine = {
  product_id: number;
  sku: string;
  supplier_sku: string | null;
  title: string | null;
  stock_location: string | null;
  stock_qty: number;
  on_order: number;
  /** stock level (0 = order only what was sold beyond stock) */
  level: number;
  need: number;
  cost_price: number | null;
};

/**
 * What to order from a supplier: for each of its SKUs, enough to bring stock back up to its
 * stock level (or to zero when it has none: units sold beyond stock in hand),
 * minus anything already on an open PO. Stock above the level absorbs sales, so nothing is
 * ordered until it drops below it. SKUs whose supplier is out of stock are left off.
 */
/** What to order from a supplier. With a cut-off, only customer orders up to it count:
 *  units sold after it are added back to stock first. */
export function shortfall(supplierId: number, cut: Cut = NO_CUT): ShortfallLine[] {
  const later = cut.mode !== "none"
    ? `COALESCE((SELECT SUM(i.qty) FROM order_items i JOIN orders o ON o.id = i.order_id
                 WHERE i.product_id = p.id AND ${OFF_STOCK} AND ${afterCutSql(cut)}), 0)`
    : "0";
  const rows = db()
    .prepare(
      `SELECT * FROM (SELECT p.id AS product_id, p.sku, p.supplier_sku, p.title, p.stock_location, p.stock_qty + ${later} AS stock_qty, p.cost_price,
         MAX(COALESCE(p.keep_qty, 0), 0) AS level,
         COALESCE((SELECT SUM(l.qty - l.received_qty) FROM po_lines l JOIN purchase_orders po ON po.id = l.po_id
                   WHERE l.product_id = p.id AND po.status = 'open'), 0) AS on_order
       FROM products p WHERE p.supplier_id = @sid AND p.supplier_oos = 0 AND p.stock_qty < MAX(COALESCE(p.keep_qty, 0), 0)
         AND NOT EXISTS (SELECT 1 FROM products c WHERE c.parent_id = p.id)) WHERE stock_qty < level`,
    )
    .all({ sid: supplierId, ...cutArgs(cut) }) as (Omit<ShortfallLine, "need"> & { level: number })[];
  return rows
    .map(({ level, ...r }) => ({ ...r, level, need: level - r.stock_qty - r.on_order }))
    .filter((r) => r.need > 0)
    .sort((a, b) => a.sku.localeCompare(b.sku));
}

export function allShortfalls(cut: Cut = NO_CUT) {
  const suppliers = db().prepare(`SELECT * FROM suppliers ORDER BY name`).all() as Supplier[];
  return suppliers.map((s) => ({ supplier: s, lines: shortfall(s.id, cut) }));
}

/** Creates a PO for the current shortfall. Returns the PO id, or null if nothing is needed.
 *  With done (product id -> units shown on the screen), the PO is saved as already ordered: nothing is sent,
 *  and units sold since the page was opened are left for the next order. */
export function createPurchaseOrder(supplierId: number, cut: Cut = NO_CUT, done?: Map<number, number>): number | null {
  let lines = shortfall(supplierId, cut);
  if (done) lines = lines.map((l) => ({ ...l, need: Math.min(l.need, done.get(l.product_id) ?? 0) })).filter((l) => l.need > 0);
  if (!lines.length) return null;
  const d = db();
  const { date } = ukNow();
  const base = `PO-${date.replace(/-/g, "")}-${supplierId}`;
  const n = (d.prepare(`SELECT COUNT(*) n FROM purchase_orders WHERE po_number LIKE ?`).get(`${base}%`) as { n: number }).n;
  const poNumber = n ? `${base}-${n + 1}` : base;
  let id = 0;
  d.transaction(() => {
    const sup = d.prepare(`SELECT fulfilment FROM suppliers WHERE id = ?`).get(supplierId) as { fulfilment: string | null } | undefined;
    const ful = sup?.fulfilment === "delivery" ? "delivery" : "collection";
    id = Number(d.prepare(`INSERT INTO purchase_orders (supplier_id, po_number, fulfilment, cut) VALUES (?, ?, ?, ?)`).run(supplierId, poNumber, ful, cutText(cut)).lastInsertRowid);
    if (done) markPO(id, "done");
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
  message: string | null;
  supplier_id: number;
  supplier_name: string;
  supplier_email: string | null;
  supplier_whatsapp: string | null;
  supplier_phone: string | null;
  send_via: string;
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
      `SELECT po.*, s.name AS supplier_name, s.email AS supplier_email, s.whatsapp AS supplier_whatsapp, s.phone AS supplier_phone, s.send_via, s.webstore_url, s.basket_mode, s.basket_url FROM purchase_orders po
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

/**
 * Emails a PO. The message is, in order of preference: the text given here,
 * the message saved on the PO, or the supplier's default template.
 */
export async function emailPurchaseOrder(id: number, opts: { subject?: string; message?: string } = {}) {
  const po = getPO(id);
  if (!po) throw new Error("Purchase order not found");
  if (!po.supplier_email) {
    db().prepare(`UPDATE purchase_orders SET email_status = 'failed', email_error = ? WHERE id = ?`).run("Supplier has no email address", id);
    throw new Error(`${po.supplier_name} has no email address`);
  }
  const s = getSettings();
  const contact = (db().prepare(`SELECT contact_name FROM suppliers WHERE id = ?`).get(po.supplier_id) as { contact_name: string | null }).contact_name;
  const tpl = supplierTemplate(po.supplier_id);
  const message = opts.message ?? po.message ?? renderTemplate(tpl?.body ?? "Please supply the items below.", po, contact);
  const subject = opts.subject || renderTemplate(tpl?.subject ?? "Purchase order {po_number} from {business_name}", po, contact);
  db().prepare(`UPDATE purchase_orders SET message = ? WHERE id = ?`).run(message, id);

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
  try {
    await sendEmail({
      to: po.supplier_email,
      subject,
      html,
      text,
      replyTo: s.business_email || undefined,
      attachments: [
        { filename: `${po.po_number}.csv`, content: poCsv(po), contentType: "text/csv" },
        ...[...photos.values()].map((p) => ({ filename: `${p.cid.split("@")[0]}.jpg`, content: p.buf, contentType: "image/jpeg", cid: p.cid })),
      ],
    });
    db().prepare(`UPDATE purchase_orders SET email_status = 'sent', email_error = NULL, sent_at = datetime('now') WHERE id = ?`).run(id);
    doneOnceSent(id);
  } catch (e) {
    db().prepare(`UPDATE purchase_orders SET email_status = 'failed', email_error = ? WHERE id = ?`).run(e instanceof Error ? e.message : String(e), id);
    throw e;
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
    const id = createPurchaseOrder(s.id);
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

/** This supplier's items that are not on the PO yet. */
export function addableItems(po: PO & { lines: POLine[] }): { id: number; sku: string; title: string | null }[] {
  return db()
    .prepare(
      `SELECT p.id, p.sku, p.title FROM products p WHERE p.supplier_id = ? AND NOT EXISTS (SELECT 1 FROM products c WHERE c.parent_id = p.id)
         AND p.id NOT IN (SELECT product_id FROM po_lines WHERE po_id = ? AND product_id IS NOT NULL) ORDER BY p.sku`,
    )
    .all(po.supplier_id, po.id) as { id: number; sku: string; title: string | null }[];
}

/** Changes quantities on an open PO (0 takes the item off, never below what has arrived) and can add one item.
 *  Returns what is wrong, or null when saved. */
export function editPO(id: number, qty: Record<number, number>, add?: { sku: string; qty: number } | null): string | null {
  const po = getPO(id);
  if (!po || po.status !== "open") return "Only an open purchase order can be edited.";
  const d = db();
  const item = add ? addableItems(po).find((x) => x.sku.toLowerCase() === add.sku.toLowerCase()) : undefined;
  if (add && po.lines.some((l) => l.sku.toLowerCase() === add.sku.toLowerCase())) return `${add.sku} is already on this order. Change its quantity instead.`;
  if (add && !item) return `${add.sku} is not one of ${po.supplier_name}'s items.`;
  const wanted = po.lines.map((l) => ({ l, q: Math.max(l.received_qty, qty[l.id] ?? l.qty) }));
  if (!item && wanted.every((w) => w.q === 0)) return "That would leave the order empty. Use Delete instead.";
  if (!item && wanted.every((w) => w.q === w.l.qty)) return null;
  // A saved message that is just a filled-in template can hold the old total, so it is written again when next sent.
  const contact = (d.prepare(`SELECT contact_name FROM suppliers WHERE id = ?`).get(po.supplier_id) as { contact_name: string | null }).contact_name;
  const plain = !!po.message && listTemplates().some((t) => renderTemplate(t.body, po, contact).trim() === po.message!.replace(/\r\n/g, "\n").trim());
  d.transaction(() => {
    for (const { l, q } of wanted) {
      if (q === 0) d.prepare(`DELETE FROM po_lines WHERE id = ?`).run(l.id);
      else if (q !== l.qty) d.prepare(`UPDATE po_lines SET qty = ? WHERE id = ?`).run(q, l.id);
    }
    if (item)
      d.prepare(
        `INSERT INTO po_lines (po_id, product_id, sku, supplier_sku, title, stock_location, qty, unit_cost)
         SELECT ?, id, sku, supplier_sku, title, stock_location, ?, cost_price FROM products WHERE id = ?`,
      ).run(id, Math.max(1, add!.qty), item.id);
    d.prepare(`UPDATE purchase_orders SET edited_at = datetime('now')${plain ? ", message = NULL" : ""} WHERE id = ?`).run(id);
    const left = (d.prepare(`SELECT COALESCE(SUM(qty - received_qty), 0) n FROM po_lines WHERE po_id = ?`).get(id) as { n: number }).n;
    if (left <= 0) d.prepare(`UPDATE purchase_orders SET status = 'received', received_at = datetime('now') WHERE id = ?`).run(id);
  })();
  return null;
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

/** WhatsApp message text for a PO: the message, then the item list. */
export function whatsappText(po: PO & { lines: POLine[] }, message: string, note?: string) {
  const s = getSettings();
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
  const missing = lines.filter((l) => !l.supplier_sku?.trim()).map((l) => l.sku);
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
