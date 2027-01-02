import Link from "next/link";
import { allShortfalls, awaitingCheck, getPO, listPOs, sendsByEmail } from "@/lib/purchasing";
import { cutText, readCut, ukText } from "@/lib/cutoff";
import { CutoffPicker } from "@/components/CutoffPicker";
import { listSuppliers } from "@/lib/products";
import { initials } from "@/lib/skus";
import { emailConfigured } from "@/lib/email";
import { createAllPOsAction, createPOAction, deletePOAction, doneOrderingAction, restorePOAction, saveCutoffsAction } from "@/app/workflow-actions";
import { SubmitButton } from "@/components/SubmitButton";
import { Queues } from "./Queues";
import { AutoSend } from "./AutoSend";
import type { Supplier } from "@/lib/db";

export const dynamic = "force-dynamic";

/** What will happen by itself for this supplier, and what is still missing for it. */
function sendNote(x: Supplier): { text: string; missing?: boolean } {
  if (!x.auto_send) return { text: "Nothing goes until you press send." };
  const instant = x.order_mode === "instant";
  if (!instant && !x.cutoff_time) return { text: "Set a daily cut-off. Until then nothing goes by itself.", missing: true };
  const when = instant ? "when customer orders come in" : `at ${x.cutoff_time} every day`;
  if (!sendsByEmail(x.send_via))
    return { text: `Order made ready ${when}. ${x.send_via === "webstore" ? "You pay on their website." : "You press send in WhatsApp."}` };
  if (!x.email?.trim()) return { text: `No email address, so orders are made ${when} but wait in Ready to send.`, missing: true };
  return { text: `Emailed ${when}.` };
}

const u = (n: number) => `${n} unit${n === 1 ? "" : "s"}`;

/** With no cut-off, an order took everything up to when it was made. */
function upToOf(text: string, created: string) {
  const c = readCut(text);
  return ukText(c.mode === "none" ? created : c.at);
}

export default async function PurchasingPage({ searchParams }: { searchParams: Promise<{ msg?: string; cut?: string; deleted?: string }> }) {
  const sp = await searchParams;
  const { msg, deleted } = sp;
  const gone = deleted ? getPO(Number(deleted)) : null;
  const cut = readCut(sp.cut);
  const upTo = cut.mode !== "none";
  const cutQ = upTo ? `cut=${encodeURIComponent(cutText(cut))}` : "";
  const groups = allShortfalls(cut);
  const check = awaitingCheck(cut);
  const suppliers = listSuppliers();
  const code = (x: { short_code: string | null; name: string }) => (x.short_code?.trim() || initials(x.name)).toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
  const upToText = cut.mode === "none" ? "" : ukText(cut.at);
  const needed = groups.filter((g) => g.lines.length);
  const seen = (lines: { product_id: number; need: number }[]) => lines.map((l) => `${l.product_id}:${l.need}`).join(",");
  const doneText = upTo ? `Done up to ${upToText}` : "Done till now";
  const pos = listPOs();
  return (
    <>
      <div className="spread">
        <h1>Purchase orders</h1>
        <div className="row">
          <Link className="button secondary" href={`/print?type=shortfall&group=supplier${cutQ && `&${cutQ}`}`}>Print what to order</Link>
          <Link className="button secondary" href="/print?type=packlist">Packing list</Link>
        </div>
      </div>
      {msg && <p className="warn" id="notice">{msg}</p>}
      <p className="muted">
        Choose Auto or Manual for each supplier below. <strong>Auto</strong>: the purchase order for every order awaiting dispatch that your stock does not cover is made and emailed by itself.
        {" "}<strong>Manual</strong>: nothing is made or sent until you press a button under To order now.
        {!emailConfigured() && " Email is not set up yet, so orders are created but not emailed."}
      </p>

      <h2 id="cutoffs">Auto or manual sending, and cut-off times</h2>
      <p className="hint">Auto and Manual are saved as soon as you press them. Times are UK time. If you press Auto after today&apos;s cut-off, the first order goes tomorrow. &quot;No cut-off time&quot; suppliers on Auto are sent everything on their To order list each time new customer orders come in.</p>
      {suppliers.length === 0 ? <p className="muted">No suppliers yet. <a href="/suppliers?add=1">Add a supplier</a>.</p> : (
        <form action={saveCutoffsAction} className="card">
          <table className="po-cut">
            <thead><tr><th>Code</th><th>Supplier</th><th>Sending</th><th>When to send</th><th>Daily cut-off</th><th>Sends by</th></tr></thead>
            <tbody>
              {suppliers.map((x) => (
                <tr key={x.id}>
                  <td><span className="sup-code">{code(x)}</span><input type="hidden" name="sid" value={x.id} /></td>
                  <td><a href={`/suppliers/${x.id}`}>{x.name}</a></td>
                  <td className="po-send">
                    <AutoSend id={x.id} name={x.name} on={!!x.auto_send} />
                    <div className={sendNote(x).missing ? "error" : "hint"}>{sendNote(x).text}</div>
                  </td>
                  <td>
                    <select name={`mode_${x.id}`} defaultValue={x.order_mode}>
                      <option value="cutoff">Once a day at the cut-off</option>
                      <option value="instant">No cut-off time (straight away)</option>
                    </select>
                  </td>
                  <td><input type="time" name={`cut_${x.id}`} defaultValue={x.cutoff_time ?? ""} /></td>
                  <td className="muted">{({ whatsapp: "WhatsApp", both: "Email + WhatsApp", webstore: "Their website" } as Record<string, string>)[x.send_via] ?? "Email"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div style={{ marginTop: 10 }}><SubmitButton pending="Saving...">Save cut-off times</SubmitButton></div>
        </form>
      )}

      <h2>Ready to send</h2>
      <Queues />

      <h2 id="toorder">To order now</h2>
      <CutoffPicker cut={cut} back="/purchasing#toorder" />
      <p className="hint">Purchase orders you create here use this cut-off. <Link href={`/orders/files${cutQ && `?${cutQ}`}#new`}>Download the same customer orders as a CSV file</Link></p>
      <p>
        <strong>{check.orders} order{check.orders === 1 ? "" : "s"} awaiting dispatch{upTo ? ` up to ${upToText}` : ""}, {u(check.units)}</strong>, whatever day they were placed: {check.toOrder} to order below, {check.covered} covered by stock or already on a purchase order{check.look.length > 0 && <>, <strong className="error">{check.look.reduce((a, x) => a + x.qty, 0)} to check</strong></>}.
      </p>
      {check.look.length > 0 && (
        <details className="card" open={check.look.length <= 5}>
          <summary><strong>To check:</strong> sold, but on no supplier&apos;s list</summary>
          <table style={{ marginTop: 8 }}>
            <thead><tr><th>SKU</th><th>Title</th><th>Units</th><th>Why</th></tr></thead>
            <tbody>{check.look.map((x, i) => <tr key={i}><td>{x.sku || "-"}</td><td>{x.title}</td><td>{x.qty}</td><td>{x.why}</td></tr>)}</tbody>
          </table>
        </details>
      )}
      {check.sent.length > 0 && (
        <details className="card">
          <summary>{u(check.sent.reduce((a, x) => a + x.qty, 0))} left out: already dispatched, and never on a purchase order</summary>
          <p className="hint">If you still need to buy any of these, create the purchase order, then press Edit on it and add them.</p>
          <table>
            <thead><tr><th>SKU</th><th>Title</th><th>Units</th></tr></thead>
            <tbody>{check.sent.map((x) => <tr key={x.sku}><td>{x.sku}</td><td>{x.title}</td><td>{x.qty}</td></tr>)}</tbody>
          </table>
        </details>
      )}
      {needed.length === 0 ? (
        <p className="muted">Nothing to order{upTo ? ` for orders up to ${upToText}` : ""}. Every order awaiting dispatch is covered by stock or an open purchase order{check.look.length > 0 && ", apart from the ones to check above"}.</p>
      ) : (
        <>
          <p className="hint">Already ordered these yourself, by phone or in the shop? Press <strong>{doneText}</strong>. Nothing is sent to the supplier, the list is cleared, and orders that come in afterwards start a new list. To stop at an earlier time, choose it above first.</p>
          {needed.map(({ supplier, lines }) => (
            <div className="card" key={supplier.id}>
              <div className="spread">
                <h3 style={{ margin: 0 }}>
                  {supplier.name} <span className="muted">{supplier.auto_send ? "Auto" : "Manual"}, {supplier.order_mode === "instant" ? "no cut-off, straight away" : `cut-off ${supplier.cutoff_time || "not set"}`}</span>
                </h3>
                <div className="row">
                <form action={doneOrderingAction}>
                  <input type="hidden" name="supplier_id" value={supplier.id} />
                  <input type="hidden" name="seen" value={seen(lines)} />
                  {upTo && <input type="hidden" name="cut" value={cutText(cut)} />}
                  <SubmitButton className="secondary" pending="Saving...">{doneText}</SubmitButton>
                </form>
                <form action={createPOAction} className="row">
                  <input type="hidden" name="supplier_id" value={supplier.id} />
                  {upTo && <input type="hidden" name="cut" value={cutText(cut)} />}
                  <button className="secondary" name="send" value="0">Create PO</button>
                  <SubmitButton pending="Sending...">{supplier.send_via === "whatsapp" || supplier.send_via === "webstore" ? "Create and get ready" : "Create and send"}</SubmitButton>
                  <input type="hidden" name="send" value="1" />
                </form>
                </div>
              </div>
              <table style={{ marginTop: 8 }}>
                <thead><tr><th>SKU</th><th>Supplier code</th><th>Title</th><th>Row</th><th>In hand</th><th>Awaiting dispatch</th><th>On order</th><th>To order</th></tr></thead>
                <tbody>
                  {lines.map((l) => (
                    <tr key={l.product_id}>
                      <td>{l.sku}</td><td>{l.supplier_sku}</td><td>{l.title}</td><td>{l.stock_location}</td>
                      <td>{Math.max(l.level, l.stock_qty)}</td><td>{l.awaiting}</td><td>{l.on_order || ""}</td><td><strong>{l.need}</strong></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
          <div className="row">
          <form action={doneOrderingAction}>
            <input type="hidden" name="seen" value={seen(needed.flatMap((g) => g.lines))} />
            {upTo && <input type="hidden" name="cut" value={cutText(cut)} />}
            <SubmitButton className="secondary" pending="Saving...">{`${doneText}, all suppliers`}</SubmitButton>
          </form>
          <form action={createAllPOsAction} className="row">
            <input type="hidden" name="send" value="1" />
            {upTo && <input type="hidden" name="cut" value={cutText(cut)} />}
            <SubmitButton pending="Creating and sending...">Create all (email ones are sent)</SubmitButton>
          </form>
          </div>
        </>
      )}

      <h2 id="recent">Recent purchase orders</h2>
      {gone?.status === "deleted" && (
        <form action={restorePOAction} className="warn row">
          <input type="hidden" name="id" value={gone.id} />
          <span>{gone.po_number} deleted. Anything not received is back under To order now.</span>
          <button className="secondary">Undo</button>
        </form>
      )}
      {pos.length === 0 ? <p className="muted">None yet.</p> : (
        <table>
          <thead><tr><th>PO</th><th>Supplier</th><th>Created</th><th>Customer orders up to</th><th>Lines</th><th>Units</th><th>Collect / deliver</th><th>Sent</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {pos.map((p) => (
              <tr key={p.id}>
                <td><Link href={`/purchasing/${p.id}`}>{p.po_number}</Link></td>
                <td>{p.supplier_name}</td>
                <td>{ukText(p.created_at)}</td>
                <td>{p.cut ? upToOf(p.cut, p.created_at) : <span className="muted">-</span>}</td>
                <td>{p.line_count}</td>
                <td>{p.units}</td>
                <td>{p.fulfilment === "delivery" ? "Delivery" : "Collection"}</td>
                <td>
                  {p.email_status === "sent" && <span className="badge listed">email</span>} {p.whatsapp_sent_at && <span className="badge listed">WhatsApp</span>} {p.paid_at && <span className="badge listed">paid online</span>} {p.done_at && <span className="badge listed">done</span>}
                  {p.email_status === "failed" && !p.done_at && <span className="badge error">email failed</span>}
                  {p.email_status !== "sent" && !p.whatsapp_sent_at && !p.paid_at && !p.done_at && p.email_status !== "failed" && <span className="badge">not yet</span>}
                </td>
                <td>{p.status}</td>
                <td>
                  <form action={deletePOAction} className="row" style={{ flexWrap: "nowrap" }}>
                    <input type="hidden" name="id" value={p.id} />
                    {p.status === "open" && <Link className="button secondary" href={`/purchasing/${p.id}?edit=1#edit`}>Edit</Link>}
                    <button className="secondary">Delete</button>
                  </form>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
