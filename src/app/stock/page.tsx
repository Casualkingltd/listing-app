import Link from "next/link";
import { db } from "@/lib/db";
import { listAccounts } from "@/lib/products";
import { marketplaceLabel } from "@/lib/channels";
import { adjustStockAction } from "@/app/workflow-actions";

export const dynamic = "force-dynamic";

type Row = { id: number; sku: string; title: string | null; stock_qty: number; stock_location: string | null; supplier_name: string | null; on_order: number };

export default async function StockPage({ searchParams }: { searchParams: Promise<{ q?: string; sort?: string }> }) {
  const { q, sort } = await searchParams;
  const like = `%${q ?? ""}%`;
  const order = sort === "sku" ? "p.sku" : sort === "supplier" ? "s.name, p.sku" : sort === "stock" ? "p.stock_qty, p.sku" : "COALESCE(p.stock_location, 'zzz'), p.sku";
  const rows = db()
    .prepare(
      `SELECT p.id, p.sku, p.title, p.stock_qty, p.stock_location, s.name AS supplier_name,
         COALESCE((SELECT SUM(l.qty - l.received_qty) FROM po_lines l JOIN purchase_orders po ON po.id = l.po_id WHERE l.product_id = p.id AND po.status = 'open'), 0) AS on_order
       FROM products p LEFT JOIN suppliers s ON s.id = p.supplier_id
       WHERE p.sku LIKE ? OR p.title LIKE ? OR p.stock_location LIKE ? OR s.name LIKE ?
       ORDER BY ${order}`,
    )
    .all(like, like, like, like) as Row[];
  const accounts = listAccounts(true);
  return (
    <>
      <div className="spread">
        <h1>Stock</h1>
        <form className="row">
          <input name="q" defaultValue={q} placeholder="SKU, title, row, supplier" />
          <select name="sort" defaultValue={sort ?? "row"} style={{ width: 160 }}>
            <option value="row">Sort by row</option>
            <option value="sku">Sort by SKU</option>
            <option value="supplier">Sort by supplier</option>
            <option value="stock">Lowest stock first</option>
          </select>
          <button className="secondary">Show</button>
          <Link className="button secondary" href={`/print?type=stock&group=${sort === "supplier" ? "supplier" : "row"}`}>Print</Link>
        </form>
      </div>
      <p className="muted">
        Stock in hand goes down with every order and up when you book in a purchase order. Below zero means sold but not yet bought; that shortfall goes on the next purchase order.
      </p>
      <table>
        <thead><tr><th>SKU</th><th>Title</th><th>Supplier</th><th>In hand</th><th>On order</th><th>Row, count or adjust</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td><Link href={`/products/${r.id}`}>{r.sku}</Link></td>
              <td>{r.title}</td>
              <td>{r.supplier_name}</td>
              <td className={r.stock_qty < 0 ? "error" : ""}><strong>{r.stock_qty}</strong></td>
              <td>{r.on_order || ""}</td>
              <td>
                <form action={adjustStockAction} className="row">
                  <input type="hidden" name="id" value={r.id} />
                  <input name="stock_location" defaultValue={r.stock_location ?? ""} placeholder="Row" style={{ width: 90 }} />
                  <select name="mode" defaultValue="add" style={{ width: 140 }}>
                    <option value="add">Add/remove</option>
                    <option value="set">Set count to</option>
                  </select>
                  <input name="qty" inputMode="numeric" placeholder="e.g. 10 or -2" style={{ width: 110 }} />
                  <button className="secondary">Save</button>
                </form>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <h2>Stock files for your accounts</h2>
      <p className="muted">Until an account is connected directly, upload this file to it to update quantities. Negative stock is sent as 0.</p>
      <div className="row">
        {accounts.map((a) => (
          <a key={a.id} className="button secondary" href={`/stock/export?account=${a.id}`}>{marketplaceLabel(a.channel)}: {a.name}</a>
        ))}
        <a className="button secondary" href="/stock/export">All SKUs</a>
      </div>
    </>
  );
}
