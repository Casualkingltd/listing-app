import Link from "next/link";
import { listProducts } from "@/lib/products";

export const dynamic = "force-dynamic";

export default async function Home({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { q } = await searchParams;
  const products = listProducts(q);
  return (
    <>
      <div className="spread">
        <h1>Products</h1>
        <div className="row">
          <form className="row">
            <input name="q" defaultValue={q} placeholder="Search SKU, title, supplier or row" style={{ width: 260 }} />
            <button className="secondary" type="submit">Search</button>
          </form>
          <Link className="button" href="/products/new">Add product</Link>
        </div>
      </div>
      {products.length === 0 ? (
        <div className="card">
          <p>No products yet. <Link href="/products/new">Add your first product</Link>: upload photos, paste a supplier link or a saved page, add your notes, and the AI writes the listings.</p>
        </div>
      ) : (
        <table>
          <thead>
            <tr><th></th><th>SKU</th><th>Title</th><th>Supplier</th><th>Price</th><th>Stock</th><th>Row</th><th>Status</th></tr>
          </thead>
          <tbody>
            {products.map((p) => (
              <tr key={p.id}>
                <td>{p.images[0] ? <img className="thumb" src={`/files/${p.images[0]}`} alt="" /> : <div className="thumb" />}</td>
                <td><Link href={`/products/${p.id}`}>{p.sku}</Link></td>
                <td>{p.title || <span className="muted">Untitled</span>}</td>
                <td>{p.supplier_name || <span className="muted">None</span>}</td>
                <td>{p.sell_price != null ? `£${p.sell_price.toFixed(2)}` : ""}</td>
                <td>{p.stock_qty}</td>
                <td>{p.stock_location}</td>
                <td><span className={`badge ${p.status}`}>{p.status}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
