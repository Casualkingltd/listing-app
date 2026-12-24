import Link from "next/link";
import { cookies } from "next/headers";
import { packingList, dispatchedLeftOff, type PackFilter, type PackLine, type PackOrder, type PoSummary, type SupplierSection } from "@/lib/packingList";
import { listOrders, type OrderRow } from "@/lib/shipping";
import { listCouriers } from "@/lib/couriers";
import { orderNo } from "@/lib/orderNo";
import { audit, orderList, shown } from "@/lib/audit";
import { canSeeBuyers } from "@/lib/buyerData";
import { requireUser } from "@/lib/users";
import { ukNow, ukToUtc } from "@/lib/settings";
import { markPackedAction, undoPackedAction } from "@/app/workflow-actions";
import { SubmitButton } from "@/components/SubmitButton";
import { PACK_BY, PACK_COOKIE, packGroups, readView, sortOrders, type PackView } from "@/lib/packView";
import { PackOptions } from "./PackOptions";
import { PrintButton } from "./PrintButton";

const n = (x: number, one: string, many = `${one}s`) => `${x} ${x === 1 ? one : many}`;
const count = (os: PackOrder[]) => os.reduce((a, o) => a + o.lines.reduce((b, l) => b + l.qty, 0), 0);

export type PackParams = { ids?: string; batch?: string; po?: string; supplier?: string; since?: string; packed?: string; at?: string };

export async function PackingList({ sp }: { sp: PackParams }) {
  const user = await requireUser();
  const view = readView((await cookies()).get(PACK_COOKIE)?.value);
  const mayBuyers = canSeeBuyers(user);
  const buyers = mayBuyers && !view.hide.includes("buyer");
  const day = ukNow(new Date(Date.now() - (sp.since === "yesterday" ? 864e5 : 0))).date;
  const since = ukToUtc(day, "00:00")!;
  const ids = (sp.ids ?? "").split(",").map(Number).filter((x) => x > 0);
  const filter: PackFilter = { ids, batch: Number(sp.batch) || undefined, po: Number(sp.po) || undefined, supplier: Number(sp.supplier) || undefined, since, allDispatched: !!sp.since };
  const list = packingList(filter);
  const leftOff = ids.length || sp.since ? 0 : dispatchedLeftOff(since);
  const groups = [...list.suppliers.map((s) => s.orders), list.stock, list.mixed, list.waiting, list.check];
  const all = groups.flat();
  const couriers = new Map(listCouriers().map((c) => [c.id, c.name]));
  const info = new Map(rows(all.map((o) => o.id)).map((o) => [o.id, o]));
  if (buyers && all.length)
    await audit("notes", user, orderList(all.map((o) => orderNo(o.id))), { request: "Packing list", result: shown([...info.values()].map(({ id, buyer_name, postcode }) => ({ id, buyer_name, postcode }))) });

  const bySupplier = view.by === "supplier";
  if (bySupplier && view.sort !== "auto") {
    for (const s of list.suppliers) s.orders = sortOrders(s.orders, view.sort);
    list.stock = sortOrders(list.stock, view.sort);
  }
  const other = bySupplier ? [] : packGroups(list, view, (id) => ({ shop: info.get(id)?.account_name ?? info.get(id)?.channel_label ?? "", courier: couriers.get(info.get(id)?.courier_id ?? 0) ?? info.get(id)?.carrier ?? "" }));
  const printed = bySupplier ? [...list.suppliers.flatMap((s) => s.orders), ...list.stock, ...list.mixed] : other.flatMap((g) => g.orders);
  // One running number through the whole list, so a page that goes missing is noticed.
  const no = new Map(printed.map((o, i) => [o.id, i + 1]));
  const names = list.supplierNames;
  const link = (x: Record<string, string>) => {
    const p = new URLSearchParams(Object.entries({ ...sp, packed: "", at: "", ...x }).filter(([, v]) => v) as [string, string][]);
    p.set("type", "packlist");
    return `/print?${p}`;
  };
  const props = { info, no, buyers, names, hide: view.hide };
  const only = sp.po ? "one purchase order" : sp.supplier ? "one supplier" : ids.length ? "the ticked orders" : sp.batch ? `shipping file ${sp.batch}` : "";

  return (
    <div className={`print-page pack${view.newpage && view.by !== "order" ? " pack-newpage" : ""}`}>
      <style>{`@media print { @page { size: A4 portrait; margin: 10mm; } }`}</style>
      <div className="no-print stack" style={{ marginBottom: 14 }}>
        <div className="spread">
          <div className="row">
            {!only && list.suppliers.length > 1 && <>Only: {list.suppliers.map((s) => <Link key={s.supplierId} href={link({ supplier: String(s.supplierId) })}>{s.name}</Link>)}</>}
            {only && <Link className="button secondary" href="/print?type=packlist">Show all orders</Link>}
          </div>
          <div className="row">
            {list.ids.length > 0 && (
              <form action={markPackedAction}>
                <input type="hidden" name="ids" value={list.ids.join(",")} />
                <input type="hidden" name="back" value={link({})} />
                <SubmitButton className="secondary" pending="Saving...">{`Mark ${n(list.ids.length, "order")} as packed`}</SubmitButton>
              </form>
            )}
            <PrintButton />
          </div>
        </div>
        <PackOptions view={view} back={link({})} buyers={mayBuyers} />
        {sp.at && Number(sp.packed) > 0 && (
          <form action={undoPackedAction} className="ok row">
            <input type="hidden" name="at" value={sp.at} />
            <input type="hidden" name="back" value={link({})} />
            <span>{n(Number(sp.packed), "order")} marked as packed and taken off this list.</span>
            <button className="secondary">Undo</button>
          </form>
        )}
        {leftOff > 0 && <p className="warn" style={{ margin: 0 }}>{n(leftOff, "order was", "orders were")} marked as dispatched today, so {leftOff === 1 ? "it is" : "they are"} not on this list. <Link href={link({ since: "today" })}>Add {leftOff === 1 ? "it" : "them"}</Link> if still to be packed.</p>}
        {!ids.length && sp.since !== "yesterday" && <p className="hint" style={{ margin: 0 }}>Labels printed yesterday but not packed yet? <Link href={link({ since: "yesterday" })}>Add orders dispatched since yesterday</Link>.</p>}
      </div>

      <h1>Packing list{!bySupplier && view.by !== "order" && ` by ${view.by === "sku" ? "SKU" : PACK_BY[view.by].toLowerCase()}`}{only && `, ${only}`}</h1>
      <p className="muted">
        {n(list.ids.length, "order")} to pack, {n(count(list.suppliers.flatMap((s) => s.orders)) + count(list.stock) + count(list.mixed), "unit")} · Printed {new Date().toLocaleString("en-GB", { timeZone: "Europe/London", dateStyle: "medium", timeStyle: "short" })} · Packed by ______________
      </p>
      {all.length === 0 && <p>No orders to pack.</p>}

      {other.map((g) => (
        <section className="pack-sec" key={g.name}>
          <Orders name={<><span className="pk-group">{g.name}</span> {n(g.orders.length, "order")}, {n(count(g.orders), "unit")}</>} orders={g.orders} from {...props} />
        </section>
      ))}

      {bySupplier && list.suppliers.map((s) => <Supplier key={s.supplierId} s={s} {...props} />)}

      {bySupplier && (list.stock.length > 0 || list.stockAside.length > 0) && (
        <section className="pack-sec">
          <h2>Our own stock <span className="muted">{n(list.stock.length, "order")}, {n(count(list.stock), "unit")}</span></h2>
          {list.stockAside.length > 0 && <Aside items={list.stockAside.map((a) => ({ ...a, sku: a.row ? `${a.sku} (${a.row})` : a.sku }))} />}
          {list.stock.length > 0 && <Orders name="Our own stock" orders={list.stock} {...props} />}
        </section>
      )}

      {bySupplier && list.mixed.length > 0 && (
        <section className="pack-sec">
          <h2>Mixed boxes: pack last <span className="muted">{n(list.mixed.length, "order")}, {n(count(list.mixed), "unit")}</span></h2>
          <p className="pack-note">Goods from more than one place. Each order is here once only. Check every item is in the box before closing it.</p>
          <Orders name="Mixed boxes" orders={list.mixed} from boxes {...props} />
        </section>
      )}

      {list.waiting.length > 0 && (
        <section className="pack-sec pack-wait">
          <h2>Do not pack yet: not on a purchase order <span className="muted">{n(list.waiting.length, "order")}</span></h2>
          <p className="pack-note">These sold after the last purchase order, or it is not made yet. They join their supplier&apos;s list once ordered. <span className="no-print">Already bought them? Press Done on <Link href="/purchasing#toorder">Purchase orders</Link>, then open this list again.</span></p>
          <Orders name="Do not pack yet" orders={list.waiting} from {...props} />
        </section>
      )}

      {list.check.length > 0 && (
        <section className="pack-sec pack-wait">
          <h2>Ask before packing <span className="muted">{n(list.check.length, "order")}</span></h2>
          <p className="pack-note">The SKU is not in Products, or it has no supplier and there is not enough stock.</p>
          <Orders name="Ask before packing" orders={list.check} from {...props} />
        </section>
      )}
    </div>
  );
}

const rows = (ids: number[]) => {
  const want = new Set(ids);
  return ids.length ? listOrders({ limit: 20000 }).filter((o) => want.has(o.id)) : [];
};

type Shared = { info: Map<number, OrderRow>; no: Map<number, number>; buyers: boolean; names: Map<number, string>; hide: PackView["hide"] };

function Supplier({ s, ...props }: { s: SupplierSection } & Shared) {
  return (
    <section className="pack-sec">
      <h2>{s.name} <span className="muted">{n(s.orders.length, "order")}, {n(count(s.orders), "unit")}</span></h2>
      {!props.hide.includes("count") && s.pos.map((po) => <PoCheck key={po.id} po={po} />)}
      {s.asideFor.length > 0 && <Aside items={s.asideFor} />}
      {s.orders.length > 0 && <Orders name={s.name} orders={s.orders} {...props} />}
    </section>
  );
}

/** The purchase order's own lines, and where every unit goes, so the pile is counted before packing starts. */
function PoCheck({ po }: { po: PoSummary }) {
  const sum = (f: (l: PoSummary["lines"][number]) => number) => po.lines.reduce((a, l) => a + f(l), 0);
  const rest = (l: PoSummary["lines"][number]) =>
    [l.waiting && `${l.waiting} do not pack yet`, l.sent && `${l.sent} already packed or sent`, l.notShown && `${l.notShown} for orders not on this list`, l.spare && `${l.spare} spare, to the shelf`].filter(Boolean).join(", ");
  return (
    <table className="pack-check">
      <thead>
        <tr><th className="pk-tick">✓</th><th>Count first: {po.poNumber}</th><th className="pk-num">Ordered</th><th className="pk-num">Pack below</th><th className="pk-num">Mixed box</th><th className="pk-rest">The rest</th></tr>
      </thead>
      <tbody>
        {po.lines.map((l, i) => (
          <tr key={i}><td>☐</td><td><strong>{l.sku}</strong>{l.supplierSku && l.supplierSku !== l.sku ? <span className="muted"> · {l.supplierSku}</span> : null}</td><td className="pk-num"><strong>{l.qty}</strong></td><td className="pk-num">{l.here || ""}</td><td className="pk-num">{l.mixed || ""}</td><td>{rest(l)}</td></tr>
        ))}
        <tr className="pk-total"><td></td><td>Total</td><td className="pk-num">{po.qty}</td><td className="pk-num">{sum((l) => l.here)}</td><td className="pk-num">{sum((l) => l.mixed)}</td><td>{sum((l) => l.waiting + l.sent + l.notShown + l.spare) || ""}</td></tr>
      </tbody>
    </table>
  );
}

function Aside({ items }: { items: { box: string; sku: string; qty: number }[] }) {
  return (
    <p className="pack-aside"><strong>Put aside first, for mixed boxes:</strong> {items.map((a, i) => <span key={i}>☐ {a.qty} × {a.sku} → box {a.box}</span>)}</p>
  );
}

function Orders({ name, orders, from, boxes, info, no, buyers, names, hide }: { name: React.ReactNode; orders: (PackOrder & { box?: string })[]; from?: boolean; boxes?: boolean } & Shared) {
  const photos = !hide.includes("photo");
  return (
    <table className="pack-orders">
      <colgroup><col className="pk-tick" /><col className="pk-no" /><col className="pk-order" />{buyers && <col className="pk-buyer" />}{photos && <col className="pk-photo" />}<col className="pk-qty" /><col /></colgroup>
      <thead>
        <tr><th colSpan={5 + Number(buyers) + Number(photos)} className="pk-name">{name}</th></tr>
        <tr><th>✓</th><th>No.</th><th>Order</th>{buyers && <th>Buyer</th>}{photos && <th>Photo</th>}<th>Qty</th><th>Item</th></tr>
      </thead>
      {orders.map((o) => {
        const r = info.get(o.id);
        const span = o.lines.length;
        return (
          <tbody key={o.id}>
            {o.lines.map((l, i) => (
              <tr key={l.itemId}>
                {i === 0 && (
                  <>
                    <td rowSpan={span} className="pk-tick">☐</td>
                    <td rowSpan={span}>{boxes && o.box ? <><strong>{o.box}</strong><div className="muted">{no.get(o.id)}</div></> : no.get(o.id)}</td>
                    <td rowSpan={span}><strong>{orderNo(o.id)}</strong><div>{r?.account_name ?? r?.channel_label}</div>{!hide.includes("ref") && <div className="muted pk-ref">{r?.order_ref}</div>}</td>
                    {buyers && <td rowSpan={span}><strong>{r?.buyer_name}</strong><div>{r?.postcode}</div></td>}
                  </>
                )}
                {photos && <td className="pk-photo">{l.photo && <img src={`/files/${encodeURIComponent(l.photo)}`} alt="" />}</td>}
                <td className={`pk-qty${l.qty > 1 ? " many" : ""}`}>{l.qty}</td>
                <td>
                  <strong>{l.sku || "No SKU"}</strong>{l.variant && <span> · {l.variant}</span>}
                  {!hide.includes("title") && <div className="pk-title">{l.title}</div>}
                  {from ? <div className="pk-from">{l.pieces.map((p, k) => <span key={k}>☐ {l.pieces.length > 1 ? `${p.qty} ` : ""}{fromText(p.source, l, names)}</span>)}</div>
                    : l.pieces.some((p) => p.source.kind === "stock") && l.row ? <div className="pk-from"><span>{l.row}</span></div> : null}
                  {l.oos && l.pieces.some((p) => p.source.kind === "stock") && <div className="muted">Supplier out of stock: check the shelf</div>}
                </td>
              </tr>
            ))}
          </tbody>
        );
      })}
    </table>
  );
}

function fromText(s: PackLine["pieces"][number]["source"], l: PackLine, names: Map<number, string>) {
  if (s.kind === "stock") return `Our stock${l.row ? `, ${l.row}` : ""}`;
  if (s.kind === "check") return "Ask: not in Products, or no supplier";
  return s.kind === "toorder" ? "Not ordered yet" : `From ${names.get(s.supplierId) ?? "supplier"}`;
}
