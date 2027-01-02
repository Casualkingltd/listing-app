import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getPO, listTemplates, poEmail, poWords, sendsByEmail, shortfall, waLink, waNumber, whatsappText } from "@/lib/purchasing";
import { emailPOAction, markPOAsAction, keepSendByAction, savePOWordsAction, sendBothPOAction } from "@/app/workflow-actions";
import { OpenAndMark } from "@/components/OpenAndMark";
import { SubmitButton } from "@/components/SubmitButton";
import { AddWaiting } from "../../AddWaiting";
import { SaveFirst } from "../../SaveFirst";
import { EmailFrame } from "./EmailFrame";
import { SendBy, type Via } from "./SendBy";

export const dynamic = "force-dynamic";

/** The message a supplier will get, before it is sent: the same email and WhatsApp text the send buttons use. */
export default async function PreviewPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ from?: string; saved?: string }> }) {
  const po = getPO(Number((await params).id));
  if (!po) notFound();
  const { from, saved } = await searchParams;
  if (po.status !== "open" || (po.send_via === "webstore" && !po.paid_at)) redirect(`/purchasing/${po.id}`);

  const list = from === "list";
  const phone = po.supplier_whatsapp || po.supplier_phone;
  const number = waNumber(phone);
  const hasEmail = !!po.supplier_email?.trim();
  const paid = po.send_via === "webstore"; // only told that it is paid
  const email = hasEmail ? await poEmail(po) : null;
  const text = whatsappText(po);
  const href = waLink(phone, text);
  const { template, message, subject } = poWords(po);
  const templates = listTemplates();
  // Chosen last time for this supplier, else the way it takes orders.
  const can: Record<Via, boolean> = { whatsapp: !!number, email: !!email, both: !!email && !!number };
  const usual: Via = po.send_via === "both" ? (can.both ? "both" : number ? "whatsapp" : "email") : sendsByEmail(po.send_via) ? "email" : "whatsapp";
  const start = [po.last_send as Via | null, usual, "whatsapp" as const, "email" as const].find((v) => v && can[v]) ?? "whatsapp";
  const waiting = po.done_at || po.paid_at ? 0 : shortfall(po.supplier_id).reduce((n, l) => n + l.need, 0);

  // In the email the photos are attached, so here they are put in its place.
  const html = email?.attachments.reduce((h, a) => ("cid" in a && a.cid ? h.replaceAll(`cid:${a.cid}`, `data:image/jpeg;base64,${Buffer.from(a.content).toString("base64")}`) : h), email.html);

  const ids = (
    <>
      <input type="hidden" name="id" value={po.id} />
      {list && <input type="hidden" name="back" value="/purchasing?tab=send" />}
    </>
  );

  const which = (
    <>
      <input type="hidden" name="id" value={po.id} />
      {list && <input type="hidden" name="from" value="list" />}
    </>
  );

  const emailCard = email && (
    <section className="card stack" key="email">
      <h2 style={{ margin: 0 }}>Email</h2>
      <dl className="msg-head">
        <dt>To</dt><dd>{email.to}</dd>
        <dt>Subject</dt><dd>{email.subject}</dd>
        <dt>Attached</dt><dd>{email.attachments[0].filename} (the item list)</dd>
      </dl>
      <EmailFrame html={`<body style="margin:12px;font:14px Arial,sans-serif;color:#222">${html}</body>`} />
    </section>
  );
  const whatsappCard = (
    <section className="card stack" key="whatsapp">
      <h2 style={{ margin: 0 }}>WhatsApp</h2>
      <dl className="msg-head"><dt>To</dt><dd>{number ? phone : <>No number saved yet. <Link href={`/suppliers/${po.supplier_id}`}>Add their number</Link> to send it.</>}</dd></dl>
      <div className="msg-chat"><div className="msg-bubble">{text.split(/\*([^*\n]+)\*/).map((t, i) => (i % 2 ? <b key={i}>{t}</b> : t))}</div></div>
      <span className="hint">WhatsApp opens with this typed in. It goes when you press send there.</span>
    </section>
  );

  return (
    <>
      <p style={{ margin: "0 0 6px" }}><Link href={list ? "/purchasing?tab=send" : `/purchasing/${po.id}`}>← Back, don&apos;t send</Link></p>
      <SaveFirst what="message">
        <div style={{ marginBottom: 14 }}>
            <h1 style={{ margin: 0 }}>Check the message</h1>
            <p className="muted" style={{ margin: "2px 0 0" }}>{po.po_number} to {po.supplier_name}</p>
        </div>
        <AddWaiting supplierId={po.supplier_id} units={waiting} />
        {saved && <p className="ok">Saved. This is the message now.</p>}
        <SendBy
          start={start}
          can={can}
          save={keepSendByAction.bind(null, po.supplier_id)}
          email={emailCard}
          whatsapp={whatsappCard}
          note={(!email || !number) && <span className="hint">{!email && !number ? "No email or number saved" : !email ? "No email saved" : "No WhatsApp number saved"}. <Link href={`/suppliers/${po.supplier_id}`}>Add it</Link></span>}
          send={{
            whatsapp: !number ? <Link className="button" href={`/suppliers/${po.supplier_id}`}>Add their email or WhatsApp number</Link> : <form>{ids}<OpenAndMark className="whatsapp" formAction={markPOAsAction.bind(null, "whatsapp")} href={href}>Send on WhatsApp</OpenAndMark></form>,
            email: <form>{ids}<SubmitButton pending="Sending..." formAction={emailPOAction}>Send by email</SubmitButton></form>,
            both: <form>{ids}<OpenAndMark className="whatsapp" formAction={sendBothPOAction} href={href}>Send by WhatsApp and email</OpenAndMark></form>,
          }}
        />
        {(!paid || email) && (
          <details className="card more-details">
            <summary>Change the words</summary>
            {templates.length > 1 && (
              <form className="row" style={{ marginBottom: 14 }}>
                {which}
                <span className="muted">Start from:</span>
                {templates.map((t) => <button key={t.id} className={template?.id === t.id ? "" : "secondary"} formAction={savePOWordsAction.bind(null, t.id)}>{t.name}</button>)}
              </form>
            )}
            <form className="stack" action={savePOWordsAction.bind(null, null)}>
              {which}
              {email && <label>Email subject<input name="subject" defaultValue={subject} key={subject} /></label>}
              <label>Message<textarea name="message" rows={6} defaultValue={message} key={message} /><span className="hint">{paid ? "For the email. On WhatsApp the supplier is only told that it is paid." : "For this order only. The items are added below it."}</span></label>
              <div><SubmitButton pending="Saving...">Save changes</SubmitButton></div>
            </form>
          </details>
        )}
      </SaveFirst>
    </>
  );
}
