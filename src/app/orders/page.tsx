import { inHand } from "@/lib/stockControl";
import { listShippingAccounts } from "@/lib/shippingAccounts";
import Link from "next/link";
import { RefreshButton } from "./RefreshButton";
import { UndoBar } from "./UndoBar";
import { undoState } from "@/lib/undo";
import { requireUser } from "@/lib/users";
import { itemsFor, listOrders, type OrderRow } from "@/lib/shipping";
import { listAccounts } from "@/lib/products";
import { marketplaceLabel, shapeOf } from "@/lib/channels";
import { auditOrdersList, shown } from "@/lib/audit";
import { canSeeBuyers, hideBuyer } from "@/lib/buyerData";
import { addOrderGroupAction, deleteOrderGroupAction, importOrdersAction } from "@/app/workflow-actions";
import { groupKeys, orderGroups } from "@/lib/orderGroups";
import { ConfirmButton } from "@/components/ConfirmButton";
import { listCouriers } from "@/lib/couriers";
import { SubmitButton } from "@/components/SubmitButton";
import { getSettings } from "@/lib/settings";
import { getAccountSettings } from "@/lib/accountSettings";
import { idFromOrderNo, orderNo } from "@/lib/orderNo";
import { db } from "@/lib/db";
import type { OrderView, Sign } from "./OrdersTable";
import { OrdersList } from "./OrdersList";

export const dynamic = "force-dynamic";

const TABS = [
  ["new", "To ship"],
  ["labelling", "In shipping file"],
  ["shipped", "Shipped"],
  ["cancelled", "Cancelled"],
  ["all", "All"],
] as const;

const shortDate = (s: string) => new Date(s.replace(" ", "T") + (s.includes("Z") ? "" : "Z")).toLocaleString("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** The status icons on an order row, in a fixed order so they line up between rows. */
function signsFor(
  o: OrderRow,
  its: { qty: number }[],
  x: { late: boolean; service: boolean; unmatched: boolean },
): Sign[] {
  const out: Sign[] = [];
  const open = o.status === "new" || o.status === "labelling";
  // The order's stage comes first, on every order: needs postage, label created or dispatched.
  if (o.status === "new" && !o.label_file && !o.clickdrop_id) out.push({ key: "needs", label: "Needs postage: no label yet", tone: "warn" });
  if (x.late) out.push({ key: "late", label: "Late: past its dispatch-by date", tone: "bad" });
  if (o.status === "new" && !x.service) out.push({ key: "service", label: "No shipping service chosen yet", tone: "warn" });
  if (o.label_error && o.status === "new") out.push({ key: "label_error", label: `Label failed: ${o.label_error}`, tone: "bad" });
  if (o.label_file || o.clickdrop_id || o.status === "labelling")
    out.push({ key: "label", label: o.label_file || o.clickdrop_id ? `Label created${o.carrier ? ` (${o.carrier})` : ""}` : `In shipping file batch ${o.shipping_batch_id ?? ""}: courier file on the Despatch page`, tone: "ok" });
  if (o.label_printed_at) out.push({ key: "printed", label: `Label printed ${shortDate(o.label_printed_at)}`, tone: "ok" });
  if (o.note_printed_at) out.push({ key: "note", label: `Despatch note printed ${shortDate(o.note_printed_at)}`, tone: "info" });
  if (o.tracking_error) out.push({ key: "tracking", label: `Tracking not sent to the marketplace: ${o.tracking_error}`, tone: "bad" });
  else if (o.tracking_number && o.status === "shipped" && o.tracking_sent) out.push({ key: "tracking", label: `Tracking ${o.tracking_number} sent to the marketplace`, tone: "ok" });
  else if (o.tracking_number) out.push({ key: "tracking", label: `Tracking ${o.tracking_number} added${o.status === "shipped" ? ", sending to the marketplace" : ""}`, tone: "info" });
  if (o.status === "shipped") out.push({ key: "shipped", label: `Dispatched${o.shipped_at ? ` ${shortDate(o.shipped_at)}` : ""}`, tone: "ok" });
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

const STATUS_LABEL: Record<string, string> = { new: "Needs postage", labelling: "Labels created", shipped: "Dispatched", cancelled: "Cancelled" };

const TZ = "Europe/London";
const dayKey = (d: Date) => d.toLocaleDateString("en-GB", { timeZone: TZ });
function parseDate(s: string) {
  const d = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(s) || !/\d\d:\d\d/.test(s) ? s : s.replace(" ", "T") + "Z");
  return isNaN(d.getTime()) ? new Date(s) : d;
}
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

export default async function OrdersPage({ searchParams }: { searchParams: Promise<{ status?: string; q?: string; msg?: string; group?: string; view?: string; period?: string; by?: string; sort?: string; page?: string }> }) {
  const sp = await searchParams;
  const user = await requireUser();
  // One set of filters for both layouts; the layout (list or table) is only how the rows look.
  const layout = sp.view === "table" ? "table" : "list";
  const status = sp.status ?? "new";
  const period = sp.period ?? "90";
  const by = sp.by ?? "any";
  const sort = sp.sort ?? "paid_desc";
  // The list view searches by the chosen field itself (below); the table view uses the plain search.
  let allOrders = listOrders({ status: status === "all" ? undefined : status, limit: 20000 });
  if (!canSeeBuyers(user)) allOrders.forEach(hideBuyer);
  if (period !== "all") {
    const since = Date.now() - Number(period) * 864e5;
    allOrders = allOrders.filter((o) => parseDate(o.order_date).getTime() >= since);
  }
  const keys = groupKeys(allOrders.map((o) => o.id));
  const groups = orderGroups();
  const groupLabel = new Map(groups.map((g) => [g.key, g.label]));
  const current = sp.group ? groups.find((g) => g.key === sp.group) : undefined;
  const orders = current ? allOrders.filter((o) => keys.get(o.id) === current.key) : allOrders;
  const qs = (extra: Record<string, string | undefined>) => {
    const u = new URLSearchParams();
    for (const [k, v] of Object.entries({ status, q: sp.q, group: current?.key, ...extra })) if (v) u.set(k, v);
    return `/orders?${u}`;
  };
  const items = itemsFor(orders.map((o) => o.id));
  const accounts = listAccounts();
  const couriers = listCouriers(true);
  // Shipping services grouped by courier (each courier's page), favourites first.
  const shipAccts = listShippingAccounts();
  const acctOrder = new Map(shipAccts.map((a, i) => [a.id, i]));
  const serviceOpts = couriers
    .map((c) => {
      const sa = shipAccts.find((a) => a.id === c.shipping_account_id);
      return { id: c.id, name: c.name, code: c.service_code ?? null, fav: !!c.favourite, group: sa ? sa.name : "Other services", ord: sa ? acctOrder.get(sa.id)! : 999 };
    })
    .sort((a, b) => a.ord - b.ord || Number(b.fav) - Number(a.fav) || a.name.localeCompare(b.name))
    .map(({ ord: _o, ...s }) => s);
  const courierName = new Map(listCouriers(false).map((c) => [c.id, c.name]));
  // Carrier (courier account) and service code of every service, hidden ones too.
  const svcInfo = new Map(listCouriers(false).map((c) => [c.id, { carrier: shipAccts.find((a) => a.id === c.shipping_account_id)?.name ?? "", code: c.service_code ?? "" }]));
  const defW = Number(getSettings().default_weight_g) || 100;
  // First photo of each product (or its parent, for variations).
  const pids = [...new Set(items.map((i) => i.product_id).filter((x): x is number => !!x))];
  const photo = new Map<number, string>();
  const info = new Map<number, { stock: number; options: Record<string, string>; parent: number }>();
  if (pids.length) {
    const rows = db()
      .prepare(`SELECT p.id, p.images, p.stock_qty, p.keep_qty, p.supplier_oos, p.manual_qty, p.variant, p.parent_id, pp.images AS parent_images FROM products p LEFT JOIN products pp ON pp.id = p.parent_id WHERE p.id IN (${pids.map(() => "?").join(",")})`)
      .all(...pids) as { id: number; images: string | null; parent_images: string | null; stock_qty: number; keep_qty: number | null; supplier_oos: number; manual_qty: number | null; variant: string | null; parent_id: number | null }[];
    for (const r of rows) {
      let options: Record<string, string> = {};
      try {
        const v = r.variant ? JSON.parse(r.variant) : null;
        if (v && typeof v === "object") options = (v.options ?? v) as Record<string, string>;
      } catch {}
      info.set(r.id, { stock: inHand(r), options: Object.fromEntries(Object.entries(options).filter(([, x]) => typeof x === "string")), parent: r.parent_id ?? r.id });
      const first = (JSON.parse(r.images || "[]") as string[])[0] ?? (JSON.parse(r.parent_images || "[]") as string[])[0];
      if (first) photo.set(r.id, `/files/${encodeURIComponent(first)}`);
    }
  }
  // Lines whose SKU is not linked to a product: find the product by SKU ignoring case, spaces and
  // dashes, or by the SKU ending with one of yours (an account prefix in front), for the photo and stock.
  const norm = (x: string) => x.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const loose = new Map<string, { id: number; image: string | null; stock: number; options: Record<string, string>; parent: number }>();
  if (items.some((i) => !i.product_id && i.sku)) {
    const all = db()
      .prepare(`SELECT p.id, p.sku, p.images, p.stock_qty, p.keep_qty, p.supplier_oos, p.manual_qty, p.variant, p.parent_id, pp.images AS parent_images FROM products p LEFT JOIN products pp ON pp.id = p.parent_id`)
      .all() as { id: number; sku: string; images: string | null; parent_images: string | null; stock_qty: number; keep_qty: number | null; supplier_oos: number; manual_qty: number | null; variant: string | null; parent_id: number | null }[];
    const byNorm = new Map(all.filter((p) => p.sku).map((p) => [norm(p.sku), p]));
    for (const i of items) {
      if (i.product_id || !i.sku || loose.has(i.sku)) continue;
      const n = norm(i.sku);
      const p = byNorm.get(n) ?? all.find((x) => x.sku && norm(x.sku).length >= 6 && n.endsWith(norm(x.sku)));
      if (!p) continue;
      const first = (JSON.parse(p.images || "[]") as string[])[0] ?? (JSON.parse(p.parent_images || "[]") as string[])[0];
      let options: Record<string, string> = {};
      try { options = p.variant ? JSON.parse(p.variant) : {}; } catch {}
      loose.set(i.sku, { id: p.id, image: first ? `/files/${encodeURIComponent(first)}` : null, stock: inHand(p), options, parent: p.parent_id ?? p.id });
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
  // Dispatch-by date: order date + the account's handling time (working days), 1 if not set.
  const handling = new Map(accounts.map((a) => [a.id, Number(getAccountSettings(a.id).handling_days || 1)]));
  const addWorkingDays = (d: Date, n: number) => {
    const x = new Date(d);
    let left = n;
    while (left > 0) {
      x.setUTCDate(x.getUTCDate() + 1);
      if (x.getUTCDay() !== 0 && x.getUTCDay() !== 6) left--;
    }
    return x;
  };
  const view: OrderView[] = orders.map((o) => {
    const its = byOrder.get(o.id) ?? [];
    const d = parseDate(o.order_date);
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
          qty: i.qty, title: i.product_title || i.title || "", sku: i.sku ?? "",
          // Your product's photo first, else the marketplace's photo of the listing.
          image: (i.product_id ? photo.get(i.product_id) : lz?.image) || i.image_url || null,
          productId: pid,
          options: inf?.options ?? {}, stock: inf ? inf.stock : null, price: i.price,
          listingId: (inf && o.account_id ? listingIds.get(`${inf.parent}:${o.account_id}`) ?? listingIds.get(`${pid}:${o.account_id}`) : null) ?? i.item_ref ?? null,
        };
      }),
      subtotal: its.length && its.some((i) => i.price != null) ? its.reduce((t, i) => t + (i.price ?? 0) * i.qty, 0) : null,
      postage: (() => {
        const sub = its.reduce((t, i) => t + (i.price ?? 0) * i.qty, 0);
        return o.total != null && its.some((i) => i.price != null) ? Math.max(0, Math.round((o.total - sub) * 100) / 100) : null;
      })(),
      dispatchBy: (() => {
        const by = addWorkingDays(d, o.account_id ? handling.get(o.account_id) ?? 1 : 1);
        return by.toLocaleDateString("en-GB", { timeZone: TZ, day: "numeric", month: "short" });
      })(),
      dispatchLate: o.status === "new" && addWorkingDays(d, o.account_id ? handling.get(o.account_id) ?? 1 : 1).getTime() < Date.now() - 864e5,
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
      signs: signsFor(o, its, {
        late: o.status === "new" && addWorkingDays(d, o.account_id ? handling.get(o.account_id) ?? 1 : 1).getTime() < Date.now() - 864e5,
        service: !!(o.courier_id || o.carrier),
        unmatched: its.some((i) => !i.product_id && !(i.sku && loose.get(i.sku))),
      }),
    };
  });
  // List view: search by the chosen field, sort, then 200 orders a page.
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
  const dispatchKey = (o: OrderView) => new Date(o.dateIso).getTime();
  const sorters: Record<string, (a: OrderView, b: OrderView) => number> = {
    paid_desc: (a, b) => b.dateIso.localeCompare(a.dateIso),
    paid_asc: (a, b) => a.dateIso.localeCompare(b.dateIso),
    dispatch_asc: (a, b) => dispatchKey(a) - dispatchKey(b),
    total_desc: (a, b) => (b.value ?? 0) - (a.value ?? 0),
    total_asc: (a, b) => (a.value ?? 0) - (b.value ?? 0),
    buyer_asc: (a, b) => a.customer.localeCompare(b.customer),
  };
  const found = view.filter(hit).sort(sorters[sort] ?? sorters.paid_desc);
  const PER = 200;
  const pages = Math.max(1, Math.ceil(found.length / PER));
  const pageNo = Math.min(pages, Math.max(1, Number(sp.page) || 1));
  const pageRows = found.slice((pageNo - 1) * PER, pageNo * PER);
  if (canSeeBuyers(user)) {
    // What was typed may be the buyer's own name, email or postcode, so only its length is kept, unless it matched an order number, SKU, title or tracking number.
    const search = want ? `search by ${by === "any" ? "any detail" : by}: ${found.length && ["ref", "sku", "title", "item", "tracking"].includes(by) ? `"${want}"` : `text of ${want.length} characters (not kept)`}` : "no search";
    const raw = new Map(allOrders.map((o) => [o.id, o]));
    await auditOrdersList(
      user,
      [`Orders list: ${status}`, period === "all" ? "all dates" : `last ${period} days`, ...(current ? [`group ${current.label}`] : []), search, `page ${pageNo} of ${pages}`].join(", "),
      shown(pageRows.map((o) => raw.get(o.id)!)),
    );
  }
  const sum = found.reduce((t, o) => t + (o.value ?? 0), 0);
  const counts: Record<string, number> = { all: 0 };
  for (const r of db().prepare(`SELECT status, COUNT(*) n FROM orders WHERE status != 'deleted' GROUP BY status`).all() as { status: string; n: number }[]) {
    counts[r.status] = r.n;
    counts.all += r.n;
  }
  const query: Record<string, string> = Object.fromEntries(
    Object.entries({ status, period, by, q: sp.q ?? "", sort, group: current?.key ?? "", view: layout === "table" ? "table" : "" }).filter(([, v]) => v),
  );
  const viewHref = (v: string) => {
    const u = new URLSearchParams(v === "table" ? { view: "table", ...(current ? { group: current.key } : {}) } : query);
    return `/orders?${u}`;
  };

  return (
    <>
      <div className="spread">
        <h1>
          Orders{current && <span className="muted" style={{ fontWeight: 500 }}> · {current.label}</span>}
        </h1>
        <div className="row" style={{ gap: 8 }}>
          <UndoBar {...undoState(user.id)} />
          <RefreshButton />
          <Link className="button secondary" href="/settings/shipping-accounts">Shipping integration</Link>
        </div>
      </div>
      {sp.msg && <p className="warn">{sp.msg}</p>}

      <details className="card">
        <summary style={{ cursor: "pointer", fontWeight: 600 }}>Import orders from a file</summary>
        <form action={importOrdersAction} className="stack" style={{ marginTop: 12 }}>
          <p className="hint">
            Upload the orders file from Royal Mail Click &amp; Drop, eBay, Amazon, Etsy, TikTok Shop or any other channel (CSV). Each sale takes the item off stock.
            Orders already imported are skipped, so uploading the same file twice is safe.
          </p>
          <div className="grid2">
            <label>Orders file (CSV)<input type="file" name="file" accept=".csv,.txt,text/csv" required /></label>
            <label>
              Which account are these from?
              <select name="account_id" defaultValue="">
                <option value="">Mixed / Click &amp; Drop export</option>
                {accounts.map((a) => <option key={a.id} value={a.id}>{marketplaceLabel(a.channel)}: {a.name}</option>)}
              </select>
            </label>
          </div>
          <div><SubmitButton pending="Importing...">Import orders</SubmitButton></div>
        </form>
      </details>

      {current && (
        <p className="hint">
          {current.kind === "supplier"
            ? `Orders where every item comes from ${current.label}. Orders moved here by hand show here too.`
            : current.kind === "misc"
              ? "Orders with items from no supplier, an unknown SKU, or more than one supplier, plus orders moved here by hand."
              : "Orders you moved into this group."}{" "}
          Tick orders and use “Move to group” to change where they go.
        </p>
      )}
      <OrdersList
        layout={layout}
        filters={{ status, period, by, q: sp.q ?? "", counts, group: current?.key }}
        orders={pageRows}
        total={found.length}
        sum={sum}
        from={(pageNo - 1) * PER + 1}
        to={Math.min(pageNo * PER, found.length)}
        page={pageNo}
        pages={pages}
        sort={sort}
        couriers={serviceOpts}
        groups={groups.map((g) => ({ key: g.key, label: g.label, kind: g.kind }))}
        query={query}
      />
      <div className="card" style={{ marginTop: 16 }}>
        <h2 style={{ marginTop: 0 }}>Order groups</h2>
        <p className="hint">Each supplier gets its own group under Orders in the left menu. Add your own groups here, for example “Gifts” or “Wholesale”.</p>
        <form action={addOrderGroupAction} className="row">
          <input name="name" placeholder="New group name" style={{ width: 240 }} required />
          <button className="secondary">Add group</button>
        </form>
        {groups.some((g) => g.kind === "group") && (
          <div className="row" style={{ marginTop: 10 }}>
            {groups.filter((g) => g.kind === "group").map((g) => (
              <form key={g.key} action={deleteOrderGroupAction} className="row" style={{ gap: 4 }}>
                <input type="hidden" name="id" value={g.key.slice(2)} />
                <span className="badge">{g.label}</span>
                <ConfirmButton className="danger-outline" message={`Remove the group “${g.label}”? Its orders go back to their supplier or Miscellaneous.`}>Remove</ConfirmButton>
              </form>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
