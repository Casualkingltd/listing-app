import Link from "next/link";
import { listTemplates, poEmail, poSeen, poWords, sendsByEmail, waLink, waNumber, whatsappText, type FullPO } from "@/lib/purchasing";
import { emailPOAction, markPOAsAction, keepSendByAction, setPOTemplateAction, sendBothPOAction } from "@/app/workflow-actions";
import { OpenAndMark } from "@/components/OpenAndMark";
import { SubmitButton } from "@/components/SubmitButton";
import { EmailFrame } from "./EmailFrame";
import { SendBy, type Via } from "./SendBy";

/** The message a supplier gets and, under it, the button that sends it: the same email and WhatsApp text, with the order as it is now. */
export async function SendPanel({ po, again }: { po: FullPO; again?: boolean }) {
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

  // In the email the photos are attached, so here they are put in its place.
  const html = email?.attachments.reduce((h, a) => ("cid" in a && a.cid ? h.replaceAll(`cid:${a.cid}`, `data:image/jpeg;base64,${Buffer.from(a.content).toString("base64")}`) : h), email.html);

  const ids = (
    <>
      <input type="hidden" name="id" value={po.id} />
      <input type="hidden" name="seen" value={poSeen(po)} />
      {!again && <input type="hidden" name="back" value="/purchasing?tab=send" />}
    </>
  );

  const emailCard = email && (
    <section className="card stack" key="email">
      <h3 style={{ margin: 0 }}>Email</h3>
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
      <h3 style={{ margin: 0 }}>WhatsApp</h3>
      <dl className="msg-head"><dt>To</dt><dd>{number ? phone : <>No number saved yet. <Link href={`/suppliers/${po.supplier_id}`}>Add their number</Link> to send it.</>}</dd></dl>
      <div className="msg-chat"><div className="msg-bubble">{text.split(/\*([^*\n]+)\*/).map((t, i) => (i % 2 ? <b key={i}>{t}</b> : t))}</div></div>
      <span className="hint">WhatsApp opens with this typed in. It goes when you press send there.</span>
    </section>
  );

  const words = (!paid || email) && (
    <details className="card more-details">
      <summary>Change the words</summary>
      {templates.length > 1 && (
        <form className="row" style={{ marginBottom: 14 }}>
          <input type="hidden" name="id" value={po.id} />
          <span className="muted">Start from:</span>
          {templates.map((t) => <button key={t.id} className={template?.id === t.id ? "" : "secondary"} formAction={setPOTemplateAction.bind(null, t.id)}>{t.name}</button>)}
        </form>
      )}
      <form className="stack" autoComplete="off">
        <input type="hidden" name="id" value={po.id} />
        {email && <label>Email subject<input name="subject" defaultValue={subject} key={subject} /></label>}
        <label>Message<textarea name="message" rows={6} defaultValue={message} key={message} /><span className="hint">{paid ? "For the email. On WhatsApp the supplier is only told that it is paid." : "For this order only. The items are added below it."} Saved by itself when you click outside the box.</span></label>
      </form>
    </details>
  );

  return (
    <SendBy
      start={start}
      can={can}
      save={keepSendByAction.bind(null, po.supplier_id)}
      email={emailCard}
      whatsapp={whatsappCard}
      words={words}
      title={again ? ["Message", "Send it again"] : ["2. Message", "3. Send"]}
      failed={po.email_status === "failed" ? `Email failed: ${po.email_error}` : ""}
      note={(!email || !number) && <span className="hint">{!email && !number ? "No email or number saved" : !email ? "No email saved" : "No WhatsApp number saved"}. <Link href={`/suppliers/${po.supplier_id}`}>Add it</Link></span>}
      send={{
        whatsapp: !number ? <Link className="button" href={`/suppliers/${po.supplier_id}`}>Add their email or WhatsApp number</Link> : <form>{ids}<OpenAndMark className="whatsapp" formAction={markPOAsAction.bind(null, "whatsapp")} href={href}>Send on WhatsApp</OpenAndMark></form>,
        email: <form>{ids}<SubmitButton pending="Sending..." formAction={emailPOAction}>Send by email</SubmitButton></form>,
        both: <form>{ids}<OpenAndMark className="whatsapp" formAction={sendBothPOAction} href={href}>Send by WhatsApp and email</OpenAndMark></form>,
      }}
    />
  );
}
