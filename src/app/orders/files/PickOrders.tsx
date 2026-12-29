"use client";
import Link from "next/link";
import { useState } from "react";
import { createOrderFileAction } from "@/app/order-file-actions";
import { SubmitButton } from "@/components/SubmitButton";

type Row = { id: number; no: string; ref: string; shop: string; sold: string; downloaded: "yes" | "part" | "no"; lines: { id: number; sku: string; title: string; qty: number; supplier: string }[] };

/** The orders that can go in a file. All are ticked to start with. */
export function PickOrders({ rows, hidden, more }: { rows: Row[]; hidden: Record<string, string>; more: number }) {
  const [on, setOn] = useState(() => new Set(rows.map((r) => r.id)));
  const all = on.size === rows.length;
  const toggle = (id: number) => {
    const s = new Set(on);
    if (!s.delete(id)) s.add(id);
    setOn(s);
  };
  const units = rows.filter((r) => on.has(r.id)).reduce((a, r) => a + r.lines.reduce((b, l) => b + l.qty, 0), 0);
  return (
    <form action={createOrderFileAction} className="stack">
      {Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      {[...on].map((id) => <input key={id} type="hidden" name="order" value={id} />)}
      <div className="spread">
        <span><b>{on.size}</b> of {rows.length} orders ticked, {units} unit{units === 1 ? "" : "s"}</span>
        <div className="row">
          <a className="button secondary" href="/print?type=orders" title="Choose the columns, the order and the grouping of the CSV file">Choose columns</a>
          {on.size > 0 ? <SubmitButton pending="Making the file...">{`Download ${on.size} order${on.size === 1 ? "" : "s"} (CSV)`}</SubmitButton> : <button type="button" disabled>Tick orders to download</button>}
        </div>
      </div>
      {more > 0 && <p className="hint">Showing the newest {rows.length}. Download these first, then the other {more} show here.</p>}
      <div className="table-scroll">
        <table>
          <thead><tr>
            <th style={{ width: 36 }}><input type="checkbox" checked={all} onChange={() => setOn(all ? new Set() : new Set(rows.map((r) => r.id)))} aria-label="Tick all orders" style={{ width: "auto" }} /></th>
            <th>Order</th><th>Shop</th><th>Sold (UK time)</th><th>Items</th><th>Supplier</th><th>Downloaded</th>
          </tr></thead>
          <tbody>
            {rows.map((o) => (
              <tr key={o.id}>
                <td><input type="checkbox" checked={on.has(o.id)} onChange={() => toggle(o.id)} aria-label={`Order ${o.no}`} style={{ width: "auto" }} /></td>
                <td><Link href={`/orders/${o.id}`}>{o.no}</Link><div className="muted">{o.ref}</div></td>
                <td>{o.shop}</td>
                <td>{o.sold}</td>
                <td>{o.lines.map((l) => <div key={l.id}>{l.qty} x <b>{l.sku}</b> <span className="muted">{l.title.slice(0, 60)}</span></div>)}</td>
                <td>{[...new Set(o.lines.map((l) => l.supplier))].join(", ")}</td>
                <td>{o.downloaded === "yes" ? <span className="badge listed">already downloaded</span> : o.downloaded === "part" ? <span className="badge">partly</span> : <span className="badge">not yet</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </form>
  );
}
