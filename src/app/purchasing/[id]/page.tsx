import { BasketButtons } from "../BasketButtons";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getPO, getTemplate, listTemplates, renderTemplate, supplierTemplate, waLink, waNumber, whatsappText } from "@/lib/purchasing";
import { OpenAndMark } from "@/components/OpenAndMark";
import { db } from "@/lib/db";
import { cancelPOAction, emailPOAction, markPOAction, receivePOAction, sendBothPOAction } from "@/app/workflow-actions";
import { SubmitButton } from "@/components/SubmitButton";

export const dynamic = "force-dynamic";

export default async function POPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tpl?: string }> }) {
  const po = getPO(Number((await params).id));
  if (!po) notFound();
  const { tpl } = await searchParams;
  const open = po.status === "open";
  const templates = listTemplates();
  const chosen = getTemplate(Number(tpl)) ?? supplierTemplate(po.supplier_id);
  const contact = (db().prepare(`SELECT contact_name FROM suppliers WHERE id = ?`).get(po.supplier_id) as { contact_name: string | null } | undefined)?.contact_name;
  const message = tpl || !po.message ? renderTemplate(chosen?.body ?? "", po, contact) : po.message;
  const subject = renderTemplate(chosen?.subject ?? "Purchase order {po_number}", po, contact);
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
        <div className="card row">
          <form action={markPOAction} className="row">
            <input type="hidden" name="id" value={po.id} />
            <input type="hidden" name="what" value="fulfilment" />
            <select name="value" defaultValue={po.fulfilment} style={{ width: 200 }}>
              <option value="collection">I will collect</option>
              <option value="delivery">Supplier delivers</option>
            </select>
            <button className="secondary">Change</button>
          </form>
          <form action={markPOAction}>
            <input type="hidden" name="id" value={po.id} />
            <input type="hidden" name="what" value="whatsapp" />
            <OpenAndMark className="whatsapp" href={waLink(po.supplier_whatsapp || po.supplier_phone, whatsappText(po, message))}>
              {po.whatsapp_sent_at ? "Send on WhatsApp again" : "Send on WhatsApp"}
            </OpenAndMark>
          </form>
          {po.send_via === "webstore" && (
            <>
              <BasketButtons po={po} />
              <form action={markPOAction}>
                <input type="hidden" name="id" value={po.id} />
                <input type="hidden" name="what" value={po.paid_at ? "unpaid" : "paid"} />
                <button className="secondary">{po.paid_at ? "Mark as not paid" : "Mark as paid online"}</button>
              </form>
            </>
          )}
          {po.whatsapp_sent_at && <span className="muted">WhatsApp sent {po.whatsapp_sent_at.slice(0, 16)}</span>}
          {po.paid_at && <span className="muted">Paid {po.paid_at.slice(0, 16)}</span>}
        </div>
      )}
      {open && (
        <form action={emailPOAction} className="card stack">
          <input type="hidden" name="id" value={po.id} />
          <div className="row">
            Message:
            {templates.map((t) => (
              <Link key={t.id} href={`/purchasing/${po.id}?tpl=${t.id}`} className={`button ${chosen?.id === t.id ? "" : "secondary"}`}>{t.name}</Link>
            ))}
          </div>
          <label>Subject<input name="subject" defaultValue={subject} key={`s-${chosen?.id}`} /></label>
          <label>Message<textarea name="message" rows={7} defaultValue={message} key={`m-${chosen?.id}`} /><span className="hint">The list of items, with each item&apos;s photo, is added below this message.</span></label>
          <div className="row">
            <SubmitButton pending="Sending...">{po.email_status === "sent" ? "Email again" : "Email to supplier"}</SubmitButton>
            {(po.supplier_email || waNumber(po.supplier_whatsapp || po.supplier_phone)) && (
              <OpenAndMark className="whatsapp" formAction={sendBothPOAction} href={waNumber(po.supplier_whatsapp || po.supplier_phone) ? waLink(po.supplier_whatsapp || po.supplier_phone, whatsappText(po, message)) : null}>
                Send by WhatsApp and email
              </OpenAndMark>
            )}
          </div>
          <span className="hint">Send by WhatsApp and email opens WhatsApp with the order typed in (press send there) and emails the order with a photo next to each item. If the supplier has only a WhatsApp number or only an email address, it sends by that one.</span>
        </form>
      )}
      <form action={receivePOAction} className="card stack">
        <input type="hidden" name="id" value={po.id} />
        <table>
          <thead><tr><th>Photo</th><th>SKU</th><th>Supplier code</th><th>Title</th><th>Row</th><th>Ordered</th><th>Received</th>{open && <th>Book in now</th>}</tr></thead>
          <tbody>
            {po.lines.map((l) => (
              <tr key={l.id}>
                <td>{l.photo ? <img src={`/files/${encodeURIComponent(l.photo)}`} alt="" style={{ width: 56, height: 56, objectFit: "contain", background: "#fff", borderRadius: 4 }} /> : <span className="muted">—</span>}</td>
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
