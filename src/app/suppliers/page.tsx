import Link from "next/link";
import { db } from "@/lib/db";
import { listSuppliers } from "@/lib/products";
import { SupplierForm } from "./SupplierForm";
import { initials } from "@/lib/skus";

export const dynamic = "force-dynamic";

const code = (s: { short_code: string | null; name: string }) =>
  (s.short_code?.trim() || initials(s.name)).toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);

export default async function SuppliersPage({ searchParams }: { searchParams: Promise<{ q?: string; add?: string }> }) {
  const sp = await searchParams;
  const q = (sp.q ?? "").trim().toLowerCase();
  const all = listSuppliers();
  const suppliers = q
    ? all.filter((s) => [code(s), s.name, s.business_name, s.contact_name, s.email, s.phone, s.whatsapp, s.address, s.webstore_url].some((v) => (v ?? "").toLowerCase().includes(q)))
    : all;
  const counts = Object.fromEntries(
    (db().prepare(`SELECT supplier_id, COUNT(*) n FROM products WHERE supplier_id IS NOT NULL GROUP BY supplier_id`).all() as { supplier_id: number; n: number }[]).map((r) => [r.supplier_id, r.n]),
  );
  return (
    <>
      <div className="spread">
        <h1>Suppliers</h1>
        <div className="row" style={{ gap: 8 }}>
          {!sp.add && <a className="button" href="/suppliers?add=1">+ Add a supplier</a>}
          <a className="button secondary" href="/suppliers/messages">Supplier messages</a>
        </div>
      </div>
      {sp.add && (
        <div className="sup-add">
          <div className="spread"><h2 style={{ margin: 0 }}>New supplier</h2><a href="/suppliers">Cancel</a></div>
          <SupplierForm />
        </div>
      )}
      <form className="sup-search" method="get">
        <input name="q" defaultValue={q} placeholder="Search suppliers…" />
        <button type="submit" className="secondary">Search</button>
        {q && <a href="/suppliers">Clear</a>}
        <span className="hint">{suppliers.length} of {all.length} suppliers</span>
      </form>
      {suppliers.length > 0 ? (
        <div className="sup-wrap">
          <table className="sup-table">
            <thead>
              <tr><th>Code</th><th>Supplier</th><th>Contact person</th><th>Phone</th><th>WhatsApp</th><th>Email</th><th>Address</th><th>Website</th><th>Sends orders</th><th>Products</th></tr>
            </thead>
            <tbody>
              {suppliers.map((s) => (
                <tr key={s.id}>
                  <td><span className="sup-code" title={s.short_code ? "Shop code" : "No code saved: initials used"}>{code(s)}</span></td>
                  <td><Link href={`/suppliers/${s.id}`}><strong>{s.name}</strong></Link>{s.business_name && <div className="hint">{s.business_name}</div>}</td>
                  <td>{s.contact_name || <span className="muted">-</span>}</td>
                  <td>{s.phone ? <a href={`tel:${s.phone.replace(/\s/g, "")}`}>{s.phone}</a> : <span className="muted">-</span>}</td>
                  <td>{s.whatsapp ? <a href={`https://wa.me/${s.whatsapp.replace(/[^0-9]/g, "")}`} target="_blank" rel="noreferrer">{s.whatsapp}</a> : <span className="muted">-</span>}</td>
                  <td>{s.email ? <a href={`mailto:${s.email}`}>{s.email}</a> : <span className="muted">-</span>}</td>
                  <td className="sup-addr">{s.address || <span className="muted">-</span>}</td>
                  <td>{s.webstore_url ? <a href={s.webstore_url} target="_blank" rel="noreferrer">Open</a> : <span className="muted">-</span>}</td>
                  <td>{s.order_mode === "instant" ? "Straight away" : s.cutoff_time ? `Daily at ${s.cutoff_time}` : "Cut-off not set"}<br /><span className="hint">by {({ whatsapp: "WhatsApp", both: "email + WhatsApp", webstore: "their website" } as Record<string, string>)[s.send_via] ?? "email"}</span></td>
                  <td>{counts[s.id] ?? 0}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="hint">{q ? "No suppliers match that search." : "No suppliers yet. Use + Add a supplier."}</p>
      )}
    </>
  );
}
