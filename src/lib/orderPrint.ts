import type { OrderView } from "@/app/orders/OrdersTable";
import { listAccounts } from "./products";
import type { User } from "./db";
import { canSeeBuyers } from "./buyerData";
import { findOrders, type OrderFilters } from "./ordersView";
import { groupOrders, sortOrders, type Sortable } from "./packView";
import { type OrderPrintView, type OrderShow } from "./orderPrintView";
import type { OrderRow } from "./shipping";

// The orders list to print or download as a CSV file. Both come from here, so they always hold the same orders
// in the same groups and order.

export type PrintLine = { itemId: number } & Sortable["lines"][number] & { supplier: string; variant: string; image: string | null; price: number | null };
export type PrintOrder = Omit<Sortable, "lines"> & { o: OrderView; raw: OrderRow; lines: PrintLine[] };
export type OrderParams = OrderFilters & { ids?: string };

const BUYER: OrderShow[] = ["buyer", "address", "contact"];
const STAGES = ["new", "labelling", "shipped", "cancelled"];

/** Which orders (ticked ones, or everything that matches the Orders page's filters), grouped and sorted. only: order id -> the lines to keep. */
export function ordersToPrint(user: User, sp: OrderParams, view: OrderPrintView, only?: Map<number, Set<number>>) {
  const ids = sp.ids == null ? undefined : sp.ids.split(",").map(Number).filter((x) => x > 0);
  const f = findOrders(user, sp, ids);
  const orders: PrintOrder[] = f.orders.map((o) => ({
    id: o.id, orderDate: o.dateIso, o, raw: f.raw.get(o.id)!,
    // An order that came in without its items still gets a line.
    lines: (o.items.length ? o.items : [{ itemId: 0, qty: 0, title: "", sku: "", image: null, options: {}, price: null, row: "", supplier: "" }]).filter((i) => !only || only.get(o.id)?.has(i.itemId ?? 0)).map((i) => ({
      itemId: i.itemId ?? 0, qty: i.qty, title: i.title, sku: i.sku, row: i.row ?? "", supplier: i.supplier ?? "", image: i.image, price: i.price ?? null,
      variant: Object.entries(i.options ?? {}).map(([k, v]) => `${k}: ${v}`).join(", "),
    })),
  }));
  const label = new Map(f.orders.map((o) => [String(STAGES.indexOf(o.status)), o.statusLabel]));
  const names = listAccounts().reduce((m, a) => m.set(a.name, (m.get(a.name) ?? 0) + 1), new Map<string, number>());
  const groups = groupOrders(orders, ({ o, lines }) => {
    switch (view.by) {
      // The supplier's group on the Orders page, so orders moved by hand are where they were put.
      case "supplier": return { vals: [o.group === "Miscellaneous orders" ? "" : o.group], none: "Miscellaneous orders" };
      case "sku": return { vals: lines.map((l) => l.sku), many: "Orders with more than one SKU", none: "No SKU" };
      case "row": return { vals: lines.map((l) => l.row), many: "Orders from more than one row", none: "No stockroom row" };
      // The same shop name can be used on two marketplaces.
      case "shop": return { vals: [(names.get(o.trading) ?? 0) > 1 ? `${o.trading} (${o.channel})` : o.trading] };
      case "channel": return { vals: [o.channel] };
      case "courier": return { vals: [o.service], none: "No shipping service yet" };
      case "day": return { vals: [new Date(o.dateIso).toLocaleDateString("en-CA", { timeZone: "Europe/London" })] };
      case "status": return { vals: [String(STAGES.indexOf(o.status))] };
      default: return { vals: ["All orders"] };
    }
  }).map((g) => ({
    name:
      view.by === "day" ? new Date(`${g.name}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" })
      : view.by === "status" ? label.get(g.name) ?? g.name
      : g.name,
    orders: view.sort === "page" ? g.orders : sortOrders(g.orders, view.sort),
  }));
  const mayBuyers = canSeeBuyers(user);
  const show = new Set(view.show.filter((k) => mayBuyers || !BUYER.includes(k)));
  return { groups, orders: groups.flatMap((g) => g.orders), show, mayBuyers, filter: f };
}

/** For the activity log: only the buyer details that were on the paper or in the file. */
export const buyerPart = (orders: PrintOrder[], show: Set<OrderShow>) =>
  orders.map(({ raw: r }) => ({
    id: r.id,
    ...(show.has("buyer") || show.has("address") ? { buyer_name: r.buyer_name, postcode: r.postcode } : {}),
    ...(show.has("address") ? { address1: r.address1 } : {}),
    ...(show.has("contact") ? { phone: r.phone, email: r.email } : {}),
  }));
export const hasBuyers = (show: Set<OrderShow>) => BUYER.some((k) => show.has(k));

const uk = (iso: string) => {
  const d = new Date(iso);
  return `${d.toLocaleDateString("en-CA", { timeZone: "Europe/London" })} ${d.toLocaleTimeString("en-GB", { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit" })}`;
};

/** A buyer can type anything as their name. A cell starting with = + - @ would run as a formula in Excel, so it gets a ' in front (phone numbers and plain numbers are left alone). */
const safe = (v: unknown) => (typeof v === "string" && /^[=+\-@\t\r]/.test(v) && !/^[+-]?[\d\s().-]+$/.test(v) ? `'${v}` : v);

/** The CSV rows: one per item (order amounts on the order's first row only, so columns add up), or one per order. */
export function csvRows(groups: { name: string; orders: PrintOrder[] }[], show: Set<OrderShow>, view: OrderPrintView): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const has = (k: OrderShow) => show.has(k);
  for (const g of groups)
    for (const { o, raw, lines } of g.orders) {
      const each = (f: (l: PrintLine) => string) => lines.map(f).filter(Boolean).join("; ");
      const uniq = (f: (l: PrintLine) => string) => [...new Set(lines.map(f).filter(Boolean))].join("; ");
      const rows = view.rows === "order" ? [null] : lines;
      rows.forEach((l, i) => {
        const first = i === 0;
        const r: Record<string, unknown> = {
          ...(view.by !== "order" && { Group: g.name }),
          "ListFlow order no.": o.no,
          ...(has("ref") && { "Channel order number": o.ref }),
          ...(has("shop") && { Channel: o.channel, Account: o.trading }),
          ...(has("date") && { "Date sold": uk(o.dateIso) }),
          ...((has("buyer") || has("address")) && { Buyer: o.customer }),
          ...(has("address") && { "Address 1": raw.address1, "Address 2": raw.address2, "Address 3": raw.address3, City: raw.city, County: raw.county }),
          ...((has("buyer") || has("address")) && { Postcode: o.postcode }),
          ...(has("address") && { Country: o.countryName }),
          ...(has("contact") && { Phone: raw.phone, Email: raw.email }),
          SKU: l ? l.sku : each((x) => (x.sku ? `${x.qty} x ${x.sku}` : "")),
          ...(has("title") && { Title: l ? l.title : each((x) => x.title) }),
          Variation: l ? l.variant : each((x) => x.variant),
          Quantity: l ? l.qty : lines.reduce((a, x) => a + x.qty, 0),
          ...(has("supplier") && { Supplier: l ? l.supplier : uniq((x) => x.supplier) }),
          ...(has("row") && { "Stockroom row": l ? l.row : uniq((x) => x.row) }),
          ...(has("price") && { "Item price": l ? l.price : each((x) => (x.price == null ? "" : x.price.toFixed(2))) }),
          ...(has("total") && { Subtotal: first ? o.subtotal : "", Postage: first ? o.postage : "", Total: first ? o.value : "" }),
          ...(has("service") && { "Shipping service": o.service, "Dispatch by": o.dispatchBy }),
          ...(has("tracking") && { Tracking: o.tracking }),
          ...(has("status") && { Status: o.statusLabel }),
          ...(has("tags") && { Tags: o.tags.join(", ") }),
        };
        out.push(Object.fromEntries(Object.entries(r).map(([k, v]) => [k, safe(v)])));
      });
    }
  return out;
}

