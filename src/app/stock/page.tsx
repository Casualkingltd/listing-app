import { Fragment } from "react";
import Link from "next/link";
import { db } from "@/lib/db";
import { listAccounts } from "@/lib/products";
import { marketplaceLabel } from "@/lib/channels";
import { getSettings } from "@/lib/settings";
import { defaultQty, inHand, listedQty, openAlerts, soldInDays, speedLevel } from "@/lib/stockControl";
import { StockModeFields } from "@/components/StockModeFields";
import { CostPicker, PickBox } from "./CostPicker";
import { dismissAlertAction, saveStockRowAction } from "@/app/workflow-actions";

export const dynamic = "force-dynamic";

type Row = {
  id: number; sku: string; title: string | null; variant: string | null; parent_id: number | null; parent_title: string | null; parent_sku: string | null;
  stock_qty: number; keep_qty: number | null; keep_min: number | null; keep_fixed: number; supplier_oos: number; manual_qty: number | null;
  stock_location: string | null; supplier_name: string | null; on_order: number; cost: number | null;
};

const SHOW = [
  ["all", "Everything"],
  ["order", "To order"],
  ["nocost", "No cost price"],
  ["oos", "Supplier out of stock"],
  ["fast", "Selling fast"],
  ["own", "I have stock"],
  ["pickup", "Pick up from supplier"],
] as const;

/** Inventory: every SKU that sells (products and each variation) in one table. */
export default async function StockPage({ searchParams }: { searchParams: Promise<{ q?: string; sort?: string; show?: string; msg?: string }> }) {
  const { q, sort, show = "all", msg } = await searchParams;
  const like = `%${q ?? ""}%`;
  const order =
    sort === "sku" ? "COALESCE(pp.sku, p.sku), p.sku" : sort === "supplier" ? "s.name, p.sku" : sort === "stock" ? "p.stock_qty, p.sku" : sort === "row" ? "COALESCE(p.stock_location, 'zzz'), p.sku" : "COALESCE(pp.sku, p.sku), p.id";
  const rows = db()
    .prepare(
      `SELECT p.id, p.sku, p.title, p.variant, p.parent_id, pp.title AS parent_title, pp.sku AS parent_sku, p.stock_qty, p.keep_qty, p.keep_min, p.keep_fixed, p.supplier_oos, p.manual_qty,
         p.stock_location, s.name AS supplier_name, COALESCE(p.cost_price, pp.cost_price) AS cost,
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
    show === "order" ? toOrder(r) > 0 : show === "nocost" ? r.cost == null : show === "oos" ? !!r.supplier_oos : show === "fast" ? fast(r) : show === "own" ? !level(r) : show === "pickup" ? level(r) > 0 : true,
  );
  // Variations listed under each other get a line for their parent SKU, which ticks them all.
  const byParent = sort !== "supplier" && sort !== "stock" && sort !== "row";
  const family = new Map<number, number[]>();
  if (byParent) for (const r of shown) if (r.parent_id) family.set(r.parent_id, [...(family.get(r.parent_id) ?? []), r.id]);
  // SKUs still waiting for a supplier cost: marked in the table, counted at the top and on their parent SKU.
  const noCost = rows.filter((r) => r.cost == null);
  const noCostOf = (parent: number | null) => noCost.filter((r) => r.parent_id === parent).length;
  const alerts = openAlerts(30);
  const accounts = listAccounts(true);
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
        Each SKU has its own setting. <strong>I have stock</strong>: channels show your exact count, going down as it sells.{" "}
        <strong>Pick up from supplier</strong>: channels never show less than the minimum ({defaultQty(s)} unless you change it){auto ? ", more when it sells fast," : ""} and
        every piece sold goes on the supplier&apos;s next purchase order (To order). <strong>Supplier out of stock</strong>: tick it and channels show the number you choose
        (0 or a few you still have), it counts down as it sells, and nothing is ordered.{" "}
        Click a shortened product name to read all of it.{" "}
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

      {noCost.length > 0 && (
        <p className="need-cost-note">
          <span><strong>{noCost.length} SKU{noCost.length === 1 ? " needs" : "s need"} a supplier cost price.</strong> {show === "nocost" ? "Tick them below and type what you pay." : "Marked in yellow below. Profit cannot be worked out until you add it."}</span>
          {show === "nocost"
            ? <Link href={`/stock?${new URLSearchParams({ ...(q ? { q } : {}), ...(sort ? { sort } : {}) })}`}>Show every SKU</Link>
            : <Link href={`/stock?${new URLSearchParams({ ...(q ? { q } : {}), ...(sort ? { sort } : {}), show: "nocost" })}`}>Show only these</Link>}
        </p>
      )}
      <CostPicker ids={shown.map((r) => r.id)}>
      <div className="table-scroll">
        <table className="stock-table">
          <thead>
            <tr>
              <th style={{ width: 28 }}><PickBox ids={shown.map((r) => r.id)} label="Select all" /></th>
              <th>SKU</th><th>Product</th><th>Supplier</th><th title="What you pay the supplier">Cost</th><th>In hand</th><th>On channels</th><th>Sold 7 days</th><th>On order</th><th>To order</th>
              <th>Stock setting</th><th>Supplier out of stock</th><th>Row, count or adjust</th><th className="save-col"></th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r, i) => {
              const f = `s${r.id}`;
              const sold = sold7.get(r.id) ?? 0;
              const suggest = auto ? speedLevel(sold14.get(r.id) ?? 0, s, r.keep_min) : null;
              const kids = r.parent_id && r.parent_id !== shown[i - 1]?.parent_id ? family.get(r.parent_id) : undefined;
              return (
                <Fragment key={r.id}>
                {kids && (
                  <tr className="parent-row">
                    <td><PickBox ids={kids} label={`Select all of ${r.parent_sku}`} /></td>
                    <td colSpan={13}><Link href={`/products/${r.parent_id}`}>{r.parent_sku}</Link> <span className="muted">{r.parent_title} ({kids.length} SKU{kids.length === 1 ? "" : "s"})</span>{noCostOf(r.parent_id) > 0 && <span className="badge need-cost" style={{ marginLeft: 8 }}>{noCostOf(r.parent_id)} SKU{noCostOf(r.parent_id) === 1 ? " needs" : "s need"} a cost</span>}</td>
                  </tr>
                )}
                <tr className={r.cost == null ? "need-cost-row" : r.supplier_oos ? "muted-row" : ""}>
                  <td><PickBox ids={[r.id]} label={`Select ${r.sku}`} /></td>
                  <td style={{ whiteSpace: "nowrap" }}><Link href={`/products/${r.parent_id ?? r.id}`}>{r.sku}</Link></td>
                  <td><div className="one-line" tabIndex={0} title={name(r)}>{name(r)}</div></td>
                  <td><div className="one-line sup" tabIndex={0} title={r.supplier_name ?? undefined}>{r.supplier_name}</div></td>
                  <td style={{ whiteSpace: "nowrap" }}>{r.cost != null ? `£${r.cost.toFixed(2)}` : <span className="badge need-cost">Add cost</span>}</td>
                  <td className={r.stock_qty < 0 ? "error" : ""}><strong>{inHand(r)}</strong></td>
                  <td>
                    <strong>{listedQty(r)}</strong>
                    {r.supplier_oos ? <span className="badge error" style={{ marginLeft: 4 }}>paused</span> : null}
                  </td>
                  <td>{sold}{fast(r) && <span className="badge listed" style={{ marginLeft: 4 }}>fast</span>}</td>
                  <td>{r.on_order || ""}</td>
                  <td>{toOrder(r) ? <strong>{toOrder(r)}</strong> : ""}</td>
                  <td>
                    <div className="stock-line">
                    <StockModeFields key={`${level(r)}-${r.keep_min}-${r.stock_qty}`} form={f} pickup={level(r) > 0} count={r.stock_qty} min={r.keep_min || level(r)} level={level(r)} defaultMin={defaultQty(s) || 10} />
                    <input form={f} type="hidden" name="has_fixed" value="1" />
                    {auto && level(r) > 0 && (
                      <label className="hint" style={{ fontWeight: 400 }} title={suggest != null ? `Sales speed suggests ${suggest}` : undefined}>
                        <input form={f} type="checkbox" name="keep_fixed" defaultChecked={!!r.keep_fixed} style={{ width: "auto" }} /> do not raise
                      </label>
                    )}
                    {!(auto && level(r) > 0) && r.keep_fixed ? <input form={f} type="hidden" name="keep_fixed" value="on" /> : null}
                    </div>
                  </td>
                  <td>
                    <input form={f} type="hidden" name="has_oos" value="1" />
                    <label className="row" style={{ flexDirection: "row", flexWrap: "nowrap", whiteSpace: "nowrap", fontWeight: 400, gap: 4 }}>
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
                  <td className="save-col">
                    <form id={f} action={saveStockRowAction}>
                      <input type="hidden" name="id" value={r.id} />
                      <input type="hidden" name="back" value={here} />
                      <button className="secondary">Save</button>
                    </form>
                  </td>
                </tr>
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      </CostPicker>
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
