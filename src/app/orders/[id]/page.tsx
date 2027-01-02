import { orderNo } from "@/lib/orderNo";
import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { readBuyer } from "@/lib/secrets";
import { audit, shown } from "@/lib/audit";
import { canSeeBuyers, NO_ACCESS } from "@/lib/buyerData";
import { requireUser } from "@/lib/users";
import { itemsFor } from "@/lib/shipping";
import { listCouriers } from "@/lib/couriers";
import { marketplaceLabel } from "@/lib/channels";
import { saveOrderAction } from "@/app/order-actions";
import { SubmitButton } from "@/components/SubmitButton";
import { OrderMenu, OrderToast } from "../OrderMenu";
import { orderGroups } from "@/lib/orderGroups";

export const dynamic = "force-dynamic";

const STATUS: Record<string, string> = { new: "Needs postage", labelling: "Labels created", shipped: "Dispatched", cancelled: "Cancelled", deleted: "Deleted" };

export default async function ManageOrder({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ msg?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  const o = db().prepare(`SELECT o.*, a.name AS account_name, a.channel AS account_channel FROM orders o LEFT JOIN accounts a ON a.id = o.account_id WHERE o.id = ?`).get(Number(id)) as
    | Record<string, string | number | null>
    | undefined;
  if (!o) notFound();
  const user = await requireUser();
  const see = canSeeBuyers(user);
  if (see) {
    readBuyer(o);
    await audit("order_viewed", user, orderNo(Number(o.id)), { request: `Open order ${orderNo(Number(o.id))}`, result: shown([{ ...o, id: Number(o.id) }]) });
  }
  const items = itemsFor([Number(id)]);
  const lines = db().prepare(`SELECT id FROM order_items WHERE order_id = ? ORDER BY id`).all(Number(id)) as { id: number }[];
  const couriers = listCouriers(true);
  const live = o.status === "new" || o.status === "labelling";
  const v = (k: string) => (o[k] == null ? "" : String(o[k]));
  const blank = [0, 1];
  return (
    <>
      <OrderToast />
      <div className="spread">
        <h1>
          Order {orderNo(Number(o.id))} <span className="muted" style={{ fontWeight: 500 }}>· {v("order_ref")}</span>
        </h1>
        <OrderMenu
          ids={[Number(id)]}
          status={o.archived_at && !live ? "archived" : String(o.status)}
          couriers={couriers.map((c) => ({ id: c.id, name: c.name }))}
          groups={orderGroups().map((g) => ({ key: g.key, label: g.label, kind: g.kind }))}
          button="Actions"
          single
        />
      </div>
      <p className="muted">
        {o.account_channel ? `${marketplaceLabel(String(o.account_channel))}: ${o.account_name}` : "Imported"} · {STATUS[String(o.status)] ?? o.status}
        {o.tracking_number ? ` · Tracking ${o.carrier ?? ""} ${o.tracking_number}` : ""}
        {o.shipping_batch_id ? ` · Batch ${o.shipping_batch_id}` : ""}
      </p>
      {sp.msg && <p className="ok">{sp.msg}</p>}
      {!live && <p className="warn">This order is {STATUS[String(o.status)]?.toLowerCase()}. You can still fix the address or contents for your records, but stock will not change.</p>}

      <form action={saveOrderAction} className="stack">
        <input type="hidden" name="id" value={String(o.id)} />
        <div className="card stack">
          <h2 style={{ marginTop: 0 }}>Customer and address</h2>
          {!see && <p className="muted">{NO_ACCESS}</p>}
          {see && <div className="grid2">
            <label>Name<input name="buyer_name" defaultValue={v("buyer_name")} /></label>
            <label>Phone<input name="phone" defaultValue={v("phone")} /></label>
            <label>Address line 1<input name="address1" defaultValue={v("address1")} /></label>
            <label>Email<input name="email" defaultValue={v("email")} /></label>
            <label>Address line 2<input name="address2" defaultValue={v("address2")} /></label>
            <label>Address line 3<input name="address3" defaultValue={v("address3")} /></label>
            <label>Town / city<input name="city" defaultValue={v("city")} /></label>
            <label>County<input name="county" defaultValue={v("county")} /></label>
            <label>Postcode<input name="postcode" defaultValue={v("postcode")} /></label>
            <label>Country code<input name="country" defaultValue={v("country") || "GB"} /></label>
          </div>}
        </div>

        <div className="card stack">
          <h2 style={{ marginTop: 0 }}>Package contents</h2>
          <p className="hint">Change quantities, swap a SKU, add or remove items.{live ? " Stock updates to match when you save, and the new stock goes to your channels within a minute." : ""}</p>
          <table>
            <thead><tr><th style={{ width: 170 }}>SKU</th><th>Item</th><th style={{ width: 90 }}>Qty</th><th style={{ width: 110 }}>Price each</th><th style={{ width: 80 }}>Remove</th></tr></thead>
            <tbody>
              {items.map((i, n) => (
                <tr key={lines[n]?.id ?? n}>
                  <td>
                    <input type="hidden" name="item_id" value={lines[n]?.id ?? ""} />
                    <input name="item_sku" defaultValue={i.sku ?? ""} />
                    {!i.product_id && i.sku && <div className="error" style={{ fontSize: 12 }}>Not in your products</div>}
                  </td>
                  <td><input name="item_title" defaultValue={i.title ?? i.product_title ?? ""} /></td>
                  <td><input name="item_qty" type="number" min={1} defaultValue={i.qty} /></td>
                  <td><input name="item_price" defaultValue={i.price ?? ""} /></td>
                  <td><input type="checkbox" name="item_remove" value={lines[n]?.id ?? ""} style={{ width: 18, height: 18 }} /></td>
                </tr>
              ))}
              {blank.map((b) => (
                <tr key={`b${b}`}>
                  <td><input type="hidden" name="item_id" value="" /><input name="item_sku" placeholder="Add SKU" /></td>
                  <td><input name="item_title" placeholder="Item name" /></td>
                  <td><input name="item_qty" type="number" min={1} defaultValue={1} /></td>
                  <td><input name="item_price" /></td>
                  <td></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="card stack">
          <h2 style={{ marginTop: 0 }}>Postage</h2>
          <div className="grid2">
            <label>
              Shipping service
              <select name="courier_id" defaultValue={o.courier_id == null ? "" : String(o.courier_id)} disabled={!live}>
                <option value="">Not planned yet</option>
                {couriers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
            <label>Order total (£)<input name="total" defaultValue={v("total")} /></label>
          </div>
          <p className="hint">Customer chose: {v("shipping_service") || "not given"}</p>
        </div>
        <div><SubmitButton pending="Saving...">Save order</SubmitButton></div>
      </form>
    </>
  );
}
