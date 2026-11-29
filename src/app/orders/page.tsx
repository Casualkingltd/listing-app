import Link from "next/link";
import { itemsFor, listOrders } from "@/lib/shipping";
import { listAccounts } from "@/lib/products";
import { marketplaceLabel } from "@/lib/channels";
import { cancelOrderAction, deleteOrderAction, importOrdersAction, setOrderCourierAction } from "@/app/workflow-actions";
import { listCouriers } from "@/lib/couriers";
import { ConfirmButton } from "@/components/ConfirmButton";
import { SubmitButton } from "@/components/SubmitButton";

export const dynamic = "force-dynamic";

const TABS = [
  ["new", "To ship"],
  ["labelling", "In shipping file"],
  ["shipped", "Shipped"],
  ["cancelled", "Cancelled"],
] as const;

export default async function OrdersPage({ searchParams }: { searchParams: Promise<{ status?: string; q?: string; msg?: string }> }) {
  const sp = await searchParams;
  const status = sp.status ?? "new";
  const orders = listOrders({ status: status === "all" ? undefined : status, q: sp.q });
  const items = itemsFor(orders.map((o) => o.id));
  const accounts = listAccounts();
  const couriers = listCouriers(true);
  return (
    <>
      <div className="spread">
        <h1>Orders</h1>
        <form className="row">
          <input type="hidden" name="status" value={status} />
          <input name="q" defaultValue={sp.q} placeholder="Order, buyer, postcode, tracking" style={{ width: 260 }} />
          <button className="secondary">Search</button>
        </form>
      </div>
      {sp.msg && <p className="warn">{sp.msg}</p>}

      <form action={importOrdersAction} className="card stack">
        <h2 style={{ marginTop: 0 }}>Import orders</h2>
        <p className="hint">
          Upload the orders file from Royal Mail Click &amp; Drop, eBay, Amazon, Etsy or any other channel (CSV). Each sale takes the item off stock.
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

      <div className="tabs">
        {TABS.map(([k, label]) => (
          <Link key={k} href={`/orders?status=${k}`} className={`button ${status === k ? "" : "secondary"}`} style={{ marginRight: 4 }}>{label}</Link>
        ))}
      </div>
      {orders.length === 0 ? (
        <p className="muted">No orders here.</p>
      ) : (
        <table>
          <thead><tr><th>Order</th><th>Date</th><th>Account</th><th>Buyer</th><th>Items</th><th>Courier / tracking</th><th></th></tr></thead>
          <tbody>
            {orders.map((o) => (
              <tr key={o.id}>
                <td>{o.order_ref}</td>
                <td>{o.order_date.slice(0, 16)}</td>
                <td>{o.account_name ? `${marketplaceLabel(o.account_channel!)}: ${o.account_name}` : <span className="muted">Mixed</span>}</td>
                <td>{o.buyer_name}<br /><span className="muted">{o.postcode}</span></td>
                <td>
                  {items.filter((i) => i.order_id === o.id).map((i, n) => (
                    <div key={n}>
                      {i.qty} x {i.product_id ? <Link href={`/products/${i.product_id}`}>{i.sku}</Link> : <span className="error" title="SKU not in your products">{i.sku || i.title}</span>}
                      {i.stock_location && <span className="muted"> ({i.stock_location})</span>}
                    </div>
                  ))}
                </td>
                <td>
                  {o.status === "new" || o.status === "labelling" ? (
                    <form action={setOrderCourierAction} className="row">
                      <input type="hidden" name="id" value={o.id} />
                      <select name="courier_id" defaultValue={o.courier_id ?? ""} style={{ width: 170 }}>
                        <option value="">Choose courier</option>
                        {couriers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                      </select>
                      <button className="secondary" style={{ padding: "6px 10px" }}>Set</button>
                    </form>
                  ) : (
                    <>{o.carrier}<br />{o.tracking_number}</>
                  )}
                </td>
                <td className="row" style={{ flexWrap: "nowrap" }}>
                  {o.status !== "cancelled" && o.status !== "shipped" && (
                    <form action={cancelOrderAction}><input type="hidden" name="id" value={o.id} /><button className="secondary" title="Cancel and put items back in stock">Cancel</button></form>
                  )}
                  <form action={deleteOrderAction}>
                    <input type="hidden" name="id" value={o.id} />
                    <input type="hidden" name="back" value={`/orders?status=${status}`} />
                    <ConfirmButton className="danger-outline" message={`Delete order ${o.order_ref}? It disappears from every list${o.status !== "shipped" && o.status !== "cancelled" ? " and its items go back into stock" : ""}.`} title="Delete this order">Delete</ConfirmButton>
                  </form>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
