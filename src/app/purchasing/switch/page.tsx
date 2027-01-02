import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { orderNo } from "@/lib/orderNo";
import { getPO } from "@/lib/purchasing";
import { listSuppliers } from "@/lib/products";
import { buyItem, itemOfLine, itemsOfOrders, type BuyOrder } from "@/lib/switchSupplier";
import { savePricesAction, switchOrdersAction, switchSupplierAction } from "@/app/workflow-actions";
import { SubmitButton } from "@/components/SubmitButton";

export const dynamic = "force-dynamic";

const gbp = (n: number | null | undefined) => (n == null ? "" : `£${n.toFixed(2)}`);
const units = (n: number) => `${n} unit${n === 1 ? "" : "s"}`;
const day = (s: string) => s.slice(0, 10).split("-").reverse().join("/");
const Photo = ({ name }: { name: string | null }) => (name ? <img src={`/files/${encodeURIComponent(name)}`} alt="" className="sw-photo" /> : null);

/** Buy an item (or the items of some orders, or a line of a purchase order) from another supplier. */
export default async function SwitchPage({ searchParams }: { searchParams: Promise<{ item?: string; line?: string; orders?: string; msg?: string }> }) {
  const sp = await searchParams;
  const suppliers = listSuppliers();
  const name = (id: number | null) => suppliers.find((s) => s.id === id)?.name ?? "No supplier";
  if (sp.orders) return <Orders ids={sp.orders.split(",").map(Number).filter((n) => n > 0)} msg={sp.msg} suppliers={suppliers} name={name} />;

  const at = sp.line ? (db().prepare(`SELECT po_id FROM po_lines WHERE id = ?`).get(Number(sp.line)) as { po_id: number } | undefined) : undefined;
  const po = at ? getPO(at.po_id) : null;
  const line = po?.status === "open" ? po.lines.find((l) => l.id === Number(sp.line)) : undefined;
  if (sp.line && !line) notFound();
  const it = buyItem(line ? itemOfLine(line) : sp.item ?? "");
  // Typed on a purchase order by hand and in no order: it has no supplier to remember, only this line.
  const x = it ?? (line ? { item: itemOfLine(line), sku: line.sku, title: line.title ?? "", photo: null, usual: null, code: null, cost: null, oos: false, sizes: 0, orders: [], offers: new Map() } : null);
  if (!x) notFound();

  const onProduct = x.item.startsWith("p:");
  const from = line ? po!.supplier_id : x.usual;
  const price = (id: number) => (onProduct && id === x.usual ? x.cost : x.offers.get(id)?.cost ?? null);
  const prices = suppliers.map((s) => price(s.id)).filter((c): c is number => c != null);
  const best = prices.length > 1 ? Math.min(...prices) : null;
  const rows = [...suppliers].sort((a, b) => Number(b.id === from) - Number(a.id === from) || (price(a.id) ?? Infinity) - (price(b.id) ?? Infinity) || a.name.localeCompare(b.name));
  const sent = po && (po.done_at || po.sent_at || po.whatsapp_sent_at || po.paid_at);
  const back = line ? `/purchasing/${po!.id}` : "/purchasing";
  const left = line ? line.qty - line.received_qty : 0;

  return (
    <>
      <p style={{ margin: "0 0 6px" }}><Link href={back}>← Back</Link></p>
      <h1 style={{ marginBottom: 12 }}>Change supplier</h1>
      {sp.msg && <p className="warn">{sp.msg}</p>}
      <form action={switchSupplierAction} className="stack">
        <input type="hidden" name="item" value={x.item} />
        {line && <input type="hidden" name="line" value={line.id} />}
        <section className="card row">
          <Photo name={x.photo} />
          <div>
            <strong>{x.title || x.sku}</strong>
            <div className="hint">{x.title && x.sku}</div>
            <div>{line ? `${units(left)} on ${po!.po_number} to ${po!.supplier_name}` : x.usual ? `Usually from ${name(x.usual)}` : "No supplier yet"}{x.oos && <> · <span className="error">marked as supplier out of stock</span></>}</div>
          </div>
        </section>
        {sent && <p className="warn" style={{ margin: 0 }}>{po!.supplier_name} already has this order. ListFlow does not tell them about the change, so let them know{po!.paid_at ? " and ask for your money back" : ""}.</p>}

        <section className="card">
          <h2 style={{ marginTop: 0 }}>Who to buy it from</h2>
          <table className="sw-table">
            <thead><tr><th>Supplier</th><th>Price each (£)</th><th>Their code</th></tr></thead>
            <tbody>
              {rows.map((s) => {
                const own = onProduct && s.id === x.usual;
                return (
                  <tr key={s.id}>
                    <td>
                      <label className="sw-pick">
                        <input type="radio" name="to" value={s.id} disabled={!!line && s.id === from} />
                        <span>{s.name}{s.id === from && <span className="hint"> {line ? "has it now" : "usual"}</span>}{best != null && price(s.id) === best && <span className="badge approved" style={{ marginLeft: 8 }}>Cheapest</span>}</span>
                      </label>
                    </td>
                    {own ? <><td>{gbp(x.cost) || <span className="hint">No cost</span>}</td><td>{x.code}</td></> : (
                      <>
                        <td><input name={`cost_${s.id}`} defaultValue={price(s.id)?.toFixed(2) ?? ""} inputMode="decimal" autoComplete="off" placeholder="Price" aria-label={`Price from ${s.name}`} style={{ width: 90 }} /></td>
                        <td><input name={`code_${s.id}`} defaultValue={x.offers.get(s.id)?.code ?? ""} autoComplete="off" placeholder="Code" aria-label={`Code at ${s.name}`} style={{ width: 150 }} /></td>
                      </>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="hint" style={{ marginBottom: 0 }}>Prices and codes are optional. They are remembered, so you can compare next time. <Link href="/suppliers?add=1">Add a supplier</Link></p>
        </section>

        <section className="card stack">
          <h2 style={{ margin: 0 }}>For which orders</h2>
          {it && x.usual ? (
            <>
              <label className="sw-pick"><input type="radio" name="how" value="now" defaultChecked /><span>{line ? "This purchase order only" : "Only the orders ticked below"}</span></label>
              <label className="sw-pick"><input type="radio" name="how" value="always" /><span>From now on, every order<span className="hint"> This becomes its usual supplier{onProduct && ", and the price above its cost price. Your selling prices stay"}.</span></span></label>
              {x.sizes > 0 && <label className="sw-pick sw-in"><input type="checkbox" name="sizes" value="1" /><span>Its {x.sizes} other size{x.sizes === 1 ? "" : "s"} and colours too<span className="hint"> (only with From now on)</span></span></label>}
            </>
          ) : <><input type="hidden" name="how" value={line ? "now" : "always"} /><span>{line ? "This purchase order only." : "Every order from now on. ListFlow remembers it."}</span></>}
          {!line && x.usual && <OrderTicks orders={x.orders} usual={x.usual} name={name} />}
        </section>

        <div className="row">
          <SubmitButton pending="Changing...">Change supplier</SubmitButton>
          <SubmitButton className="secondary" pending="Saving..." formAction={savePricesAction}>Only save the prices</SubmitButton>
        </div>
      </form>
    </>
  );
}

function OrderTicks({ orders, usual, name }: { orders: BuyOrder[]; usual: number; name: (id: number | null) => string }) {
  if (!orders.length) return <p className="muted" style={{ margin: 0 }}>No waiting order needs it right now, so only From now on does anything.</p>;
  return (
    <div className="sw-orders">
      {orders.map((o) => (
        <label className="sw-pick" key={o.id}>
          <input type="checkbox" name="o" value={o.id} defaultChecked />
          <span>{o.qty} x <span className="muted">order</span> {o.order_ref || orderNo(o.order_id)} <span className="hint">{day(o.order_date)}{o.supplier_id !== usual && ` · now from ${name(o.supplier_id)}`}</span></span>
        </label>
      ))}
    </div>
  );
}

/** Whole orders: everything still to buy for them, from one supplier. */
function Orders({ ids, msg, suppliers, name }: { ids: number[]; msg?: string; suppliers: { id: number; name: string }[]; name: (id: number | null) => string }) {
  const items = itemsOfOrders(ids);
  return (
    <>
      <p style={{ margin: "0 0 6px" }}><Link href="/orders">← Orders</Link></p>
      <h1 style={{ marginBottom: 12 }}>Buy {ids.length === 1 ? "this order" : `these ${ids.length} orders`} from another supplier</h1>
      {msg && <p className="warn">{msg}</p>}
      {!items.length ? <p className="card muted">Nothing is left to buy for {ids.length === 1 ? "it" : "them"}: the items are in stock or already ordered from the supplier. To move one that is ordered, open that purchase order and press Change supplier on the item.</p> : (
        <form action={switchOrdersAction} className="card stack">
          <input type="hidden" name="orders" value={ids.join(",")} />
          <label style={{ maxWidth: 340 }}>Supplier<select name="to" required defaultValue=""><option value="">Choose a supplier</option>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
          {items.map((x) => {
            const known = [...x.offers.values()].filter((o) => o.cost != null && o.supplier_id !== x.usual).map((o) => `${name(o.supplier_id)} ${gbp(o.cost)}`);
            return (
              <label className="sw-pick" key={x.item}>
                <input type="checkbox" name="item" value={x.item} defaultChecked />
                <Photo name={x.photo} />
                <span>{x.ticked.reduce((n, o) => n + o.qty, 0)} x {x.title || x.sku}<span className="hint" style={{ display: "block" }}>{[x.title && x.sku, `now from ${[...new Set(x.ticked.map((o) => name(o.supplier_id)))].join(", ")}${x.usual && x.cost != null ? ` (usual price ${gbp(x.cost)})` : ""}`, known.length && `other prices: ${known.join(", ")}`].filter(Boolean).join(" · ")}</span></span>
              </label>
            );
          })}
          <span className="hint">For {ids.length === 1 ? "this order" : "these orders"} only. Later orders still go to the usual supplier. Nothing is sent: the items move to that supplier's list, or its purchase order that is not sent yet.</span>
          <div><SubmitButton pending="Changing...">Change supplier</SubmitButton></div>
        </form>
      )}
    </>
  );
}
