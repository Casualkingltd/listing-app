import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { draftPO, getPO, orderableItems, poSeen, shortfall, updateDrafts } from "@/lib/purchasing";
import { ukText } from "@/lib/cutoff";
import { cancelPOAction, deletePOAction, editPOAction, markPOAction, markPOAsAction, receivePOAction, restorePOAction, saveQtyAction, saveWordsAction } from "@/app/workflow-actions";
import { MoreMenu } from "@/components/MoreMenu";
import { SubmitButton } from "@/components/SubmitButton";
import { AddWaiting } from "../AddWaiting";
import { PutBack } from "../Lists";
import { SendButtons } from "../SendButtons";
import { LiveSave } from "./LiveSave";
import { KeepFresh } from "./KeepFresh";
import { SendPanel } from "./SendPanel";

export const dynamic = "force-dynamic";

const NOT_LISTED = "Not in your Products, so your stock does not change";
const Photo = ({ name }: { name?: string | null }) => (name ? <img src={`/files/${encodeURIComponent(name)}`} alt="" style={{ width: 56, height: 56, objectFit: "contain", background: "#fff", borderRadius: 4 }} /> : null);

export default async function POPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ edit?: string; msg?: string }> }) {
  const id = Number((await params).id);
  const unsent = (p: ReturnType<typeof getPO>) => p?.status === "open" && !p.done_at && !p.paid_at;
  const was = getPO(id);
  if (unsent(was)) updateDrafts(); // the orders waiting right now
  const po = getPO(id);
  if (!po) notFound();
  const other = unsent(was) && po.status === "deleted" && draftPO(po.supplier_id);
  if (other) redirect(`/purchasing/${other}`); // merged into the supplier's other one
  const { edit, msg } = await searchParams;
  const open = po.status === "open";
  const ordered = open && !!po.done_at;
  const editing = open && (!ordered || !!edit); // until it is sent, its quantities can be typed over straight away
  const lastSent = [po.whatsapp_sent_at, po.email_status === "sent" ? po.sent_at : null].filter((x): x is string => !!x).sort().pop();
  const changedSinceSent = open && !!lastSent && !!po.edited_at && po.edited_at >= lastSent;
  const units = po.lines.reduce((n, l) => n + l.qty, 0);
  const got = po.lines.reduce((n, l) => n + l.received_qty, 0);
  const steps: [string, string | null][] = [["Made", po.created_at], ["Ordered", po.done_at], ["Goods received", po.status === "received" ? po.received_at : null]];
  const nowStep = steps.findIndex(([, at]) => !at);
  const sentBy = [po.email_status === "sent" && po.sent_at && `Emailed ${ukText(po.sent_at)}`, po.whatsapp_sent_at && `WhatsApp ${ukText(po.whatsapp_sent_at)}`, po.paid_at && `Paid online ${ukText(po.paid_at)}`].filter(Boolean).join(" · ");

  const website = po.send_via === "webstore" && !po.paid_at; // ordered and paid on their website first
  const panel = website ? (
    <>
      <h2 className="po-step">{ordered ? "Order it again" : "2. Order and pay"}</h2>
      <form className="card spread">
        <input type="hidden" name="id" value={po.id} />
        <span className="muted">Order and pay on their website, then press Mark as paid. The message to {po.supplier_name} comes after that.</span>
        <div className="row"><SendButtons po={po} /></div>
      </form>
    </>
  ) : <SendPanel po={po} again={ordered} />;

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
            <input type="hidden" name="seen" value={poSeen(po)} />
            <MoreMenu>
              <a className="linkish" href={`/purchasing/${po.id}/csv`}>Download CSV</a>
              {po.status !== "deleted" && <Link className="linkish" href={`/print?type=packlist&po=${po.id}`}>Packing list</Link>}
              <Link className="linkish" href={`/suppliers/${po.supplier_id}`}>Supplier details</Link>
              {open && !ordered && !website && <button className="linkish" formAction={markPOAsAction.bind(null, "done")}>Already ordered, don&apos;t send</button>}
              {open && po.paid_at && <button className="linkish" formAction={markPOAsAction.bind(null, "unpaid")}>Not paid yet</button>}
              {ordered && <PutBack po={po} />}
              {ordered && <button className="linkish danger-text" formAction={cancelPOAction}>Cancel this order</button>}
              {po.status !== "deleted" && <button className="linkish danger-text">Delete</button>}
            </MoreMenu>
          </form>
        </div>
      </div>
      {msg && <p className="warn">{msg}</p>}
      {open && !ordered && !website && <KeepFresh />}
      {open && !ordered && !po.paid_at && <AddWaiting supplierId={po.supplier_id} units={shortfall(po.supplier_id).reduce((n, l) => n + l.need, 0)} />}
      {changedSinceSent && <p className="warn">This order was changed after it was sent. Send it again so the supplier has the new quantities.</p>}
      {po.status === "deleted" || po.status === "cancelled" ? <p className="warn">This purchase order is {po.status}.</p> : (
        <ol className="steps">
          {steps.map(([name, at], i) => <li key={name} className={at ? "done" : i === nowStep ? "now" : ""}><span>{at ? "✓ " : ""}{name}</span>{at && <span className="hint"> {ukText(at)}</span>}</li>)}
        </ol>
      )}

      <LiveSave items={saveQtyAction} words={saveWordsAction}>
      {editing ? (
        <form action={editPOAction} className="card stack" id="edit" autoComplete="off">
          <div className="spread">
            <h2 style={{ margin: 0 }}>{ordered ? "Change items" : "1. Items"}</h2>
            {!ordered && !po.paid_at && <span className="hint">Until you send it, new orders are added and dispatched ones come off by themselves.</span>}
            {ordered && <Link className="button secondary" href={`/purchasing/${po.id}`}>Close</Link>}
          </div>
          <input type="hidden" name="id" value={po.id} />
          <input type="hidden" name="seen" value={poSeen(po)} />
          <table>
            <thead><tr><th>Photo</th><th>Item</th><th>Supplier code</th>{got > 0 && <th className="num">Received</th>}<th className="num">Quantity</th></tr></thead>
            <tbody>
              {po.lines.map((l) => (
                <tr key={l.id}>
                  <td><Photo name={l.photo} /></td>
                  <td>{l.title || l.sku}<div className="hint">{l.sku || NOT_LISTED}{open && l.qty > l.received_qty && <> · <Link href={`/purchasing/switch?line=${l.id}`}>Change supplier</Link></>}</div></td>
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
            <SubmitButton className="secondary" pending="Adding...">Add item</SubmitButton>
            <datalist id="po-add">{orderableItems(po.supplier_id).map((x) => <option key={x.id} value={x.sku}>{x.title ?? ""}</option>)}</datalist>
          </div>
          <span className="hint">Type over a quantity, or 0 to take an item off. What you type is kept. It is saved by itself{!ordered && !website && ", and the message below changes with it"}.</span>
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
                  <td>{l.title || l.sku}<div className="hint">{l.sku || NOT_LISTED}{open && l.qty > l.received_qty && <> · <Link href={`/purchasing/switch?line=${l.id}`}>Change supplier</Link></>}</div></td><td>{l.supplier_sku}</td><td>{l.stock_location}</td><td className="num">{l.qty}</td>
                  {got > 0 && <td className="num">{l.received_qty}</td>}
                  {ordered && <td className="num"><input name={`recv_${l.id}`} type="number" min={0} max={l.qty - l.received_qty} defaultValue={l.qty - l.received_qty} aria-label={`How many of ${l.sku} came`} style={{ width: 90 }} /></td>}
                </tr>
              ))}
            </tbody>
          </table>
        </form>
      )}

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
      {open && (!ordered || changedSinceSent) && panel}
      {ordered && !editing && !changedSinceSent && <details style={{ marginTop: 16 }}><summary className="hint">Send it again</summary>{panel}</details>}
      </LiveSave>
    </>
  );
}
