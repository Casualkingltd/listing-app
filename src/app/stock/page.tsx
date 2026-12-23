import Link from "next/link";
import { db } from "@/lib/db";
import { listAccounts } from "@/lib/products";
import { marketplaceLabel } from "@/lib/channels";
import { getSettings } from "@/lib/settings";
import { defaultQty, listedQty, openAlerts, soldInDays, speedLevel } from "@/lib/stockControl";
import { dismissAlertAction, keepAllAction, saveStockRowAction } from "@/app/workflow-actions";

export const dynamic = "force-dynamic";

type Row = {
  id: number; sku: string; title: string | null; variant: string | null; parent_id: number | null; parent_title: string | null; parent_sku: string | null;
  stock_qty: number; keep_qty: number | null; keep_fixed: number; supplier_oos: number; manual_qty: number | null;
  stock_location: string | null; supplier_name: string | null; on_order: number;
};

const SHOW = [
  ["all", "Everything"],
  ["order", "To order"],
  ["oos", "Supplier out of stock"],
  ["fast", "Selling fast"],
  ["off", "Not topped up"],
] as const;

/** Inventory: every SKU that sells (products and each variation) in one table. */
export default async function StockPage({ searchParams }: { searchParams: Promise<{ q?: string; sort?: string; show?: string; msg?: string }> }) {
  const { q, sort, show = "all", msg } = await searchParams;
  const like = `%${q ?? ""}%`;
  const order =
    sort === "sku" ? "COALESCE(pp.sku, p.sku), p.sku" : sort === "supplier" ? "s.name, p.sku" : sort === "stock" ? "p.stock_qty, p.sku" : sort === "row" ? "COALESCE(p.stock_location, 'zzz'), p.sku" : "COALESCE(pp.sku, p.sku), p.id";
  const rows = db()
    .prepare(
      `SELECT p.id, p.sku, p.title, p.variant, p.parent_id, pp.title AS parent_title, pp.sku AS parent_sku, p.stock_qty, p.keep_qty, p.keep_fixed, p.supplier_oos, p.manual_qty,
         p.stock_location, s.name AS supplier_name,
         COALESCE((SELECT SUM(l.qty - l.received_qty) FROM po_lines l JOIN purchase_orders po ON po.id = l.po_id WHERE l.product_id = p.id AND po.status = 'open'), 0) AS on_order
       FROM products p LEFT JOIN products pp ON pp.id = p.parent_id LEFT JOIN suppliers s ON s.id = p.supplier_id
       WHERE NOT EXISTS (SELECT 1 FROM products c WHERE c.parent_id = p.id)
         AND (p.sku LIKE @q OR p.title LIKE @q OR pp.title LIKE @q OR pp.sku LIKE @q OR p.stock_location LIKE @q OR s.name LIKE @q)
       ORDER BY ${order}`,
    )
    .all({ q: like }) as Row[];
  const s = getSettings();
  const sold7 = soldInDays(7);
  const sold14 = soldInDays(14);
  const level = (r: Row) => (r.keep_qty && r.keep_qty > 0 ? r.keep_qty : 0);
  const toOrder = (r: Row) => (r.supplier_oos ? 0 : Math.max(0, level(r) - r.stock_qty - r.on_order));
  const fast = (r: Row) => level(r) > 0 && (sold7.get(r.id) ?? 0) >= Math.max(3, Math.ceil(level(r) / 2));
  const shown = rows.filter((r) =>
    show === "order" ? toOrder(r) > 0 : show === "oos" ? !!r.supplier_oos : show === "fast" ? fast(r) : show === "off" ? !level(r) && !r.supplier_oos : true,
  );
  const alerts = openAlerts(30);
  const accounts = listAccounts(true);
  const offCount = rows.filter((r) => !level(r) && !r.supplier_oos).length;
  const auto = s.stock_auto === "1";
  const here = `/stock?${new URLSearchParams({ ...(q ? { q } : {}), ...(sort ? { sort } : {}), ...(show !== "all" ? { show } : {}) })}`;
  const name = (r: Row) => {
    const opts = r.variant ? Object.values(JSON.parse(r.variant) as Record<string, string>).filter(Boolean).join(" / ") : "";
    return r.parent_id ? `${r.parent_title ?? r.parent_sku ?? ""}${opts ? ` (${opts})` : ""}` : r.title ?? "";
  };
  return (
    <>
      <div className="spread">
        <h1>Stock</h1>
        <form className="row">
          <input name="q" defaultValue={q} placeholder="SKU, title, row, supplier" />
          <select name="show" defaultValue={show} style={{ width: 190 }}>
            {SHOW.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          <select name="sort" defaultValue={sort ?? "product"} style={{ width: 170 }}>
            <option value="product">Sort by product</option>
            <option value="row">Sort by row</option>
            <option value="sku">Sort by SKU</option>
            <option value="supplier">Sort by supplier</option>
            <option value="stock">Lowest stock first</option>
          </select>
          <button className="secondary">Show</button>
          <Link className="button secondary" href={`/print?type=stock&group=${sort === "supplier" ? "supplier" : "row"}`}>Print</Link>
        </form>
      </div>
      {msg && <p className="ok">{msg}</p>}
      <p className="muted" style={{ marginTop: 0 }}>
        Every product and variation in one place. <strong>Keep listed at</strong>: channels never show less than this, and every sale goes on the supplier&apos;s
        next purchase order to bring it back (with more in hand, nothing is ordered until it drops below). <strong>Supplier out of stock</strong>: channels show the
        number you choose (0 or a few you still have), it counts down as it sells, and nothing is ordered.{" "}
        Every SKU is kept at {defaultQty(s)} until you change it; empty the box to turn it off.{" "}
        {auto ? <>Levels follow sales speed once a day. </> : null}
        <Link href="/settings/misc#stock-control">Stock control settings</Link>
      </p>

      {alerts.length > 0 && (
        <div className="card stack" id="alerts">
          <div className="spread">
            <h2 style={{ margin: 0 }}>Alerts</h2>
            <form action={dismissAlertAction}><input type="hidden" name="id" value="all" /><button className="linklike">Clear all</button></form>
          </div>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {alerts.map((a) => (
              <li key={a.id} className={a.kind === "oversold" ? "error" : ""}>
                <span className="muted">{a.created_at.slice(5, 16)}</span>{" "}
                {a.product_id ? <Link href={`/products/${a.parent_id ?? a.product_id}`}>{a.message}</Link> : a.message}{" "}
                <form action={dismissAlertAction} style={{ display: "inline" }}><input type="hidden" name="id" value={a.id} /><button className="linklike" title="Clear">×</button></form>
              </li>
            ))}
          </ul>
        </div>
      )}

      {offCount > 0 && (
        <form action={keepAllAction} className="card row">
          <span>{offCount} SKU(s) are not topped up (turned off).</span>
          <label className="row" style={{ flexDirection: "row" }}>Keep them all listed at<input name="level" inputMode="numeric" defaultValue={defaultQty(s)} style={{ width: 70 }} /></label>
          <button className="secondary">Turn on</button>
          <span className="hint">Counts the level as stock already there, so only sales from now on are ordered.</span>
        </form>
      )}

      <div className="table-scroll">
        <table className="stock-table">
          <thead>
            <tr>
              <th>SKU</th><th>Product</th><th>Supplier</th><th>In hand</th><th>On channels</th><th>Sold 7 days</th><th>On order</th><th>To order</th>
              <th>Keep listed at</th><th>Supplier out of stock</th><th>Row, count or adjust</th><th></th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => {
              const f = `s${r.id}`;
              const sold = sold7.get(r.id) ?? 0;
              const suggest = auto ? speedLevel(sold14.get(r.id) ?? 0, s) : null;
              return (
                <tr key={r.id} className={r.supplier_oos ? "muted-row" : ""}>
                  <td style={{ whiteSpace: "nowrap" }}><Link href={`/products/${r.parent_id ?? r.id}`}>{r.sku}</Link></td>
                  <td>{name(r)}</td>
                  <td>{r.supplier_name}</td>
                  <td className={r.stock_qty < 0 ? "error" : ""}><strong>{r.stock_qty}</strong></td>
                  <td>
                    <strong>{listedQty(r)}</strong>
                    {r.supplier_oos ? <span className="badge error" style={{ marginLeft: 4 }}>paused</span> : level(r) ? null : <span className="badge draft" style={{ marginLeft: 4 }}>not topped up</span>}
                  </td>
                  <td>{sold || ""}{fast(r) && <span className="badge listed" style={{ marginLeft: 4 }}>fast</span>}</td>
                  <td>{r.on_order || ""}</td>
                  <td>{toOrder(r) ? <strong>{toOrder(r)}</strong> : ""}</td>
                  <td>
                    <input form={f} name="keep_qty" inputMode="numeric" defaultValue={level(r) || ""} placeholder="off" style={{ width: 60 }} />
                    <input form={f} type="hidden" name="has_fixed" value="1" />
                    {auto && (
                      <label className="hint" style={{ display: "block", fontWeight: 400 }} title={suggest != null ? `Sales speed suggests ${suggest}` : undefined}>
                        <input form={f} type="checkbox" name="keep_fixed" defaultChecked={!!r.keep_fixed} style={{ width: "auto" }} /> fixed
                      </label>
                    )}
                    {!auto && r.keep_fixed ? <input form={f} type="hidden" name="keep_fixed" value="on" /> : null}
                  </td>
                  <td>
                    <input form={f} type="hidden" name="has_oos" value="1" />
                    <label className="row" style={{ flexDirection: "row", fontWeight: 400, gap: 4 }}>
                      <input form={f} type="checkbox" name="supplier_oos" defaultChecked={!!r.supplier_oos} style={{ width: "auto" }} title="Supplier out of stock" />
                      out, show <input form={f} name="show_qty" inputMode="numeric" defaultValue={r.manual_qty ?? 0} style={{ width: 50 }} />
                    </label>
                  </td>
                  <td>
                    <div className="row" style={{ flexWrap: "nowrap" }}>
                      <input form={f} name="stock_location" defaultValue={r.stock_location ?? ""} placeholder="Row" style={{ width: 80 }} />
                      <select form={f} name="mode" defaultValue="add" style={{ width: 120 }}>
                        <option value="add">Add/remove</option>
                        <option value="set">Set count to</option>
                      </select>
                      <input form={f} name="qty" inputMode="numeric" placeholder="e.g. 5 or -2" style={{ width: 90 }} />
                    </div>
                  </td>
                  <td>
                    <form id={f} action={saveStockRowAction}>
                      <input type="hidden" name="id" value={r.id} />
                      <input type="hidden" name="back" value={here} />
                      <button className="secondary">Save</button>
                    </form>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {shown.length === 0 && <p className="muted">Nothing here.</p>}

      <h2>Stock files for your accounts</h2>
      <p className="muted">Until an account is connected directly, upload this file to it to update quantities. It has the quantity shown on channels above.</p>
      <div className="row">
        {accounts.map((a) => (
          <a key={a.id} className="button secondary" href={`/stock/export?account=${a.id}`}>{marketplaceLabel(a.channel)}: {a.name}</a>
        ))}
        <a className="button secondary" href="/stock/export">All SKUs</a>
      </div>
    </>
  );
}
