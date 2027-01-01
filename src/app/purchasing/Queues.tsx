import { BasketButtons } from "./BasketButtons";
import Link from "next/link";
import { ukText } from "@/lib/cutoff";
import { db } from "@/lib/db";
import { getPO, poQueues, renderTemplate, sendsByEmail, supplierTemplate, waLink, waNumber, whatsappText } from "@/lib/purchasing";
import { emailPOAction, markPOAction, receiveAllAction, sendBothPOAction } from "@/app/workflow-actions";
import { CopyButton, OpenAndMark } from "@/components/OpenAndMark";
import { ConfirmButton } from "@/components/ConfirmButton";
import { SubmitButton } from "@/components/SubmitButton";

function waFor(id: number, note?: string) {
  const po = getPO(id)!;
  const contact = (db().prepare(`SELECT contact_name FROM suppliers WHERE id = ?`).get(po.supplier_id) as { contact_name: string | null } | undefined)?.contact_name;
  const msg = po.message ?? renderTemplate(supplierTemplate(po.supplier_id)?.body ?? "Please supply the items below.", po, contact);
  return { po, text: whatsappText(po, note ? "" : msg, note) };
}

const Mark = ({ id, what, children, className = "secondary" }: { id: number; what: string; children: React.ReactNode; className?: string }) => (
  <form action={markPOAction}>
    <input type="hidden" name="id" value={id} />
    <input type="hidden" name="what" value={what} />
    <input type="hidden" name="back" value="/purchasing" />
    <button className={className}>{children}</button>
  </form>
);

export function Queues() {
  const q = poQueues();
  const empty = !q.toSend.length && !q.toPay.length && !q.paidToNotify.length;
  return (
    <>
      <div className="queue-bar">
        <div><strong>{q.toSend.length}</strong> ready to send</div>
        <div><strong>{q.toPay.length}</strong> website orders to pay</div>
        <div><strong>{q.paidToNotify.length}</strong> paid, supplier to be told</div>
        <div><strong>{q.toCollect.length}</strong> to collect <Link href="/print?type=collection&group=supplier">Print collection run</Link></div>
        {q.toArrive.length > 0 && <div><strong>{q.toArrive.length}</strong> to arrive</div>}
      </div>

      {empty && <p className="muted">Nothing waiting to be sent.</p>}

      {q.toSend.length > 0 && (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Ready to send</h3>
          <table>
            <thead><tr><th>PO</th><th>Supplier</th><th>Units</th><th>Collect / deliver</th><th></th></tr></thead>
            <tbody>
              {q.toSend.map((p) => {
                const { text } = waFor(p.id);
                return (
                  <tr key={p.id}>
                    <td><Link href={`/purchasing/${p.id}`}>{p.po_number}</Link></td>
                    <td>{p.supplier_name}{p.email_status === "failed" && <div className="error">Email failed: {p.email_error}</div>}</td>
                    <td>{p.units}</td>
                    <td>{p.fulfilment === "delivery" ? "Delivery" : "Collection"}</td>
                    <td className="row">
                      {(p.supplier_email || waNumber(p.supplier_whatsapp || p.supplier_phone)) && (
                        <form action={sendBothPOAction}>
                          <input type="hidden" name="id" value={p.id} />
                          <OpenAndMark className={p.send_via === "both" ? "whatsapp" : "secondary"} href={waNumber(p.supplier_whatsapp || p.supplier_phone) ? waLink(p.supplier_whatsapp || p.supplier_phone, text) : null}>WhatsApp and email</OpenAndMark>
                        </form>
                      )}
                      {(p.send_via === "whatsapp" || p.send_via === "both" || !p.supplier_email) && (
                        <form action={markPOAction}>
                          <input type="hidden" name="id" value={p.id} />
                          <input type="hidden" name="what" value="whatsapp" />
                          <input type="hidden" name="back" value="/purchasing" />
                          <OpenAndMark className="whatsapp" href={waLink(p.supplier_whatsapp || p.supplier_phone, text)}>Send on WhatsApp</OpenAndMark>
                        </form>
                      )}
                      {sendsByEmail(p.send_via) && p.supplier_email && (
                        <form action={emailPOAction}>
                          <input type="hidden" name="id" value={p.id} />
                          <SubmitButton className="secondary" pending="Sending...">Email</SubmitButton>
                        </form>
                      )}
                      <Mark id={p.id} what="done">Done</Mark>
                      <Link className="button secondary" href={`/purchasing/${p.id}?edit=1#edit`}>Edit</Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="hint">Send on WhatsApp opens WhatsApp with the order typed in. Press send there; the order is marked as sent here. WhatsApp and email does both at once: WhatsApp gets the text, and the email shows a photo next to each item. With only a number or only an email address, it sends by that one. An order is done by itself once it is sent. The Done button is for one you have already ordered another way: it leaves this list and nothing is sent.</p>
        </div>
      )}

      {q.toPay.length > 0 && (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Website orders to pay</h3>
          <table>
            <thead><tr><th>PO</th><th>Supplier</th><th>Order list</th><th></th></tr></thead>
            <tbody>
              {q.toPay.map((p) => {
                const po = getPO(p.id)!;
                const list = po.lines.map((l) => `${l.qty} x ${l.supplier_sku || l.sku} ${l.title ?? ""}`.trim()).join("\n");
                return (
                  <tr key={p.id}>
                    <td><Link href={`/purchasing/${p.id}`}>{p.po_number}</Link></td>
                    <td>{p.supplier_name}</td>
                    <td><pre className="mini-list">{list}</pre></td>
                    <td className="row">
                      <BasketButtons po={po} />
                      <CopyButton text={list}>Copy list</CopyButton>
                      <Mark id={p.id} what="paid">Mark as paid</Mark>
                      <Mark id={p.id} what="done">Done</Mark>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="hint">Open the website, log in, add the items and pay. Then press Mark as paid.</p>
        </div>
      )}

      {q.paidToNotify.length > 0 && (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Paid online: tell the supplier</h3>
          <table>
            <tbody>
              {q.paidToNotify.map((p) => {
                const { text } = waFor(p.id, `We have paid online for this order. Please notify us when it is ready to collect.`);
                return (
                  <tr key={p.id}>
                    <td><Link href={`/purchasing/${p.id}`}>{p.po_number}</Link></td>
                    <td>{p.supplier_name}</td>
                    <td>Paid {p.paid_at?.slice(0, 16)}</td>
                    <td className="row">
                      <form action={markPOAction}>
                        <input type="hidden" name="id" value={p.id} />
                        <input type="hidden" name="what" value="whatsapp" />
                        <input type="hidden" name="back" value="/purchasing" />
                        <OpenAndMark className="whatsapp" href={waLink(p.supplier_whatsapp || p.supplier_phone, text)}>Send on WhatsApp</OpenAndMark>
                      </form>
                      <Mark id={p.id} what="unpaid">Not paid yet</Mark>
                      <Mark id={p.id} what="done">Done</Mark>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {q.toCollect.length + q.toArrive.length > 0 && (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Ordered: waiting for the goods</h3>
          <table>
            <thead><tr><th>PO</th><th>Supplier</th><th>Ordered</th><th>Units</th><th>Collect / deliver</th><th></th></tr></thead>
            <tbody>
              {[...q.toCollect, ...q.toArrive].map((p) => (
                <tr key={p.id}>
                  <td><Link href={`/purchasing/${p.id}`}>{p.po_number}</Link></td>
                  <td>{p.supplier_name}</td>
                  <td>{ukText(p.done_at!)}</td>
                  <td>{p.units}</td>
                  <td>{p.fulfilment === "delivery" ? "Delivery" : "Collection"}</td>
                  <td className="row">
                    <form action={receiveAllAction}>
                      <input type="hidden" name="id" value={p.id} />
                      <ConfirmButton message={`Is everything on ${p.po_number} in? The items are added to your stock and the order is finished.`}>{p.fulfilment === "delivery" ? "Arrived" : "Collected"}</ConfirmButton>
                    </form>
                    <Link className="button secondary" href={`/purchasing/${p.id}`}>Only part of it came</Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="hint">An order stays here, and on Home, until you press Collected or Arrived, or book its goods in.</p>
        </div>
      )}
    </>
  );
}
