import Link from "next/link";
import { notFound } from "next/navigation";
import { getPO, getTemplate, listTemplates, orderableItems, renderTemplate, supplierTemplate } from "@/lib/purchasing";
import { ukText } from "@/lib/cutoff";
import { db } from "@/lib/db";
import { cancelPOAction, deletePOAction, editPOAction, markPOAction, receivePOAction, restorePOAction } from "@/app/workflow-actions";
import { MoreMenu } from "@/components/MoreMenu";
import { SubmitButton } from "@/components/SubmitButton";
import { SaveFirst } from "../SaveFirst";
import { SendButtons } from "../SendButtons";

export const dynamic = "force-dynamic";

const NOT_LISTED = "Not in your Products, so your stock does not change";
const Photo = ({ name }: { name?: string | null }) => (name ? <img src={`/files/${encodeURIComponent(name)}`} alt="" style={{ width: 56, height: 56, objectFit: "contain", background: "#fff", borderRadius: 4 }} /> : null);

export default async function POPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tpl?: string; edit?: string; msg?: string }> }) {
  const po = getPO(Number((await params).id));
  if (!po) notFound();
  const { tpl, edit, msg } = await searchParams;
  const open = po.status === "open";
  const ordered = open && !!po.done_at;
  const editing = open && (!ordered || !!edit); // until it is sent, its quantities can be typed over straight away
  const lastSent = [po.whatsapp_sent_at, po.email_status === "sent" ? po.sent_at : null].filter((x): x is string => !!x).sort().pop();
  const changedSinceSent = open && !!lastSent && !!po.edited_at && po.edited_at >= lastSent;
  const templates = listTemplates();
  const chosen = getTemplate(Number(tpl)) ?? supplierTemplate(po.supplier_id);
  const contact = (db().prepare(`SELECT contact_name FROM suppliers WHERE id = ?`).get(po.supplier_id) as { contact_name: string | null } | undefined)?.contact_name;
  const message = tpl || !po.message ? renderTemplate(chosen?.body ?? "", po, contact) : po.message;
  const subject = renderTemplate(chosen?.subject ?? "Purchase order {po_number}", po, contact);
  const units = po.lines.reduce((n, l) => n + l.qty, 0);
  const got = po.lines.reduce((n, l) => n + l.received_qty, 0);
  const steps: [string, string | null][] = [["Made", po.created_at], ["Ordered", po.done_at], ["Goods received", po.status === "received" ? po.received_at : null]];
  const nowStep = steps.findIndex(([, at]) => !at);
  const sentBy = [po.email_status === "sent" && po.sent_at && `Emailed ${ukText(po.sent_at)}`, po.whatsapp_sent_at && `WhatsApp ${ukText(po.whatsapp_sent_at)}`, po.paid_at && `Paid online ${ukText(po.paid_at)}`].filter(Boolean).join(" · ");

  const sendForm = (
    <form className="card stack">
      <input type="hidden" name="id" value={po.id} />
      <div className="spread">
        <div>
          <h2 style={{ margin: 0 }}>{ordered ? "Send it again" : `Send to ${po.supplier_name}`}</h2>
          {po.email_status === "failed" && <div className="error">Email failed: {po.email_error}</div>}
        </div>
        <div className="row"><SendButtons po={po} message={message} /></div>
      </div>
      <details className="more-details" open={!!tpl}>
        <summary className="hint">Change the message</summary>
        <div className="stack">
          {templates.length > 1 && (
            <div className="row">
              {templates.map((t) => <Link key={t.id} href={`/purchasing/${po.id}?tpl=${t.id}`} className={`button ${chosen?.id === t.id ? "" : "secondary"}`}>{t.name}</Link>)}
            </div>
          )}
          <label>Email subject<input name="subject" defaultValue={subject} key={`s-${chosen?.id}`} /></label>
          <label>Message<textarea name="message" rows={6} defaultValue={message} key={`m-${chosen?.id}`} /><span className="hint">The items are added below it, with photos in the email. Words you type here go in the email; WhatsApp takes the saved message, and you can change it there before you press send.</span></label>
        </div>
      </details>
    </form>
  );

  return (
    <>
      <p style={{ margin: "0 0 6px" }}><Link href={`/purchasing?tab=${ordered ? "ordered" : open ? "send" : "finished"}`}>← Purchase orders</Link></p>
      <div className="spread">
        <div>
          <h1 style={{ margin: 0 }}>{po.supplier_name}</h1>
          <p className="muted" style={{ margin: "2px 0 14px" }}>{po.po_number} · {units} unit{units === 1 ? "" : "s"}{got > 0 && open ? `, ${got} received` : ""}{sentBy && ` · ${sentBy}`}</p>
        </div>
        <div className="row">
          {po.status === "deleted" && <form action={restorePOAction}><input type="hidden" name="id" value={po.id} /><button>Bring back</button></form>}
          {ordered && !editing && <Link className="button secondary" href={`/purchasing/${po.id}?edit=1`}>Change items</Link>}
          <Link className="button secondary" href={`/print?type=po&po=${po.id}`}>Print</Link>
          <form action={deletePOAction}>
            <input type="hidden" name="id" value={po.id} />
            <input type="hidden" name="what" value="undone" />
            <MoreMenu>
              <a className="linkish" href={`/purchasing/${po.id}/csv`}>Download CSV</a>
              {po.status !== "deleted" && <Link className="linkish" href={`/print?type=packlist&po=${po.id}`}>Packing list</Link>}
              <Link className="linkish" href={`/suppliers/${po.supplier_id}`}>Supplier details</Link>
              {ordered && <button className="linkish" formAction={markPOAction}>Not ordered yet</button>}
              {ordered && <button className="linkish danger-text" formAction={cancelPOAction}>Cancel this order</button>}
              {po.status !== "deleted" && <button className="linkish danger-text">Delete</button>}
            </MoreMenu>
          </form>
        </div>
      </div>
      {msg && <p className="warn">{msg}</p>}
      {changedSinceSent && <p className="warn">This order was changed after it was sent. Send it again so the supplier has the new quantities.</p>}
      {po.status === "deleted" || po.status === "cancelled" ? <p className="warn">This purchase order is {po.status}.</p> : (
        <ol className="steps">
          {steps.map(([name, at], i) => <li key={name} className={at ? "done" : i === nowStep ? "now" : ""}><span>{at ? "✓ " : ""}{name}</span>{at && <span className="hint"> {ukText(at)}</span>}</li>)}
        </ol>
      )}

      <SaveFirst key={`${po.edited_at}-${msg ?? ""}`}>
      {open && (!ordered || (changedSinceSent && !editing)) && <div data-send>{sendForm}</div>}

      {editing ? (
        <form action={editPOAction} className="card stack" id="edit">
          <div className="spread">
            <h2 style={{ margin: 0 }}>{ordered ? "Change items" : "Items"}</h2>
            <div className="row">
              <SubmitButton className={ordered ? "" : "secondary"} pending="Saving...">Save changes</SubmitButton>
              {ordered && <Link className="button secondary" href={`/purchasing/${po.id}`}>Close</Link>}
            </div>
          </div>
          <input type="hidden" name="id" value={po.id} />
          <table>
            <thead><tr><th>Photo</th><th>Item</th><th>Supplier code</th>{got > 0 && <th className="num">Received</th>}<th className="num">Quantity</th></tr></thead>
            <tbody>
              {po.lines.map((l) => (
                <tr key={l.id}>
                  <td><Photo name={l.photo} /></td>
                  <td>{l.title || l.sku}<div className="hint">{l.sku || NOT_LISTED}</div></td>
                  <td>{l.supplier_sku}</td>
                  {got > 0 && <td className="num">{l.received_qty || ""}</td>}
                  <td className="num"><input name={`qty_${l.id}`} type="number" min={l.received_qty} defaultValue={l.qty} key={l.qty} aria-label={`Quantity of ${l.sku || l.title}`} style={{ width: 90 }} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="row po-add">
            <label className="grow">Add an item<input name="add_item" list="po-add" autoComplete="off" placeholder="SKU, or a description" /></label>
            <label>Supplier code<input name="add_code" autoComplete="off" /></label>
            <label>Quantity<input name="add_qty" type="number" min={1} defaultValue={1} style={{ width: 90 }} /></label>
            <datalist id="po-add">{orderableItems(po.supplier_id).map((x) => <option key={x.id} value={x.sku}>{x.title ?? ""}</option>)}</datalist>
          </div>
          <span className="hint">Type over a quantity, or 0 to take an item off, then press Save changes. Numbers you change stay as you typed them.</span>
        </form>
      ) : (
        <form action={receivePOAction} className="card stack">
          <input type="hidden" name="id" value={po.id} />
          <div className="spread">
            <h2 style={{ margin: 0 }}>Items</h2>
            {ordered && <SubmitButton pending="Adding to stock...">Goods received</SubmitButton>}
          </div>
          {ordered && <span className="hint">Goods received adds the numbers on the right to your stock. If only part of it came, change them first.</span>}
          <table>
            <thead><tr><th>Photo</th><th>Item</th><th>Supplier code</th><th>Row</th><th className="num">Ordered</th>{got > 0 && <th className="num">Received</th>}{ordered && <th className="num">Came now</th>}</tr></thead>
            <tbody>
              {po.lines.map((l) => (
                <tr key={l.id}>
                  <td><Photo name={l.photo} /></td>
                  <td>{l.title || l.sku}<div className="hint">{l.sku || NOT_LISTED}</div></td><td>{l.supplier_sku}</td><td>{l.stock_location}</td><td className="num">{l.qty}</td>
                  {got > 0 && <td className="num">{l.received_qty}</td>}
                  {ordered && <td className="num"><input name={`recv_${l.id}`} type="number" min={0} max={l.qty - l.received_qty} defaultValue={l.qty - l.received_qty} aria-label={`How many of ${l.sku} came`} style={{ width: 90 }} /></td>}
                </tr>
              ))}
            </tbody>
          </table>
        </form>
      )}

      </SaveFirst>

      {open && (
        <form action={markPOAction} className="row">
          <input type="hidden" name="id" value={po.id} />
          <input type="hidden" name="what" value="fulfilment" />
          <span className="muted">How it gets to you:</span>
          <select name="value" defaultValue={po.fulfilment} key={po.fulfilment} style={{ width: 200 }} aria-label="Collect or delivery">
            <option value="collection">I will collect</option>
            <option value="delivery">Supplier delivers</option>
          </select>
          <button className="secondary">Save</button>
        </form>
      )}
      {ordered && !editing && !changedSinceSent && <details style={{ marginTop: 16 }}><summary className="hint">Send it again</summary>{sendForm}</details>}
    </>
  );
}
