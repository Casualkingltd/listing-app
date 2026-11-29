import Link from "next/link";
import { db } from "@/lib/db";
import { listSuppliers } from "@/lib/products";
import { SupplierForm } from "./SupplierForm";

export const dynamic = "force-dynamic";

export default function SuppliersPage() {
  const suppliers = listSuppliers();
  const counts = Object.fromEntries(
    (db().prepare(`SELECT supplier_id, COUNT(*) n FROM products WHERE supplier_id IS NOT NULL GROUP BY supplier_id`).all() as { supplier_id: number; n: number }[]).map((r) => [r.supplier_id, r.n]),
  );
  return (
    <>
      <div className="spread">
        <h1>Suppliers</h1>
        <a className="button secondary" href="/suppliers/messages">Supplier messages</a>
      </div>
      {suppliers.length > 0 && (
        <table style={{ marginBottom: 20 }}>
          <thead><tr><th>Name</th><th>Email</th><th>Sends orders</th><th>Products</th></tr></thead>
          <tbody>
            {suppliers.map((s) => (
              <tr key={s.id}>
                <td><Link href={`/suppliers/${s.id}`}>{s.name}</Link></td>
                <td>{s.email}</td>
                <td>{s.order_mode === "instant" ? "Straight away" : s.cutoff_time ? `Daily at ${s.cutoff_time}` : "Cut-off not set"}</td>
                <td>{counts[s.id] ?? 0}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <h2>Add a supplier</h2>
      <SupplierForm />
    </>
  );
}
