import Link from "next/link";
import { allShortfalls, listPOs } from "@/lib/purchasing";
import { getSettings } from "@/lib/settings";
import { emailConfigured } from "@/lib/email";
import { createAllPOsAction, createPOAction } from "@/app/workflow-actions";
import { SubmitButton } from "@/components/SubmitButton";
import { Queues } from "./Queues";

export const dynamic = "force-dynamic";

export default async function PurchasingPage({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  const { msg } = await searchParams;
  const groups = allShortfalls();
  const needed = groups.filter((g) => g.lines.length);
  const pos = listPOs();
  const s = getSettings();
  return (
    <>
      <div className="spread">
        <h1>Purchase orders</h1>
        <Link className="button secondary" href="/print?type=shortfall&group=supplier">Print what to order</Link>
      </div>
      {msg && <p className="warn">{msg}</p>}
      <p className="muted">
        {s.po_auto_send === "1"
          ? "Automatic: at each supplier's cut-off time, the app creates the purchase order for what you have sold beyond your stock and emails it."
          : "Automatic sending is off. Turn it on in Settings → Miscellaneous, or create and send the orders here."}
        {!emailConfigured() && " Email is not set up yet, so orders are created but not emailed."}
      </p>

      <h2>Ready to send</h2>
      <Queues />

      <h2>To order now</h2>
      {needed.length === 0 ? (
        <p className="muted">Nothing to order. Every sold item is covered by stock or an open purchase order.</p>
      ) : (
        <>
          {needed.map(({ supplier, lines }) => (
            <div className="card" key={supplier.id}>
              <div className="spread">
                <h3 style={{ margin: 0 }}>
                  {supplier.name} <span className="muted">cut-off {supplier.cutoff_time || "not set"}</span>
                </h3>
                <form action={createPOAction} className="row">
                  <input type="hidden" name="supplier_id" value={supplier.id} />
                  <button className="secondary" name="send" value="0">Create PO</button>
                  <SubmitButton pending="Sending...">{supplier.send_via === "whatsapp" || supplier.send_via === "webstore" ? "Create and get ready" : "Create and send"}</SubmitButton>
                  <input type="hidden" name="send" value="1" />
                </form>
              </div>
              <table style={{ marginTop: 8 }}>
                <thead><tr><th>SKU</th><th>Supplier code</th><th>Title</th><th>Row</th><th>In hand</th><th>On order</th><th>To order</th></tr></thead>
                <tbody>
                  {lines.map((l) => (
                    <tr key={l.product_id}>
                      <td>{l.sku}</td><td>{l.supplier_sku}</td><td>{l.title}</td><td>{l.stock_location}</td>
                      <td className="error">{l.stock_qty}</td><td>{l.on_order || ""}</td><td><strong>{l.need}</strong></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
          <form action={createAllPOsAction} className="row">
            <input type="hidden" name="send" value="1" />
            <SubmitButton pending="Creating and sending...">Create all (email ones are sent)</SubmitButton>
          </form>
        </>
      )}

      <h2>Recent purchase orders</h2>
      {pos.length === 0 ? <p className="muted">None yet.</p> : (
        <table>
          <thead><tr><th>PO</th><th>Supplier</th><th>Created</th><th>Lines</th><th>Units</th><th>Collect / deliver</th><th>Sent</th><th>Status</th></tr></thead>
          <tbody>
            {pos.map((p) => (
              <tr key={p.id}>
                <td><Link href={`/purchasing/${p.id}`}>{p.po_number}</Link></td>
                <td>{p.supplier_name}</td>
                <td>{p.created_at.slice(0, 16)}</td>
                <td>{p.line_count}</td>
                <td>{p.units}</td>
                <td>{p.fulfilment === "delivery" ? "Delivery" : "Collection"}</td>
                <td>
                  {p.email_status === "sent" && <span className="badge listed">email</span>} {p.whatsapp_sent_at && <span className="badge listed">WhatsApp</span>} {p.paid_at && <span className="badge listed">paid online</span>}
                  {p.email_status === "failed" && <span className="badge error">email failed</span>}
                  {p.email_status !== "sent" && !p.whatsapp_sent_at && !p.paid_at && p.email_status !== "failed" && <span className="badge">not yet</span>}
                </td>
                <td>{p.status}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
