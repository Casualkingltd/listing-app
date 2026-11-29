import Link from "next/link";
import { notFound } from "next/navigation";
import { getPO } from "@/lib/purchasing";
import { cancelPOAction, emailPOAction, receivePOAction } from "@/app/workflow-actions";
import { SubmitButton } from "@/components/SubmitButton";

export const dynamic = "force-dynamic";

export default async function POPage({ params }: { params: Promise<{ id: string }> }) {
  const po = getPO(Number((await params).id));
  if (!po) notFound();
  const open = po.status === "open";
  return (
    <>
      <div className="spread">
        <h1>{po.po_number}</h1>
        <div className="row">
          <a className="button secondary" href={`/purchasing/${po.id}/csv`}>Download CSV</a>
          <Link className="button secondary" href={`/print?type=po&po=${po.id}`}>Print</Link>
        </div>
      </div>
      <p>
        Supplier: <Link href={`/suppliers/${po.supplier_id}`}>{po.supplier_name}</Link> ({po.supplier_email || "no email"}) · Created {po.created_at.slice(0, 16)} · Status: <strong>{po.status}</strong>
      </p>
      <p>
        Email: <span className={`badge ${po.email_status === "sent" ? "listed" : po.email_status === "failed" ? "error" : ""}`}>{po.email_status.replace("_", " ")}</span>
        {po.sent_at && <span className="muted"> {po.sent_at.slice(0, 16)}</span>}
        {po.email_error && <span className="error"> {po.email_error}</span>}
      </p>
      {open && (
        <form action={emailPOAction} style={{ marginBottom: 16 }}>
          <input type="hidden" name="id" value={po.id} />
          <SubmitButton className="secondary" pending="Sending...">{po.email_status === "sent" ? "Email again" : "Email to supplier"}</SubmitButton>
        </form>
      )}
      <form action={receivePOAction} className="card stack">
        <input type="hidden" name="id" value={po.id} />
        <table>
          <thead><tr><th>SKU</th><th>Supplier code</th><th>Title</th><th>Row</th><th>Ordered</th><th>Received</th>{open && <th>Book in now</th>}</tr></thead>
          <tbody>
            {po.lines.map((l) => (
              <tr key={l.id}>
                <td>{l.sku}</td><td>{l.supplier_sku}</td><td>{l.title}</td><td>{l.stock_location}</td><td>{l.qty}</td><td>{l.received_qty}</td>
                {open && <td><input name={`recv_${l.id}`} type="number" min={0} max={l.qty - l.received_qty} defaultValue={l.qty - l.received_qty} style={{ width: 90 }} /></td>}
              </tr>
            ))}
          </tbody>
        </table>
        {open && (
          <div className="row">
            <SubmitButton pending="Booking in...">Book goods in (adds to stock)</SubmitButton>
            <button className="secondary" formAction={cancelPOAction}>Cancel PO</button>
          </div>
        )}
      </form>
    </>
  );
}
