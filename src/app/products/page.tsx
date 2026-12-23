import { inHand, type StockFields } from "@/lib/stockControl";
import { db } from "@/lib/db";
import Link from "next/link";
import { listProducts } from "@/lib/products";
import { liveListings } from "@/lib/productDelete";
import { ProductsTable } from "./ProductsTable";

export const dynamic = "force-dynamic";

export default async function Home({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { q } = await searchParams;
  const products = listProducts(q);
  // A product with variations shows what they hold together.
  const kidStock = new Map<number, number>();
  for (const k of db().prepare(`SELECT parent_id, stock_qty, keep_qty, supplier_oos, manual_qty FROM products WHERE parent_id IS NOT NULL`).all() as (StockFields & { parent_id: number })[])
    kidStock.set(k.parent_id, (kidStock.get(k.parent_id) ?? 0) + inHand(k));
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
        <ProductsTable
          products={products.map((p) => ({ id: p.id, sku: p.sku, title: p.title, image: p.images[0] ?? null, supplier: p.supplier_name ?? null, price: p.sell_price ?? null, stock: kidStock.get(p.id) ?? inHand(p), row: p.stock_location ?? null, status: p.status }))}
          live={liveListings(products.map((p) => p.id))}
        />
      )}
    </>
  );
}
