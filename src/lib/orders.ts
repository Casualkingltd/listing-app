import { idFromOrderNo } from "@/lib/orderNo";
import { parse } from "csv-parse/sync";
import { db } from "./db";
import { goodsNeededAgain, goodsNotNeeded, unlistedNotNeeded } from "./purchasing";
import { afterStockMove } from "./stockControl";
import { dateAfterCut, NO_CUT, type Cut } from "./cutoff";

// ---------- CSV reading with flexible column names ----------

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

const COLUMNS: Record<string, string[]> = {
  order_ref: ["ordernumber", "orderid", "orderreference", "channelreference", "salesrecordnumber", "orderno", "amazonorderid", "customerreference", "yourreference", "senderreference", "shipmentreference", "consignmentreference", "reference", "orderref", "ref"],
  order_date: ["orderdate", "purchasedate", "saledate", "paidondate", "createdon", "date", "ordercreated"],
  buyer_name: ["recipientname", "shiptoname", "postagename", "recipient", "fullname", "buyername", "customername", "name"],
  address1: ["addressline1", "shipaddress1", "postaddress1", "shiptoaddress1", "address1", "deliveryaddressline1", "street"],
  address2: ["addressline2", "shipaddress2", "postaddress2", "shiptoaddress2", "address2", "deliveryaddressline2"],
  address3: ["addressline3", "shipaddress3", "postaddress3", "address3", "deliveryaddressline3"],
  city: ["town", "city", "shipcity", "posttown", "postcity", "shiptocity", "towncity"],
  county: ["county", "shipstate", "postcounty", "shiptocounty", "state", "region"],
  postcode: ["postcode", "shippostalcode", "postpostcode", "postalcode", "shiptopostcode", "zip", "zipcode"],
  country: ["countrycode", "country", "shipcountry", "postcountry", "shiptocountry"],
  phone: ["phone", "phonenumber", "buyerphonenumber", "shipphonenumber", "telephone", "recipientphone"],
  email: ["email", "emailaddress", "buyeremail", "recipientemail"],
  shipping_service: ["shippingservice", "deliveryservice", "postageservice", "shipservicelevel", "service", "servicecode"],
  sku: ["sku", "customlabel", "productsku", "sellersku", "itemsku", "skucode"],
  item_ref: ["itemnumber", "itemid", "listingid", "asin", "productid"],
  image: ["imageurl", "image", "itemimage", "productimage", "photo", "pictureurl"],
  title: ["itemtitle", "productname", "itemname", "title", "description", "product"],
  qty: ["quantity", "quantitypurchased", "qty", "itemquantity"],
  price: ["itemprice", "unitprice", "soldfor", "price", "itemtotal"],
  total: ["ordertotal", "totalprice", "total", "grandtotal"],
  tracking: ["trackingnumber", "tracking", "trackingno", "trackingcode", "trackingid", "trackingreference", "parcelnumber", "parcelcode", "consignmentnumber", "barcode"],
  carrier: ["carrier", "carriername", "shippingcarrier", "courier", "postagecarrier"],
};

export function readCsv(text: string): Record<string, string>[] {
  return parse(text.replace(/^﻿/, ""), {
    columns: true,
    skip_empty_lines: true,
    relax_column_count: true,
    relax_quotes: true,
    trim: true,
    delimiter: text.split("\n")[0].includes("\t") ? "\t" : ",",
  }) as Record<string, string>[];
}

/** Maps our field names to the file's column headers. */
// Address columns often carry a prefix such as "Post To", "Ship To", "Delivery" or "Recipient".
const PREFIXES = ["postto", "shipto", "ship", "delivery", "deliveryaddress", "recipient", "shipping", "buyer"];
const ADDRESS_FIELDS = new Set(["buyer_name", "address1", "address2", "address3", "city", "county", "postcode", "country", "phone"]);

export function mapColumns(headers: string[]) {
  const byNorm = new Map(headers.map((h) => [norm(h), h]));
  const out: Record<string, string | undefined> = {};
  for (const [field, names] of Object.entries(COLUMNS)) {
    out[field] = names.map((n) => byNorm.get(n)).find(Boolean);
    if (!out[field] && ADDRESS_FIELDS.has(field)) {
      out[field] = names.flatMap((n) => PREFIXES.map((p) => byNorm.get(p + n))).find(Boolean);
    }
  }
  return out;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** Accepts 2026-11-29, 29/11/2026 10:00, 29-Nov-26, ISO times. Falls back to now. */
export function parseDate(s?: string): string {
  const now = new Date().toISOString().slice(0, 19).replace("T", " ");
  if (!s) return now;
  const t = s.trim();
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/);
  if (m) return `${m[1]}-${m[2]}-${m[3]} ${m[4] ?? "00"}:${m[5] ?? "00"}:00`;
  m = t.match(/^(\d{1,2})[/.](\d{1,2})[/.](\d{2,4})(?:\s+(\d{1,2}):(\d{2}))?/);
  if (m) {
    const y = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${y}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")} ${(m[4] ?? "00").padStart(2, "0")}:${m[5] ?? "00"}:00`;
  }
  m = t.match(/^(\d{1,2})[- ]([A-Za-z]{3})[a-z]*[- ](\d{2,4})/);
  if (m) {
    const mo = MONTHS.indexOf(m[2].toLowerCase()) + 1;
    const y = m[3].length === 2 ? `20${m[3]}` : m[3];
    if (mo > 0) return `${y}-${String(mo).padStart(2, "0")}-${m[1].padStart(2, "0")} 00:00:00`;
  }
  const d = new Date(t);
  return isNaN(d.getTime()) ? now : d.toISOString().slice(0, 19).replace("T", " ");
}

const money = (s?: string) => {
  if (!s) return null;
  const n = Number(s.replace(/[^0-9.\-]/g, ""));
  return Number.isFinite(n) ? n : null;
};

// ---------- Stock ----------

export function moveStock(productId: number, change: number, reason: string, ref?: string | null, userId?: number | null) {
  const d = db();
  d.prepare(`UPDATE products SET stock_qty = stock_qty + ?, updated_at = datetime('now') WHERE id = ?`).run(change, productId);
  d.prepare(`INSERT INTO stock_moves (product_id, change, reason, ref, user_id) VALUES (?, ?, ?, ?, ?)`).run(productId, change, reason, ref ?? null, userId ?? null);
  afterStockMove(productId, change, reason);
}

// ---------- Orders ----------

export type ImportResult = { added: number; skipped: number; items: number; unknownSkus: string[]; missing: string[]; ids: number[]; later: number };

export function importOrders(text: string, accountId: number | null, userId?: number, cut: Cut = NO_CUT): ImportResult {
  const rows = readCsv(text);
  const result: ImportResult = { added: 0, skipped: 0, items: 0, unknownSkus: [], missing: [], ids: [], later: 0 };
  if (!rows.length) return result;
  const col = mapColumns(Object.keys(rows[0]));
  for (const f of ["order_ref", "qty"]) if (!col[f]) result.missing.push(f === "order_ref" ? "order number" : "quantity");
  if (!col.sku && !col.title) result.missing.push("SKU");
  if (result.missing.length) return result;

  const get = (r: Record<string, string>, f: string) => (col[f] ? (r[col[f]!] ?? "").trim() : "");
  const groups = new Map<string, Record<string, string>[]>();
  for (const r of rows) {
    const ref = get(r, "order_ref");
    if (!ref) continue;
    if (!groups.has(ref)) groups.set(ref, []);
    groups.get(ref)!.push(r);
  }

  const d = db();
  const findOrder = d.prepare(`SELECT id FROM orders WHERE order_ref = ? AND account_id IS ?`);
  const insOrder = d.prepare(
    `INSERT INTO orders (account_id, order_ref, order_date, buyer_name, address1, address2, address3, city, county, postcode, country, phone, email, shipping_service, total)
     VALUES (?, ?, ?, enc(?), enc(?), enc(?), enc(?), enc(?), enc(?), enc(?), ?, enc(?), enc(?), ?, ?)`,
  );
  const insItem = d.prepare(`INSERT INTO order_items (order_id, product_id, sku, title, qty, price, item_ref, image_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  const findProduct = d.prepare(`SELECT id FROM products WHERE sku = ? COLLATE NOCASE`);
  const unknown = new Set<string>();

  d.transaction(() => {
    for (const [ref, lines] of groups) {
      if (findOrder.get(ref, accountId)) {
        result.skipped++;
        continue; // already imported, so stock is not reduced twice
      }
      // Address details usually sit on the first line that has them
      const head = lines.find((l) => get(l, "postcode") || get(l, "address1")) ?? lines[0];
      const items = lines.filter((l) => get(l, "sku") || get(l, "title"));
      if (!items.length) continue;
      const rawDate = get(head, "order_date");
      if (dateAfterCut(rawDate, parseDate(rawDate), cut)) {
        result.later++;
        continue;
      }
      const o = insOrder.run(
        accountId, ref, parseDate(rawDate), get(head, "buyer_name") || null,
        get(head, "address1") || null, get(head, "address2") || null, get(head, "address3") || null,
        get(head, "city") || null, get(head, "county") || null, get(head, "postcode") || null,
        get(head, "country") || "GB", get(head, "phone") || null, get(head, "email") || null,
        get(head, "shipping_service") || null, money(get(head, "total")),
      );
      const orderId = Number(o.lastInsertRowid);
      result.added++;
      result.ids.push(orderId);
      for (const l of items) {
        const sku = get(l, "sku");
        const qty = Math.max(1, parseInt(get(l, "qty") || "1", 10) || 1);
        const p = sku ? (findProduct.get(sku) as { id: number } | undefined) : undefined;
        const img = get(l, "image");
        insItem.run(orderId, p?.id ?? null, sku || null, get(l, "title") || null, qty, money(get(l, "price")), get(l, "item_ref") || null, /^https?:\/\//.test(img) ? img : null);
        result.items++;
        if (p) moveStock(p.id, -qty, "sale", ref, userId);
        else unknown.add(sku || get(l, "title"));
      }
    }
  })();
  result.unknownSkus = [...unknown];
  return result;
}

/** When a SKU is added later, link earlier unmatched order lines and take them off stock. */
export function linkUnmatchedItems(productId: number, sku: string) {
  const d = db();
  const rows = d
    .prepare(
      `SELECT oi.id, oi.qty, o.order_ref FROM order_items oi JOIN orders o ON o.id = oi.order_id
       WHERE oi.product_id IS NULL AND oi.sku = ? COLLATE NOCASE AND ${OFF_STOCK}`,
    )
    .all(sku) as { id: number; qty: number; order_ref: string }[];
  // Already on a purchase order as an item not in Products: that line is now this product's, and what came in on it is stock.
  const lines = d.prepare(`SELECT DISTINCT l.id, l.received_qty, po.po_number FROM po_lines l JOIN purchase_orders po ON po.id = l.po_id WHERE l.product_id IS NULL AND l.id IN (SELECT po_line_id FROM order_items WHERE product_id IS NULL AND sku = ? COLLATE NOCASE)`).all(sku) as { id: number; received_qty: number; po_number: string }[];
  for (const l of lines) {
    d.prepare(`UPDATE po_lines SET product_id = ? WHERE id = ?`).run(productId, l.id);
    if (l.received_qty) moveStock(productId, l.received_qty, "goods in", l.po_number);
  }
  for (const r of rows) {
    d.prepare(`UPDATE order_items SET product_id = ? WHERE id = ?`).run(productId, r.id);
    moveStock(productId, -r.qty, "sale", r.order_ref);
  }
  const key = sku.trim().toLowerCase();
  d.prepare(`UPDATE OR IGNORE item_suppliers SET item = ? WHERE item = ?`).run(`p:${productId}`, `u:${key}`); // other suppliers' prices stay known
  return rows.length;
}

export function cancelOrder(orderId: number, userId?: number) {
  const d = db();
  const o = d.prepare(`SELECT status, order_ref FROM orders WHERE id = ?`).get(orderId) as { status: string; order_ref: string } | undefined;
  if (!o || o.status === "cancelled") return;
  d.transaction(() => {
    const items = d.prepare(`SELECT product_id, qty FROM order_items WHERE order_id = ? AND product_id IS NOT NULL`).all(orderId) as { product_id: number; qty: number }[];
    for (const i of items) moveStock(i.product_id, i.qty, "cancelled order", o.order_ref, userId);
    d.prepare(`UPDATE orders SET status = 'cancelled' WHERE id = ?`).run(orderId);
    unlistedNotNeeded(orderId); // no stock to give back for these
  })();
}

/** SQL: the units of this order (o) are off stock. Cancelling gives them back; deleting does not.
 *  Orders deleted before deleted_from was kept had given theirs back, unless already dispatched. */
export const OFF_STOCK = `(o.status NOT IN ('cancelled','deleted') OR (o.status = 'deleted' AND COALESCE(o.deleted_from != 'cancelled', o.shipped_at IS NOT NULL)))`;

/** SQL: this order (o) still needs its goods, so it is bought for. Click & Drop marks an order as dispatched when its label
 *  is printed, often before the goods are here, so those count for a week more unless they are marked as packed,
 *  or as dispatched by hand (goods_in is then set). */
export const TO_BUY_FOR = `(o.status IN ('new','labelling') OR (o.status = 'shipped' AND o.clickdrop_id IS NOT NULL AND o.packed_at IS NULL AND o.channel_shipped_at IS NULL AND o.goods_in IS NULL AND datetime(o.shipped_at) >= datetime('now', '-7 days')))`;

/** Removes an order from every list, in ListFlow only: stock stays as it is, so nothing goes to the shops.
 *  Goods are no longer bought for it. The order is kept hidden (status 'deleted') so a marketplace sync does not bring it back, and it can be restored. */
export function deleteOrder(orderId: number) {
  db().prepare(`UPDATE orders SET deleted_from = status, status = 'deleted', shipping_batch_id = NULL WHERE id = ? AND status != 'deleted'`).run(orderId);
  goodsNotNeeded([orderId]);
}

/** Brings a deleted order back as it was. Without a label, one that was in a shipping file waits for postage again.
 *  An order whose stock was given back when it was deleted comes back as cancelled; Reset status takes it off stock again. */
export function restoreOrder(orderId: number): boolean {
  const ok = db()
    .prepare(
      `UPDATE orders SET status = CASE
           WHEN deleted_from = 'labelling' AND label_file IS NULL AND clickdrop_id IS NULL THEN 'new'
           WHEN deleted_from IS NOT NULL THEN deleted_from
           WHEN shipped_at IS NOT NULL THEN 'shipped' ELSE 'cancelled' END, deleted_from = NULL
       WHERE id = ? AND status = 'deleted'`,
    )
    .run(orderId).changes > 0;
  if (ok) goodsNeededAgain(orderId);
  return ok;
}

// ---------- Tracking ----------

export type TrackingResult = { updated: number; notFound: string[]; missing: string[] };

/** Orders waiting to ship with their "units x SKU" reference, for matching courier tracking files. */
function openUnits() {
  const d = db();
  const orders = d.prepare(`SELECT id, order_ref, dec(postcode) AS postcode FROM orders WHERE status IN ('new','labelling')`).all() as { id: number; order_ref: string; postcode: string | null }[];
  const items = d.prepare(`SELECT order_id, qty, sku FROM order_items WHERE order_id IN (SELECT id FROM orders WHERE status IN ('new','labelling')) ORDER BY id`).all() as { order_id: number; qty: number; sku: string | null }[];
  return orders.map((o) => ({
    id: o.id,
    order_ref: o.order_ref,
    postcode: (o.postcode ?? "").replace(/\s/g, "").toUpperCase(),
    units: items.filter((i) => i.order_id === o.id).map((i) => `${i.qty}x${i.sku ?? "?"}`).join(",").replace(/\s/g, "").toLowerCase(),
  }));
}

/** A number already copied in from the marketplace is not sent back to it. With fileId, only orders in that orders file (src/lib/orderFiles.ts) are changed. */
export function importTracking(text: string, fileId?: number): TrackingResult {
  const rows = readCsv(text);
  const res: TrackingResult = { updated: 0, notFound: [], missing: [] };
  if (!rows.length) return res;
  const col = mapColumns(Object.keys(rows[0]));
  if (!col.order_ref) res.missing.push("order number / reference");
  if (!col.tracking) res.missing.push("tracking number");
  if (res.missing.length) return res;
  const d = db();
  const inFile = fileId == null ? null : new Set((d.prepare(`SELECT order_id FROM order_file_items WHERE file_id = ?`).all(fileId) as { order_id: number }[]).map((r) => r.order_id));
  const same = `(channel_shipped_at IS NOT NULL AND status = 'shipped' AND REPLACE(tracking_number, ' ', '') = REPLACE(?, ' ', ''))`;
  const upd = d.prepare(
    `UPDATE orders SET tracking_number = ?, carrier = COALESCE(?, carrier, 'Royal Mail'), status = 'shipped',
     shipped_at = COALESCE(shipped_at, datetime('now')),
     tracking_sent = CASE WHEN ${same} THEN tracking_sent ELSE 0 END, channel_shipped_at = CASE WHEN ${same} THEN channel_shipped_at END
     WHERE order_ref = ? AND status NOT IN ('cancelled','deleted')${fileId == null ? "" : ` AND id IN (SELECT order_id FROM order_file_items WHERE file_id = ${Number(fileId)})`}`,
  );
  const open = d.prepare(`SELECT id FROM orders WHERE status IN ('new','labelling')`).all() as { id: number }[];
  d.transaction(() => {
    for (const r of rows) {
      const ref = (r[col.order_ref!] ?? "").trim();
      const tn = (r[col.tracking!] ?? "").trim();
      if (!ref || !tn) continue;
      const carrier = col.carrier ? (r[col.carrier] ?? "").trim() || null : null;
      let n = upd.run(tn, carrier, tn, tn, ref).changes;
      // Reference 1 on labels is the ListFlow order number (LF00065).
      if (!n) {
        const lf = idFromOrderNo(ref);
        const o = lf ? (d.prepare(`SELECT order_ref FROM orders WHERE id = ?`).get(lf) as { order_ref: string } | undefined) : undefined;
        if (o) n = upd.run(tn, carrier, tn, tn, o.order_ref).changes;
      }
      // Labels now carry "units x SKU" (e.g. 1xCK16-BLK-XL) as the reference: match an order
      // waiting to ship with exactly those items (and the same postcode when the file has one).
      if (!n) {
        const pc = col.postcode ? (r[col.postcode] ?? "").replace(/\s/g, "").toUpperCase() : "";
        const hits = openUnits().filter((o) => (!inFile || inFile.has(o.id)) && o.units === ref.replace(/\s/g, "").toLowerCase() && (!pc || o.postcode === pc));
        if (hits.length === 1) n = upd.run(tn, carrier, tn, tn, hits[0].order_ref).changes;
      }
      if (n) res.updated += n;
      else res.notFound.push(ref);
    }
    const sent = d.prepare(`SELECT 1 FROM orders WHERE id = ? AND status = 'shipped'`);
    goodsNotNeeded(open.filter((o) => sent.get(o.id)).map((o) => o.id));
  })();
  return res;
}

// ---------- Orders from connected accounts ----------

export type NormalOrder = {
  order_ref: string;
  order_date: string; // any format parseDate understands, or ISO
  buyer_name?: string | null;
  address1?: string | null;
  address2?: string | null;
  address3?: string | null;
  city?: string | null;
  county?: string | null;
  postcode?: string | null;
  country?: string | null;
  phone?: string | null;
  email?: string | null;
  shipping_service?: string | null;
  total?: number | null;
  /** When the shop says it must go out by. */
  ship_by?: string | null;
  items: { sku?: string | null; title?: string | null; qty: number; price?: number | null; external_line_id?: string | null; item_ref?: string | null; image_url?: string | null }[];
};

/**
 * Adds an order pulled from a marketplace. Skips it if the same order number
 * is already in for this marketplace (from any account of the same channel, or
 * from a file with no account), so an order is only ever in once and stock is
 * never reduced twice. When it is already in from another account, `dupOf`
 * names that account: the two are signed in to the same store.
 */
export function insertOrder(o: NormalOrder, accountId: number | null): { added: boolean; unknown: string[]; dupOf?: number } {
  const d = db();
  const exists = d
    .prepare(
      `SELECT o.id, o.account_id FROM orders o LEFT JOIN accounts a ON a.id = o.account_id
       WHERE o.order_ref = ? AND (o.account_id IS ? OR o.account_id IS NULL OR ? IS NULL OR a.channel = (SELECT channel FROM accounts WHERE id = ?))
       ORDER BY (o.account_id IS ?) DESC LIMIT 1`,
    )
    .get(o.order_ref, accountId, accountId, accountId, accountId) as { id: number; account_id: number | null } | undefined;
  // The shop's dispatch-by time: also for orders already in, and when the shop changes it.
  const due = o.ship_by ? new Date(o.ship_by) : null;
  const shipBy = due && !isNaN(due.getTime()) ? due.toISOString() : null;
  if (exists && shipBy) d.prepare(`UPDATE orders SET ship_by = ? WHERE id = ? AND ship_by IS NOT ?`).run(shipBy, exists.id, shipBy);
  if (exists) return { added: false, unknown: [], dupOf: exists.account_id != null && exists.account_id !== accountId ? exists.account_id : undefined };
  if (!o.items.length) return { added: false, unknown: [] };
  const unknown: string[] = [];
  d.transaction(() => {
    const r = d
      .prepare(
        `INSERT INTO orders (account_id, order_ref, order_date, buyer_name, address1, address2, address3, city, county, postcode, country, phone, email, shipping_service, total, ship_by)
         VALUES (?, ?, ?, enc(?), enc(?), enc(?), enc(?), enc(?), enc(?), enc(?), ?, enc(?), enc(?), ?, ?, ?)`,
      )
      .run(
        accountId, o.order_ref, parseDate(o.order_date), o.buyer_name ?? null, o.address1 ?? null, o.address2 ?? null, o.address3 ?? null,
        o.city ?? null, o.county ?? null, o.postcode ?? null, o.country || "GB", o.phone ?? null, o.email ?? null, o.shipping_service ?? null, o.total ?? null, shipBy,
      );
    const orderId = Number(r.lastInsertRowid);
    const findProduct = d.prepare(`SELECT id FROM products WHERE sku = ? COLLATE NOCASE`);
    // SKU prefixes used on this account (its setting, and any a listing was published with): an order for A2-SW-Hoodie matches SW-Hoodie.
    const prefixes = accountId == null ? [] : skuPrefixes(accountId);
    const match = (sku: string) => {
      const hit = findProduct.get(sku) as { id: number } | undefined;
      if (hit) return hit;
      for (const pre of prefixes) if (sku.toUpperCase().startsWith(pre.toUpperCase())) {
        const h = findProduct.get(sku.slice(pre.length)) as { id: number } | undefined;
        if (h) return h;
      }
      return undefined;
    };
    for (const it of o.items) {
      const p = it.sku ? match(it.sku) : undefined;
      d.prepare(`INSERT INTO order_items (order_id, product_id, sku, title, qty, price, external_line_id, item_ref, image_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        orderId, p?.id ?? null, it.sku ?? null, it.title ?? null, it.qty, it.price ?? null, it.external_line_id ?? null, it.item_ref ?? null, it.image_url ?? null,
      );
      if (p) moveStock(p.id, -it.qty, "sale", o.order_ref);
      else unknown.push(it.sku || it.title || "?");
    }
  })();
  return { added: true, unknown };
}

function skuPrefixes(accountId: number): string[] {
  const d = db();
  const own = (d.prepare(`SELECT defaults FROM accounts WHERE id = ?`).get(accountId) as { defaults: string | null } | undefined)?.defaults;
  const cur = own ? (JSON.parse(own) as { sku_prefix?: string }).sku_prefix?.trim() : "";
  const used = (d.prepare(`SELECT DISTINCT sku_prefix FROM listing_targets WHERE account_id = ? AND sku_prefix IS NOT NULL AND sku_prefix != ''`).all(accountId) as { sku_prefix: string }[]).map((r) => r.sku_prefix);
  return [...new Set([cur, ...used].filter(Boolean) as string[])];
}

/**
 * Clears up orders that came in twice for the same marketplace order (two
 * accounts signed in to the same store). Keeps one copy: the one that already
 * has a label, tracking or is dispatched, otherwise the first one in. The other
 * copy is deleted the normal way (stock goes back, it is hidden, its LF number
 * is never reused). If more than one copy already has a label or tracking, the
 * group is left alone for a person to sort out. Returns how many were removed.
 */
export function removeDuplicateOrders(): { removed: string[]; leftAlone: string[] } {
  const d = db();
  const rows = d
    .prepare(
      `SELECT o.id, o.order_ref, a.channel, o.status, o.tags,
              (o.status IN ('shipped','labelling') OR o.label_file IS NOT NULL OR o.clickdrop_id IS NOT NULL OR o.tracking_number IS NOT NULL
               OR o.label_printed_at IS NOT NULL OR o.note_printed_at IS NOT NULL OR o.shipping_batch_id IS NOT NULL) AS worked
       FROM orders o JOIN accounts a ON a.id = o.account_id
       WHERE o.status NOT IN ('deleted','cancelled') AND o.clone_of IS NULL
         AND EXISTS (SELECT 1 FROM orders o2 JOIN accounts a2 ON a2.id = o2.account_id
                     WHERE o2.order_ref = o.order_ref AND a2.channel = a.channel AND o2.id != o.id
                       AND o2.status NOT IN ('deleted','cancelled') AND o2.clone_of IS NULL)
       ORDER BY o.id`,
    )
    .all() as { id: number; order_ref: string; channel: string; status: string; tags: string | null; worked: number }[];
  const groups = new Map<string, typeof rows>();
  for (const r of rows) {
    const k = `${r.channel}|${r.order_ref}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(r);
  }
  const removed: string[] = [];
  const leftAlone: string[] = [];
  for (const [, g] of groups) {
    const worked = g.filter((r) => r.worked);
    if (worked.length > 1) {
      leftAlone.push(g[0].order_ref);
      continue;
    }
    const keep = worked[0] ?? g[0];
    d.transaction(() => {
      for (const r of g) {
        if (r.id === keep.id) continue;
        if (r.tags && !keep.tags) d.prepare(`UPDATE orders SET tags = ? WHERE id = ? AND tags IS NULL`).run(r.tags, keep.id);
        cancelOrder(r.id); // the same sale was taken off stock twice
        deleteOrder(r.id);
        removed.push(r.order_ref);
      }
    })();
  }
  return { removed, leftAlone };
}
