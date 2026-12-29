import { cookies } from "next/headers";
import { allOrders, audit, shown } from "@/lib/audit";
import { orderNo } from "@/lib/orderNo";
import { buyerPart, hasBuyers, ordersToPrint, type OrderParams, type PrintOrder } from "@/lib/orderPrint";
import { ORDER_BY, ORDER_PRINT_COOKIE, readOrderView, type OrderShow } from "@/lib/orderPrintView";
import { requireUser } from "@/lib/users";
import { OrdersPrintOptions } from "./OrdersPrintOptions";
import { PrintButton } from "./PrintButton";

const n = (x: number, one: string) => `${x.toLocaleString("en-GB")} ${one}${x === 1 ? "" : "s"}`;
const money = (x: number | null | undefined) => (x == null ? "" : `£${x.toFixed(2)}`);
const units = (os: PrintOrder[]) => os.reduce((a, o) => a + o.lines.reduce((b, l) => b + l.qty, 0), 0);
const value = (os: PrintOrder[]) => os.reduce((a, o) => a + (o.o.value ?? 0), 0);
const PERIOD: Record<string, string> = { "1": "last 24 hours", "7": "last 7 days", "30": "last 30 days", "90": "last 90 days", "365": "last 12 months", all: "all dates" };
const STATUS: Record<string, string> = { new: "Needs postage", labelling: "Labels created", shipped: "Dispatched", cancelled: "Cancelled", all: "All orders" };
/** More than this is hundreds of pages, and too much for the browser to print. */
const MOST = 1000;

/** The orders on the Orders page (ticked, or everything that matches), laid out to print, with the same list as a CSV file. */
export async function OrdersPrint({ sp }: { sp: OrderParams }) {
  const user = await requireUser();
  const view = readOrderView((await cookies()).get(ORDER_PRINT_COOKIE)?.value);
  const { groups, orders, show, mayBuyers, filter } = ordersToPrint(user, sp, view);
  let room = MOST;
  const parts = groups.map((g) => { const os = g.orders.slice(0, room); room -= os.length; return { ...g, all: g.orders, orders: os }; }).filter((g) => g.orders.length);
  const printed = parts.flatMap((g) => g.orders);
  if (hasBuyers(show) && printed.length)
    await audit("orders_print", user, "", { request: sp.ids != null ? "Ticked orders" : "Orders matching the filters", result: shown(buyerPart(printed, show)) });
  const which = new URLSearchParams(
    Object.entries({ ids: sp.ids, status: sp.status, period: sp.period, by: sp.by, q: sp.q, sort: sp.sort, group: sp.group, csv: sp.csv, file: sp.file }).filter((x): x is [string, string] => !!x[1]),
  );
  const what = sp.ids != null ? "Ticked orders" : [STATUS[filter.status] ?? filter.status, PERIOD[filter.period] ?? `last ${filter.period} days`, filter.current?.label, filter.want && `search “${sp.q!.trim()}”`].filter(Boolean).join(", ");
  const no = new Map(printed.map((o, i) => [o.id, i + 1]));

  return (
    <div className={`print-page pack orders-print${view.newpage && view.by !== "order" ? " pack-newpage" : ""}`}>
      <style>{`@media print { @page { size: A4 landscape; margin: 10mm; } }`}</style>
      <div className="no-print stack" style={{ marginBottom: 14 }}>
        <div className="spread">
          <span className="hint">These choices are used for printing and for the CSV file.</span>
          <div className="row">
            {orders.length > 0 && <a className="button secondary" href={`/orders/csv?${which}`}>Download CSV</a>}
            <PrintButton />
          </div>
        </div>
        <OrdersPrintOptions view={view} back={`/print?type=orders&${which}`} buyers={mayBuyers} />
        {view.rows === "item" && show.has("total") && <p className="hint" style={{ margin: 0 }}>In the CSV file, an order with several items has its total on its first row only, so adding up the column gives the right amount.</p>}
      </div>

      <h1>Orders{view.by !== "order" && ` by ${view.by === "sku" ? "SKU" : ORDER_BY[view.by].toLowerCase()}`}</h1>
      <p className="muted">
        {what} · {n(orders.length, "order")}, {n(units(orders), "unit")}{show.has("total") && `, ${money(value(orders))}`} · Printed {new Date().toLocaleString("en-GB", { timeZone: "Europe/London", dateStyle: "medium", timeStyle: "short" })}
      </p>
      {orders.length > printed.length && <p className="warn">Only the first {printed.length.toLocaleString("en-GB")} of {n(orders.length, "order")} are printed here. The CSV file has them all, or choose fewer orders on the Orders page.</p>}
      {orders.length === 0 && <p>No orders match.</p>}
      {parts.map((g) => (
        <section className="pack-sec" key={g.name}>
          <Table name={view.by === "order" ? null : <><span className="pk-group">{g.name}</span> {n(g.all.length, "order")}, {n(units(g.all), "unit")}{show.has("total") && `, ${money(value(g.all))}`}</>} orders={g.orders} no={no} show={show} />
        </section>
      ))}
    </div>
  );
}

function Table({ name, orders, no, show }: { name: React.ReactNode; orders: PrintOrder[]; no: Map<number, number>; show: Set<OrderShow> }) {
  const has = (...k: OrderShow[]) => k.some((x) => show.has(x));
  const buyer = has("buyer", "address", "contact");
  const ship = has("service", "tracking", "status", "tags");
  const cols = 5 + [buyer, has("photo"), has("price"), ship, has("total")].filter(Boolean).length;
  return (
    <table className="pack-orders">
      <colgroup>
        <col className="pk-tick" /><col className="pk-no" /><col className="pk-order" />{buyer && <col className="pk-buyer" />}{has("photo") && <col className="pk-photo" />}<col className="pk-qty" /><col />
        {has("price") && <col className="pk-price" />}{ship && <col className="pk-ship" />}{has("total") && <col className="pk-price" />}
      </colgroup>
      <thead>
        {name && <tr><th colSpan={cols} className="pk-name">{name}</th></tr>}
        <tr><th>✓</th><th>No.</th><th>Order</th>{buyer && <th>Buyer</th>}{has("photo") && <th>Photo</th>}<th>Qty</th><th>Item</th>{has("price") && <th>Price</th>}{ship && <th>Shipping</th>}{has("total") && <th>Total</th>}</tr>
      </thead>
      {orders.map(({ id, o, raw, lines }) => {
        const span = lines.length;
        const address = [raw.address1, raw.address2, raw.address3, raw.city, raw.county].filter(Boolean).join(", ");
        return (
          <tbody key={id}>
            {lines.map((l, i) => (
              <tr key={i}>
                {i === 0 && (
                  <>
                    <td rowSpan={span} className="pk-tick">☐</td>
                    <td rowSpan={span}>{no.get(id)}</td>
                    <td rowSpan={span}>
                      <strong>{orderNo(id)}</strong>
                      {has("shop") && <div>{o.channel}, {o.trading}</div>}
                      {has("ref") && <div className="muted pk-ref">{o.ref}</div>}
                      {has("date") && <div>{o.dateFull}, {o.dateText}</div>}
                    </td>
                    {buyer && (
                      <td rowSpan={span}>
                        {has("buyer", "address") && <strong>{o.customer}</strong>}
                        {has("address") && <div>{address}</div>}
                        {has("buyer", "address") && <div>{o.postcode}</div>}
                        {has("address") && o.country !== "GB" && <div>{o.countryName}</div>}
                        {has("contact") && <div className="pk-ref">{[raw.phone, raw.email].filter(Boolean).map((x) => <div key={x}>{x}</div>)}</div>}
                      </td>
                    )}
                  </>
                )}
                {has("photo") && <td className="pk-photo">{l.image && <img src={l.image} alt="" />}</td>}
                <td className={`pk-qty${l.qty > 1 ? " many" : ""}`}>{l.qty}</td>
                <td>
                  <strong>{l.sku || "No SKU"}</strong>{l.variant && <span> · {l.variant}</span>}
                  {has("title") && <div className="pk-title">{l.title}</div>}
                  {((has("supplier") && l.supplier) || (has("row") && l.row)) && <div className="pk-from">{has("supplier") && l.supplier && <span>{l.supplier}</span>}{has("row") && l.row && <span>{l.row}</span>}</div>}
                </td>
                {has("price") && <td className="pk-price">{money(l.price)}</td>}
                {i === 0 && ship && (
                  <td rowSpan={span}>
                    {has("status") && <div><strong>{o.statusLabel}</strong></div>}
                    {has("service") && <div>{o.service || "No service chosen"}</div>}
                    {has("service") && o.canEdit && <div>Dispatch by {o.dispatchBy}</div>}
                    {has("tracking") && o.tracking && <div className="pk-ref">{o.tracking}</div>}
                    {has("tags") && o.tags.length > 0 && <div>{o.tags.join(", ")}</div>}
                  </td>
                )}
                {i === 0 && has("total") && <td rowSpan={span} className="pk-price"><strong>{money(o.value)}</strong></td>}
              </tr>
            ))}
          </tbody>
        );
      })}
    </table>
  );
}
