import Link from "next/link";
import { db } from "@/lib/db";
import { batchCouriers, listBatches } from "@/lib/shipping";
import { getSettings } from "@/lib/settings";
import { listAccounts } from "@/lib/products";
import { marketplaceLabel } from "@/lib/channels";
import { createBatchAction, importTrackingAction, markTrackingSentAction } from "@/app/workflow-actions";
import { SubmitButton } from "@/components/SubmitButton";
import { clickDropConfigured } from "@/lib/connectors/clickdrop";
import { clickDropTrackingAction, sendToClickDropAction } from "@/app/connector-actions";

export const dynamic = "force-dynamic";

export default async function ShippingPage({ searchParams }: { searchParams: Promise<{ msg?: string; saved?: string }> }) {
  const { msg } = await searchParams;
  const s = getSettings();
  const waiting = (db().prepare(`SELECT COUNT(*) n FROM orders WHERE status = 'new'`).get() as { n: number }).n;
  const batches = listBatches();
  const pendingTracking = db()
    .prepare(`SELECT account_id, COUNT(*) n FROM orders WHERE status = 'shipped' AND tracking_sent = 0 AND tracking_number IS NOT NULL AND account_id IS NOT NULL GROUP BY account_id`)
    .all() as { account_id: number; n: number }[];
  const accounts = listAccounts();
  const cd = clickDropConfigured();
  const isRm = (name: string) => /royal mail|click/i.test(name);
  const cdWaiting = cd ? (db().prepare(`SELECT COUNT(*) n FROM orders WHERE clickdrop_id IS NOT NULL AND status = 'labelling'`).get() as { n: number }).n : 0;
  const manualTracking = pendingTracking.filter((p) => !accounts.find((a) => a.id === p.account_id)?.connected);
  const autoTracking = pendingTracking.filter((p) => accounts.find((a) => a.id === p.account_id)?.connected).reduce((t, p) => t + p.n, 0);
  return (
    <>
      <div className="spread">
        <h1>Despatch</h1>
        <div className="row">
          <Link className="button secondary" href="/orders/files">Orders files (CSV)</Link>
          <Link className="button secondary" href="/print?type=packlist">Packing list</Link>
          <Link className="button secondary" href="/settings/shipping-accounts">Shipping integration</Link>
        </div>
      </div>
      <p className="muted" style={{ marginTop: -6 }}>
        Daily work after the orders are picked. Labels for single orders are on <Link href="/orders">Orders</Link> (Get postage label). Couriers, services, rules and postage costs are set once in Settings.
      </p>
      {msg && <p className="warn">{msg}</p>}

      <div className="card stack">
        <h2 style={{ marginTop: 0 }}>1. Today&apos;s shipping file</h2>
        <p className="muted">
          {s.shipping_auto === "1" && s.dispatch_cutoff
            ? `Automatic: at ${s.dispatch_cutoff} each day, every order received up to then goes into a shipping file.`
            : "Automatic shipping files are off. Set a dispatch cut-off in Settings → Defaults and cut-offs, or create the file here."}{" "}
          Each courier gets its own file. Upload it to that courier&apos;s website (for Royal Mail, Click &amp; Drop &gt; Import orders) to print the labels.
          Choose couriers and their file layouts on the <Link href="/settings/shipping-accounts">Shipping integration</Link> page.
        </p>
        {cd && <p className="muted">Royal Mail orders go straight into your Click &amp; Drop account with the Send button. Print the labels there; tracking numbers come back here by themselves within a few minutes.</p>}
        <form action={createBatchAction} className="row">
          <SubmitButton pending="Creating...">Create shipping file now ({waiting} orders waiting)</SubmitButton>
        </form>
        {cd && cdWaiting > 0 && (
          <form action={clickDropTrackingAction} className="row">
            <SubmitButton className="secondary" pending="Checking...">Get tracking from Click &amp; Drop now ({cdWaiting} waiting)</SubmitButton>
          </form>
        )}
        {batches.length > 0 && (
          <table>
            <thead><tr><th>File</th><th>Created</th><th>Orders</th><th></th></tr></thead>
            <tbody>
              {batches.map((b) => (
                <tr key={b.id}>
                  <td>Shipping file {b.id}{b.auto ? <span className="muted"> (automatic)</span> : null}</td>
                  <td>{b.created_at.slice(0, 16)}</td>
                  <td>{b.order_count}</td>
                  <td className="row">
                    {batchCouriers(b.id).map((c) =>
                      c.courier_id ? (
                        cd && isRm(c.name) ? (
                          <form key={c.courier_id} action={sendToClickDropAction}>
                            <input type="hidden" name="batch_id" value={b.id} />
                            <SubmitButton pending="Sending...">Send {c.n} to Click &amp; Drop</SubmitButton>
                          </form>
                        ) : (
                          <a key={c.courier_id} className="button" href={`/shipping/batch/${b.id}?courier=${c.courier_id}`}>{c.name} file ({c.n})</a>
                        )
                      ) : (
                        <Link key="none" className="button secondary" href="/orders?status=labelling">{c.n} with no courier</Link>
                      ),
                    )}
                    <Link className="button secondary" href={`/print?type=picklist&batch=${b.id}&group=row`}>Pick list</Link>
                    <Link className="button secondary" href={`/print?type=packlist&batch=${b.id}`}>Packing list</Link>
                    <Link className="button secondary" href={`/print?type=packing&batch=${b.id}`}>Packing slips</Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <form action={importTrackingAction} className="card stack">
        <h2 style={{ marginTop: 0 }}>2. Add tracking numbers</h2>
        <p className="muted">After printing labels, download the shipped orders from Click &amp; Drop, Evri, DPD or any courier (with the order reference and tracking number), and upload the file here. You can upload one file per courier. The orders are marked as shipped.</p>
        <label>Tracking file (CSV)<input type="file" name="file" accept=".csv,.txt,text/csv" required /></label>
        <div><SubmitButton pending="Reading...">Upload tracking</SubmitButton></div>
      </form>

      <div className="card stack">
        <h2 style={{ marginTop: 0 }}>3. Send tracking to your channels</h2>
        <p className="muted">
          Connected eBay, Etsy and Amazon accounts get tracking automatically within 5 minutes{autoTracking ? ` (${autoTracking} order(s) queued now)` : ""}. For the others, download each account&apos;s tracking file, upload it to that marketplace, then mark it as done.
          If your orders come into Click &amp; Drop straight from the marketplace, Click &amp; Drop already sends the tracking back.
        </p>
        {manualTracking.length === 0 ? <p className="muted">No tracking waiting to be uploaded by hand.</p> : (
          <table>
            <tbody>
              {manualTracking.map((p) => {
                const a = accounts.find((x) => x.id === p.account_id);
                return (
                  <tr key={p.account_id}>
                    <td>{a ? `${marketplaceLabel(a.channel)}: ${a.name}` : `Account ${p.account_id}`}</td>
                    <td>{p.n} orders</td>
                    <td className="row">
                      <a className="button" href={`/shipping/tracking/${p.account_id}`}>Download tracking file</a>
                      <form action={markTrackingSentAction}><input type="hidden" name="account_id" value={p.account_id} /><button className="secondary">Mark as uploaded</button></form>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
