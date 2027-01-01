import type { OrderView, Sign } from "@/app/orders/OrdersTable";
import { getAccountSettings } from "./accountSettings";
import { canSeeBuyers, hideBuyer } from "./buyerData";
import { marketplaceLabel, shapeOf } from "./channels";
import { listCouriers } from "./couriers";
import { db, type User } from "./db";
import { groupKeys, orderGroups } from "./orderGroups";
import { filesOf, fullyDownloaded, type InFile } from "./orderFiles";
import { idFromOrderNo, orderNo } from "./orderNo";
import { listAccounts } from "./products";
import { getSettings } from "./settings";
import { itemsFor, listOrders, type OrderRow } from "./shipping";
import { listShippingAccounts } from "./shippingAccounts";
import { inHand } from "./stockControl";
import { dispatchDeadline, inStatus, isArchived, ORDER_STATUSES, orderTime as parseDate, readStatus, STORED } from "./orderStatus";

// The orders shown for a set of filters. The Orders page, its printed list and its CSV file all use this,
// so what is printed or downloaded is always what the page shows.

const shortDate = (s: string) => new Date(s.replace(" ", "T") + (s.includes("Z") ? "" : "Z")).toLocaleString("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** The status icons on an order row, in a fixed order so they line up between rows. */
function signsFor(
  o: OrderRow,
  its: { qty: number }[],
  x: { files: InFile[]; full: boolean; late: boolean; service: boolean; unmatched: boolean },
): Sign[] {
  const out: Sign[] = [];
  const open = o.status === "new" || o.status === "labelling";
  // Found already dispatched on its marketplace (pullDispatched), not dispatched from here.
  const elsewhere = o.status === "shipped" && o.channel_shipped_at ? marketplaceLabel(o.account_channel ?? "") : "";
  // The order's stage comes first, on every order: needs postage, label created or dispatched.
  if (o.status === "new" && !o.label_file && !o.clickdrop_id) out.push({ key: "needs", label: "Needs postage: no label yet", tone: "warn" });
  if (x.late) out.push({ key: "late", label: "Late: past its dispatch-by date", tone: "bad" });
  if (o.status === "new" && !x.service) out.push({ key: "service", label: "No shipping service chosen yet", tone: "warn" });
  if (o.label_error && o.status === "new") out.push({ key: "label_error", label: `Label failed: ${o.label_error}`, tone: "bad" });
  if (o.label_file || o.clickdrop_id || o.status === "labelling")
    out.push({ key: "label", label: o.label_file || o.clickdrop_id ? `Label created${o.carrier ? ` (${o.carrier})` : ""}` : `In shipping file batch ${o.shipping_batch_id ?? ""}: courier file on the Despatch page`, tone: "ok" });
  if (o.label_printed_at) out.push({ key: "printed", label: `Label printed ${shortDate(o.label_printed_at)}`, tone: "ok" });
  if (o.note_printed_at) out.push({ key: "note", label: `Despatch note printed ${shortDate(o.note_printed_at)}`, tone: "info" });
  const got = x.files.find((f) => f.kind === "export");
  if (got) out.push({ key: "csv", label: `${x.full ? "Already downloaded" : "Partly downloaded: some items are not in any file yet. Last"} in orders file ${got.id}, ${shortDate(got.created_at)}`, tone: x.full ? "ok" : "warn" });
  const came = x.files.find((f) => f.kind === "import");
  if (came) out.push({ key: "csv_in", label: `Imported from a CSV file, ${shortDate(came.created_at)}${came.name ? `: ${came.name}` : ""}`, tone: "info" });
  if (o.tracking_error) out.push({ key: "tracking", label: `Tracking not sent to the marketplace: ${o.tracking_error}`, tone: "bad" });
  else if (o.tracking_number && elsewhere) out.push({ key: "tracking", label: `Tracking ${o.tracking_number}. Not sent from ListFlow, because this order was already dispatched on ${elsewhere}`, tone: "ok" });
  else if (o.tracking_number && o.status === "shipped" && o.tracking_sent) out.push({ key: "tracking", label: `Tracking ${o.tracking_number} sent to the marketplace`, tone: "ok" });
  else if (o.tracking_number) out.push({ key: "tracking", label: `Tracking ${o.tracking_number} added${o.status === "shipped" ? ", sending to the marketplace" : ""}`, tone: "info" });
  if (o.status === "shipped") out.push({ key: "shipped", label: `Dispatched${elsewhere ? ` on ${elsewhere} itself` : ""}${o.shipped_at ? ` ${shortDate(o.shipped_at)}` : ""}`, tone: "ok" });
  const qty = its.reduce((t, i) => t + i.qty, 0);
  if (qty > 1) out.push({ key: "multi", label: `${qty} items in this order`, tone: "info" });
  if (x.unmatched) out.push({ key: "sku", label: "A SKU is not in your Products, so stock did not change", tone: "warn" });
  if (open && (!o.address1 || !o.postcode)) out.push({ key: "address", label: "Address incomplete: check it before posting", tone: "bad" });
  const cc = countryCode(o.country);
  if (cc !== "GB" && !/^(uk|northern ireland)$/i.test((o.country || "").trim())) out.push({ key: "intl", label: `International: ${o.country}. Customs details needed`, tone: "info" });
  if (o.clone_of) out.push({ key: "clone", label: `Copy of order ${orderNo(o.clone_of)} (resend or replacement)`, tone: "info" });
  if (o.status === "cancelled") out.push({ key: "cancelled", label: "Cancelled: items went back into stock", tone: "bad" });
  return out;
}

const STATUS_LABEL: Record<string, string> = { new: "Needs postage", labelling: "Labels created", shipped: "Dispatched", cancelled: "Cancelled", deleted: "Deleted" };

const TZ = "Europe/London";
const dayKey = (d: Date) => d.toLocaleDateString("en-GB", { timeZone: TZ });
function dayLabel(d: Date) {
  const now = new Date();
  if (dayKey(d) === dayKey(now)) return "Today";
  if (dayKey(d) === dayKey(new Date(now.getTime() - 864e5))) return "Yesterday";
  return d.toLocaleDateString("en-GB", { timeZone: TZ, day: "numeric", month: "short", year: d.getFullYear() === now.getFullYear() ? undefined : "numeric" });
}
const time = (d: Date) => d.toLocaleTimeString("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
function packageFormat(g: number) {
  if (g <= 100) return "Letter";
  if (g <= 750) return "Large letter";
  if (g <= 2000) return "Small parcel";
  if (g <= 20000) return "Medium parcel";
  return "Large parcel";
}
function enhancements(service: string) {
  const out: string[] = [];
  if (/signed/i.test(service)) out.push("Signed for");
  if (/special delivery/i.test(service)) out.push("Special Delivery");
  if (/tracked/i.test(service)) out.push("Tracked");
  return out.join(", ");
}
const regionNames = new Intl.DisplayNames(["en-GB"], { type: "region" });
function countryName(c: string | null) {
  if (!c) return "United Kingdom";
  if (/^[A-Za-z]{2}$/.test(c)) {
    try {
      return regionNames.of(c.toUpperCase() === "UK" ? "GB" : c.toUpperCase()) ?? c;
    } catch {}
  }
  return c;
}
function countryCode(c: string | null) {
  if (!c) return "GB";
  if (/^[A-Za-z]{2}$/.test(c)) return c.toUpperCase();
  if (/united kingdom|great britain|england|scotland|wales/i.test(c)) return "GB";
  return "";
}

/** Shipping services to choose from, grouped by courier (each courier's page), favourites first. */
export function serviceChoices() {
  const couriers = listCouriers(true);
  const shipAccts = listShippingAccounts();
  const acctOrder = new Map(shipAccts.map((a, i) => [a.id, i]));
  return couriers
    .map((c) => {
      const sa = shipAccts.find((a) => a.id === c.shipping_account_id);
      return { id: c.id, name: c.name, code: c.service_code ?? null, fav: !!c.favourite, group: sa ? sa.name : "Other services", ord: sa ? acctOrder.get(sa.id)! : 999 };
    })
    .sort((a, b) => a.ord - b.ord || Number(b.fav) - Number(a.fav) || a.name.localeCompare(b.name))
    .map(({ ord: _o, ...s }) => s);
}

type CountRow = { id: number; status: string; order_date: string; ship_by: string | null; account_id: number | null; shipping_service: string | null; archived_at: string | null };
export type OrderFilters = { status?: string; period?: string; by?: string; q?: string; sort?: string; group?: string; csv?: string; file?: string };

/** Every order that matches, in the chosen order. With ids: just those orders, whatever the filters say. */
export function findOrders(user: User, f: OrderFilters, ids?: number[]) {
  const only = ids ? new Set(ids) : null;
  const sp: OrderFilters = only ? { status: "all", period: "all", sort: f.sort } : f;
  const status = readStatus(sp.status);
  const period = sp.period ?? "90";
  const by = sp.by ?? "any";
  const sort = sp.sort ?? "paid_desc";
  const accounts = listAccounts();
  const handling = new Map(accounts.map((a) => [a.id, Number(getAccountSettings(a.id).handling_days || 1)]));
  const deadline = (o: { order_date: string; ship_by?: string | null; account_id: number | null }) => dispatchDeadline(o, (o.account_id && handling.get(o.account_id)) || 1).getTime();
  const now = Date.now();
  const since = period === "all" ? -Infinity : now - Number(period) * 864e5;
  let allOrders = listOrders({ status: only ? undefined : STORED[status], limit: 20000 });
  allOrders = allOrders.filter((o) => (only ? only.has(o.id) : inStatus(status, { ...o, deadline: deadline(o) }, now)));
  if (!canSeeBuyers(user)) allOrders.forEach(hideBuyer);
  if (period !== "all") allOrders = allOrders.filter((o) => parseDate(o.order_date).getTime() >= since);
  // Orders CSV files: not downloaded yet, already downloaded, came in from a file, or the orders of one file.
  const files = filesOf(allOrders.map((o) => o.id));
  const inKind = (id: number, kind: string) => !!files.get(id)?.some((x) => x.kind === kind);
  const full = fullyDownloaded(allOrders.map((o) => o.id));
  const csv = sp.csv && ["no", "yes", "imported"].includes(sp.csv) ? sp.csv : "";
  const file = Number(sp.file) || null;
  if (csv) allOrders = allOrders.filter((o) => (csv === "imported" ? inKind(o.id, "import") : full.has(o.id) === (csv === "yes")));
  if (file) allOrders = allOrders.filter((o) => files.get(o.id)?.some((x) => x.id === file));
  const keys = groupKeys(allOrders.map((o) => o.id));
  const groups = orderGroups();
  const groupLabel = new Map(groups.map((g) => [g.key, g.label]));
  const current = sp.group ? groups.find((g) => g.key === sp.group) : undefined;
  const orders = current ? allOrders.filter((o) => keys.get(o.id) === current.key) : allOrders;
  const items = itemsFor(orders.map((o) => o.id));
  const shipAccts = listShippingAccounts();
  const courierName = new Map(listCouriers(false).map((c) => [c.id, c.name]));
  // Carrier (courier account) and service code of every service, hidden ones too.
  const svcInfo = new Map(listCouriers(false).map((c) => [c.id, { carrier: shipAccts.find((a) => a.id === c.shipping_account_id)?.name ?? "", code: c.service_code ?? "" }]));
  const defW = Number(getSettings().default_weight_g) || 100;
  // First photo of each product (or its parent, for variations).
  const pids = [...new Set(items.map((i) => i.product_id).filter((x): x is number => !!x))];
  const photo = new Map<number, string>();
  const info = new Map<number, { stock: number; options: Record<string, string>; parent: number; row: string; supplier: string }>();
  if (pids.length) {
    const rows = db()
      .prepare(`SELECT p.id, p.images, p.stock_qty, p.keep_qty, p.supplier_oos, p.manual_qty, p.variant, p.parent_id, pp.images AS parent_images, COALESCE(p.stock_location, pp.stock_location) AS row, (SELECT name FROM suppliers WHERE id = COALESCE(p.supplier_id, pp.supplier_id)) AS supplier FROM products p LEFT JOIN products pp ON pp.id = p.parent_id WHERE p.id IN (${pids.map(() => "?").join(",")})`)
      .all(...pids) as { id: number; images: string | null; parent_images: string | null; stock_qty: number; keep_qty: number | null; supplier_oos: number; manual_qty: number | null; variant: string | null; parent_id: number | null; row: string | null; supplier: string | null }[];
    for (const r of rows) {
      let options: Record<string, string> = {};
      try {
        const v = r.variant ? JSON.parse(r.variant) : null;
        if (v && typeof v === "object") options = (v.options ?? v) as Record<string, string>;
      } catch {}
      info.set(r.id, { stock: inHand(r), options: Object.fromEntries(Object.entries(options).filter(([, x]) => typeof x === "string")), parent: r.parent_id ?? r.id, row: r.row ?? "", supplier: r.supplier ?? "" });
      const first = (JSON.parse(r.images || "[]") as string[])[0] ?? (JSON.parse(r.parent_images || "[]") as string[])[0];
      if (first) photo.set(r.id, `/files/${encodeURIComponent(first)}`);
    }
  }
  // Lines whose SKU is not linked to a product: find the product by SKU ignoring case, spaces and
  // dashes, or by the SKU ending with one of yours (an account prefix in front), for the photo and stock.
  const norm = (x: string) => x.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const loose = new Map<string, { id: number; image: string | null; stock: number; options: Record<string, string>; parent: number; row: string; supplier: string }>();
  if (items.some((i) => !i.product_id && i.sku)) {
    const all = db()
      .prepare(`SELECT p.id, p.sku, p.images, p.stock_qty, p.keep_qty, p.supplier_oos, p.manual_qty, p.variant, p.parent_id, pp.images AS parent_images, COALESCE(p.stock_location, pp.stock_location) AS row, (SELECT name FROM suppliers WHERE id = COALESCE(p.supplier_id, pp.supplier_id)) AS supplier FROM products p LEFT JOIN products pp ON pp.id = p.parent_id`)
      .all() as { id: number; sku: string; images: string | null; parent_images: string | null; stock_qty: number; keep_qty: number | null; supplier_oos: number; manual_qty: number | null; variant: string | null; parent_id: number | null; row: string | null; supplier: string | null }[];
    const byNorm = new Map(all.filter((p) => p.sku).map((p) => [norm(p.sku), p]));
    for (const i of items) {
      if (i.product_id || !i.sku || loose.has(i.sku)) continue;
      const n = norm(i.sku);
      const p = byNorm.get(n) ?? all.find((x) => x.sku && norm(x.sku).length >= 6 && n.endsWith(norm(x.sku)));
      if (!p) continue;
      const first = (JSON.parse(p.images || "[]") as string[])[0] ?? (JSON.parse(p.parent_images || "[]") as string[])[0];
      let options: Record<string, string> = {};
      try { options = p.variant ? JSON.parse(p.variant) : {}; } catch {}
      loose.set(i.sku, { id: p.id, image: first ? `/files/${encodeURIComponent(first)}` : null, stock: inHand(p), options, parent: p.parent_id ?? p.id, row: p.row ?? "", supplier: p.supplier ?? "" });
    }
  }
  const byOrder = new Map<number, typeof items>();
  for (const i of items) {
    if (!byOrder.has(i.order_id)) byOrder.set(i.order_id, []);
    byOrder.get(i.order_id)!.push(i);
  }
  // Marketplace item number of each product on each account.
  const listingIds = new Map<string, string>();
  for (const r of db().prepare(`SELECT product_id, account_id, external_id FROM listing_targets WHERE external_id IS NOT NULL`).all() as { product_id: number; account_id: number; external_id: string }[])
    listingIds.set(`${r.product_id}:${r.account_id}`, r.external_id);
  const view: OrderView[] = orders.map((o) => {
    const its = byOrder.get(o.id) ?? [];
    const d = parseDate(o.order_date);
    const due = deadline(o);
    const late = (o.status === "new" || o.status === "labelling") && due < now;
    const weight = its.reduce((t, i) => t + (i.weight_g ?? defW) * i.qty, 0);
    const service = (o.courier_id && courierName.get(o.courier_id)) || "";
    const ch = o.account_channel ?? "";
    const shape = ch ? shapeOf(ch) : "";
    return {
      id: o.id,
      no: orderNo(o.id),
      ref: o.order_ref,
      trading: o.account_name ?? (o.channel_label || "Imported"),
      channel: ch ? marketplaceLabel(ch) : o.channel_label || "Other",
      channelKey: ["ebay", "amazon", "etsy", "tiktok", "temu", "onbuy"].includes(ch) ? ch : shape || "other",
      country: countryCode(o.country),
      value: o.total ?? (its.length ? its.reduce((t, i) => t + (i.price ?? 0) * i.qty, 0) : null),
      tags: (o.tags || "").split(",").map((t) => t.trim()).filter(Boolean),
      dateIso: d.toISOString(),
      dateText: time(d),
      dateDay: dayLabel(d),
      despatched: o.shipped_at ? `${dayLabel(parseDate(o.shipped_at))} ${time(parseDate(o.shipped_at))}` : null,
      batch: o.shipping_batch_id,
      customer: o.buyer_name ?? "",
      email: o.email ?? "",
      postcode: o.postcode ?? "",
      countryName: countryName(o.country),
      items: its.map((i) => {
        const lz = !i.product_id && i.sku ? loose.get(i.sku) : undefined;
        const inf = i.product_id ? info.get(i.product_id) : lz;
        const pid = i.product_id ?? lz?.id ?? null;
        return {
          itemId: i.id, qty: i.qty, title: i.product_title || i.title || "", sku: i.sku ?? "",
          // Your product's photo first, else the marketplace's photo of the listing.
          image: (i.product_id ? photo.get(i.product_id) : lz?.image) || i.image_url || null,
          productId: pid,
          options: inf?.options ?? {}, stock: inf ? inf.stock : null, price: i.price, row: inf?.row ?? "", supplier: inf?.supplier ?? "",
          listingId: (inf && o.account_id ? listingIds.get(`${inf.parent}:${o.account_id}`) ?? listingIds.get(`${pid}:${o.account_id}`) : null) ?? i.item_ref ?? null,
        };
      }),
      subtotal: its.length && its.some((i) => i.price != null) ? its.reduce((t, i) => t + (i.price ?? 0) * i.qty, 0) : null,
      postage: (() => {
        const sub = its.reduce((t, i) => t + (i.price ?? 0) * i.qty, 0);
        return o.total != null && its.some((i) => i.price != null) ? Math.max(0, Math.round((o.total - sub) * 100) / 100) : null;
      })(),
      dispatchBy: isNaN(due) ? "" : new Date(due).toLocaleDateString("en-GB", { timeZone: TZ, day: "numeric", month: "short" }),
      dispatchDue: due,
      dispatchLate: late,
      archived: isArchived(o),
      dateFull: d.toLocaleDateString("en-GB", { timeZone: TZ, day: "numeric", month: "short" }),
      packageFormat: packageFormat(weight),
      weightG: Math.round(weight),
      courierId: o.courier_id,
      carrierName: (o.courier_id && svcInfo.get(o.courier_id)?.carrier) || "",
      serviceCode: (o.courier_id && svcInfo.get(o.courier_id)?.code) || "",
      service: service || o.carrier || "",
      storeService: o.shipping_service ?? "",
      tracking: o.tracking_number ?? "",
      carrier: o.carrier ?? "",
      trackingError: o.tracking_error ?? null,
      enhancements: enhancements(service || o.shipping_service || ""),
      status: o.status,
      statusLabel: STATUS_LABEL[o.status] ?? o.status,
      canEdit: o.status === "new" || o.status === "labelling",
      group: groupLabel.get(keys.get(o.id) ?? "misc") ?? "Miscellaneous orders",
      groupManual: !!o.group_key,
      hasLabel: !!(o.label_file || o.clickdrop_id),
      csvFiles: (files.get(o.id) ?? []).map((x) => ({ id: x.id, kind: x.kind, text: x.kind === "export" ? `${full.has(o.id) ? "Downloaded" : "Partly downloaded"} ${shortDate(x.created_at)}, orders file ${x.id}` : `Imported ${shortDate(x.created_at)}${x.name ? ` from ${x.name}` : ""}` })),
      signs: signsFor(o, its, {
        files: files.get(o.id) ?? [], full: full.has(o.id),
        late,
        service: !!(o.courier_id || o.carrier),
        unmatched: its.some((i) => !i.product_id && !(i.sku && loose.get(i.sku))),
      }),
    };
  });
  // Search by the chosen field, then sort.
  const want = (sp.q ?? "").trim().toLowerCase();
  const hit = (o: OrderView) => {
    if (!want) return true;
    const has = (v: string | null | undefined) => (v ?? "").toLowerCase().includes(want);
    const fields: Record<string, () => boolean> = {
      ref: () => has(o.ref) || has(o.no) || idFromOrderNo(want) === o.id,
      buyer: () => has(o.customer) || has(o.email),
      sku: () => o.items.some((i) => has(i.sku)),
      title: () => o.items.some((i) => has(i.title)),
      item: () => o.items.some((i) => has(i.listingId)),
      postcode: () => has(o.postcode.replace(/\s/g, "")) || has(o.postcode),
      tracking: () => has(o.tracking),
    };
    return by in fields ? fields[by]() : Object.values(fields).some((f) => f());
  };
  const sorters: Record<string, (a: OrderView, b: OrderView) => number> = {
    paid_desc: (a, b) => b.dateIso.localeCompare(a.dateIso),
    paid_asc: (a, b) => a.dateIso.localeCompare(b.dateIso),
    dispatch_asc: (a, b) => (a.dispatchDue ?? 0) - (b.dispatchDue ?? 0),
    total_desc: (a, b) => (b.value ?? 0) - (a.value ?? 0),
    total_asc: (a, b) => (a.value ?? 0) - (b.value ?? 0),
    buyer_asc: (a, b) => a.customer.localeCompare(b.customer),
  };
  const found = view.filter(hit).sort(sorters[sort] ?? sorters.paid_desc);
  /** How many orders each Status choice has, for the same period and order group as the list. */
  const counts = () => {
    let rows = (db().prepare(`SELECT id, status, order_date, ship_by, account_id, shipping_service, archived_at FROM orders`).all() as CountRow[]).filter((o) => parseDate(o.order_date).getTime() >= since);
    if (current) {
      const k = groupKeys(rows.map((o) => o.id));
      rows = rows.filter((o) => k.get(o.id) === current.key);
    }
    const facts = rows.map((o) => ({ ...o, deadline: deadline(o) }));
    return Object.fromEntries(ORDER_STATUSES.map(([k]) => [k, facts.filter((o) => inStatus(k, o, now)).length])) as Record<string, number>;
  };
  return { status, period, by, sort, csv, file, want, groups, current, counts, orders: found, raw: new Map(allOrders.map((o) => [o.id, o])) };
}
