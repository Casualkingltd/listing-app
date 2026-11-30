import Link from "next/link";
import { itemsFor, listOrders } from "@/lib/shipping";
import { listAccounts } from "@/lib/products";
import { marketplaceLabel, shapeOf } from "@/lib/channels";
import { addOrderGroupAction, deleteOrderGroupAction, importOrdersAction } from "@/app/workflow-actions";
import { groupKeys, orderGroups } from "@/lib/orderGroups";
import { ConfirmButton } from "@/components/ConfirmButton";
import { listCouriers } from "@/lib/couriers";
import { SubmitButton } from "@/components/SubmitButton";
import { getSettings } from "@/lib/settings";
import { db } from "@/lib/db";
import { OrdersTable, type OrderView } from "./OrdersTable";

export const dynamic = "force-dynamic";

const TABS = [
  ["new", "To ship"],
  ["labelling", "In shipping file"],
  ["shipped", "Shipped"],
  ["cancelled", "Cancelled"],
  ["all", "All"],
] as const;

const STATUS_LABEL: Record<string, string> = { new: "New", labelling: "In shipping file", shipped: "Despatched", cancelled: "Cancelled" };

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

export default async function OrdersPage({ searchParams }: { searchParams: Promise<{ status?: string; q?: string; msg?: string; group?: string }> }) {
  const sp = await searchParams;
  const status = sp.status ?? "new";
  const allOrders = listOrders({ status: status === "all" ? undefined : status, q: sp.q, limit: 10000 });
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
  const courierName = new Map(listCouriers(false).map((c) => [c.id, c.name]));
  const defW = Number(getSettings().default_weight_g) || 100;
  // First photo of each product (or its parent, for variations).
  const pids = [...new Set(items.map((i) => i.product_id).filter((x): x is number => !!x))];
  const photo = new Map<number, string>();
  if (pids.length) {
    const rows = db()
      .prepare(`SELECT p.id, p.images, pp.images AS parent_images FROM products p LEFT JOIN products pp ON pp.id = p.parent_id WHERE p.id IN (${pids.map(() => "?").join(",")})`)
      .all(...pids) as { id: number; images: string | null; parent_images: string | null }[];
    for (const r of rows) {
      const first = (JSON.parse(r.images || "[]") as string[])[0] ?? (JSON.parse(r.parent_images || "[]") as string[])[0];
      if (first) photo.set(r.id, `/files/${encodeURIComponent(first)}`);
    }
  }
  const byOrder = new Map<number, typeof items>();
  for (const i of items) {
    if (!byOrder.has(i.order_id)) byOrder.set(i.order_id, []);
    byOrder.get(i.order_id)!.push(i);
  }
  const view: OrderView[] = orders.map((o) => {
    const its = byOrder.get(o.id) ?? [];
    const d = parseDate(o.order_date);
    const weight = its.reduce((t, i) => t + (i.weight_g ?? defW) * i.qty, 0);
    const service = (o.courier_id && courierName.get(o.courier_id)) || "";
    const ch = o.account_channel ?? "";
    const shape = ch ? shapeOf(ch) : "";
    return {
      id: o.id,
      ref: o.order_ref,
      trading: o.account_name ?? (o.channel_label || "Imported"),
      channel: ch ? marketplaceLabel(ch) : o.channel_label || "Other",
      channelKey: ["ebay", "amazon", "etsy", "tiktok"].includes(ch) ? ch : shape || "other",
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
      items: its.map((i) => ({ qty: i.qty, title: i.product_title || i.title || "", sku: i.sku ?? "", image: i.product_id ? photo.get(i.product_id) ?? null : null, productId: i.product_id })),
      packageFormat: packageFormat(weight),
      weightG: Math.round(weight),
      courierId: o.courier_id,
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
    };
  });
  return (
    <>
      <div className="spread">
        <h1>
          Orders{current && <span className="muted" style={{ fontWeight: 500 }}> · {current.label}</span>}
        </h1>
        <form className="row">
          <input type="hidden" name="status" value={status} />
          {current && <input type="hidden" name="group" value={current.key} />}
          <input name="q" defaultValue={sp.q} placeholder="Order, buyer, postcode, tracking" style={{ width: 260 }} />
          <button className="secondary">Search</button>
        </form>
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

      <div className="tabs">
        {TABS.map(([k, label]) => (
          <Link key={k} href={qs({ status: k })} className={`button ${status === k ? "" : "secondary"}`} style={{ marginRight: 4 }}>{label}</Link>
        ))}
      </div>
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
      <OrdersTable
        orders={view}
        couriers={couriers.map((c) => ({ id: c.id, name: c.name }))}
        groups={groups.map((g) => ({ key: g.key, label: g.label, kind: g.kind }))}
        backHref={qs({})}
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
