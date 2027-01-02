import Link from "next/link";
import { allShortfalls, awaitingCheck, getPO, listPOs, poQueues, updateDrafts } from "@/lib/purchasing";
import { cutText, readCut, ukText } from "@/lib/cutoff";
import { itemOfLine } from "@/lib/switchSupplier";
import { ukNow } from "@/lib/settings";
import { setCutAction } from "@/app/order-file-actions";
import { createAllPOsAction, createPOAction, doneOrderingAction, restorePOAction } from "@/app/workflow-actions";
import { MoreMenu } from "@/components/MoreMenu";
import { SubmitButton } from "@/components/SubmitButton";
import { AutoTab } from "./AutoTab";
import { NeedSupplier } from "./NeedSupplier";
import { Finished, Ordered, ToSend } from "./Lists";

export const dynamic = "force-dynamic";

const TABS = ["order", "send", "ordered", "finished", "auto"] as const;
type Tab = (typeof TABS)[number];
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const sum = (lines: { need: number }[]) => lines.reduce((n, l) => n + l.need, 0);
const seen = (lines: { product_id: number; need: number }[]) => lines.map((l) => `${l.product_id}:${l.need}`).join(",");

export default async function PurchasingPage({ searchParams }: { searchParams: Promise<{ msg?: string; cut?: string; deleted?: string; tab?: string }> }) {
  const sp = await searchParams;
  const tab: Tab = TABS.find((t) => t === sp.tab) ?? "order";
  const gone = sp.deleted ? getPO(Number(sp.deleted)) : null;
  const cut = readCut(sp.cut);
  const cutQ = cut.mode !== "none" ? `cut=${encodeURIComponent(cutText(cut))}` : "";
  const cutField = cut.mode !== "none" && <input type="hidden" name="cut" value={cutText(cut)} />;
  updateDrafts();
  const needed = allShortfalls(cut).filter((g) => g.lines.length);
  const check = awaitingCheck(cut);
  const shown = ukNow(cut.mode === "none" ? new Date() : new Date(cut.at));
  const q = poQueues();
  const send = [...q.toSend, ...q.toPay, ...q.paidToNotify];
  const ordered = [...q.toCollect, ...q.toArrive];
  const tabs: [Tab, string, number | null][] = [
    ["order", "To order", needed.length],
    ["send", "To send", send.length],
    ["ordered", "Ordered", ordered.length],
    ["finished", "Finished", null],
    ["auto", "Auto sending", null],
  ];
  return (
    <>
      <div className="spread">
        <h1>Purchase orders</h1>
        <div className="row">
        <Link className="button secondary" href="/purchasing/new">＋ New purchase order</Link>
        <MoreMenu label="Print">
          <Link className="linkish" href={`/print?type=shortfall&group=supplier${cutQ && `&${cutQ}`}`}>What to order</Link>
          <Link className="linkish" href="/print?type=packlist">Packing list</Link>
          <Link className="linkish" href="/print/purchase-orders">All purchase orders</Link>
          <Link className="linkish" href="/print/purchase-orders?list=run">Collection run</Link>
          <Link className="linkish" href={`/orders/files${cutQ && `?${cutQ}`}#new`}>Customer orders (CSV file)</Link>
        </MoreMenu>
        </div>
      </div>
      {sp.msg && <p className="warn" id="notice">{sp.msg}</p>}
      {gone?.status === "deleted" && (
        <form action={restorePOAction} className="warn row" style={{ marginBottom: 14 }}>
          <input type="hidden" name="id" value={gone.id} />
          <span>{gone.po_number} deleted. Anything not received is back under To order.</span>
          <button className="secondary">Undo</button>
        </form>
      )}

      <nav className="tabs" aria-label="Purchase orders">
        {tabs.map(([key, label, n]) => (
          <Link key={key} href={key === "order" ? "/purchasing" : `/purchasing?tab=${key}`} className={`tab-link${tab === key ? " active" : ""}`} aria-current={tab === key ? "page" : undefined}>
            {label}{n ? <span className="ot-count">{n}</span> : null}
          </Link>
        ))}
      </nav>

      {tab === "order" && (
        <>
          <div className="spread" style={{ marginBottom: 8 }}>
            <div>
              <strong>{plural(check.orders, "order")} awaiting dispatch</strong>{cut.mode !== "none" && ` up to ${ukText(cut.at)}`}: {plural(check.units, "unit")}. {check.toOrder} to order below{check.look.length > 0 && <>, <strong className="error">{check.look.reduce((n, x) => n + x.qty, 0)} need a supplier</strong></>}, {check.covered} already in stock or on a purchase order.
            </div>
            {needed.length > 1 && (
              <form action={createAllPOsAction} className="row">
                {cutField}
                <input type="hidden" name="seen" value={seen(needed.flatMap((g) => g.lines))} />
                <SubmitButton pending="Making...">{`Create all ${needed.length} purchase orders`}</SubmitButton>
                <MoreMenu><button className="linkish" formAction={doneOrderingAction}>All already ordered</button></MoreMenu>
              </form>
            )}
          </div>
          <div className="row" style={{ marginBottom: 14 }}>
            <form action={setCutAction}>
              <input type="hidden" name="back" value="/purchasing" />
              <input type="hidden" name="mode" value="now" />
              <SubmitButton className="secondary" pending="Getting the newest orders...">Get newest orders</SubmitButton>
            </form>
            {cut.mode === "time" && <Link className="button secondary" href="/purchasing">Show all orders</Link>}
            <details className="more-details" open={cut.mode === "time"}>
              <summary className="hint">Only orders up to a date and time</summary>
              <form action={setCutAction} className="row cut-time" key={cut.mode === "none" ? "" : cut.at}>
                <input type="hidden" name="back" value="/purchasing" />
                <input type="hidden" name="mode" value="time" />
                <input type="date" name="d" defaultValue={shown.date} aria-label="Date" required />
                <input type="time" name="t" defaultValue={shown.time} aria-label="Time (UK)" required />
                <SubmitButton className="secondary">Use this time</SubmitButton>
              </form>
            </details>
          </div>
          {check.look.length > 0 && <NeedSupplier items={check.look} cut={cut.mode === "none" ? "" : cutText(cut)} />}
          {needed.length === 0 && <p className="card muted">Nothing to order. Every order awaiting dispatch is in stock or already on a purchase order{check.look.length > 0 && ", apart from the ones above"}.</p>}
          {needed.map(({ supplier, lines }) => (
            <section className="card" key={supplier.id}>
              <form action={createPOAction} className="spread">
                <input type="hidden" name="supplier_id" value={supplier.id} />
                <input type="hidden" name="seen" value={seen(lines)} />
                {cutField}
                <h2 style={{ margin: 0 }}>{supplier.name} <span className="muted po-count">{plural(sum(lines), "unit")}</span></h2>
                <div className="row">
                  <SubmitButton className={needed.length > 1 ? "secondary" : ""} pending="Making...">{[...q.toSend, ...q.toPay].some((p) => p.supplier_id === supplier.id) ? "Add to purchase order" : "Create purchase order"}</SubmitButton>
                  <MoreMenu><button className="linkish" formAction={doneOrderingAction}>Already ordered</button></MoreMenu>
                </div>
              </form>
              <table style={{ marginTop: 12 }}>
                <thead><tr><th>Item</th><th>Supplier code</th><th className="num">In stock</th><th className="num">Awaiting dispatch</th><th className="num">Already ordered</th><th className="num">To order</th></tr></thead>
                <tbody>
                  {lines.map((l) => (
                    <tr key={l.product_id}>
                      <td>{l.title || l.sku}<div className="hint">{l.sku}</div><div className="hint">{l.product_id < 0 && "Not in your Products · "}{l.switched > 0 && <>{l.switched === l.need ? "Switched to this supplier" : `${l.switched} switched to this supplier`} · </>}<Link href={`/purchasing/switch?item=${encodeURIComponent(itemOfLine({ ...l, product_id: l.product_id > 0 ? l.product_id : null }))}`}>Change supplier</Link></div></td>
                      <td>{l.supplier_sku}</td>
                      <td className="num">{Math.max(0, l.stock_qty - l.level)}{l.level > 0 && <div className="hint">Picked up from supplier</div>}</td>
                      <td className="num">{l.awaiting}</td>
                      <td className="num">{l.on_order || ""}</td>
                      <td className="num"><strong>{l.need}</strong></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          ))}
          {check.have.length > 0 && (
            <details style={{ marginBottom: 8 }}>
              <summary className="hint">{plural(check.covered, "unit")} already in stock or on a purchase order</summary>
              <ul className="plain">{check.have.map((x, i) => <li key={i}>{x.qty} x {x.title || x.sku} <span className="muted">{x.sku} · {x.where}</span></li>)}</ul>
            </details>
          )}
          {check.sent.length > 0 && (
            <details>
              <summary className="hint">{plural(check.sent.reduce((n, x) => n + x.qty, 0), "unit")} left out: already dispatched, and never on a purchase order</summary>
              <p className="hint">Still need to buy any of these? Create the purchase order, press Change items and add them.</p>
              <ul className="plain">{check.sent.map((x) => <li key={x.sku}>{x.qty} x {x.title || x.sku} <span className="muted">{x.sku}</span></li>)}</ul>
            </details>
          )}
        </>
      )}
      {tab === "send" && <>{send.length > 0 && <p className="hint">These stay up to date by themselves until you send them: new orders are added, dispatched and cancelled ones come off.</p>}<ToSend rows={send} /></>}
      {tab === "ordered" && <Ordered rows={ordered} />}
      {tab === "finished" && <Finished rows={listPOs(5000).filter((p) => p.status !== "open").slice(0, 100)} />}
      {tab === "auto" && <AutoTab />}
    </>
  );
}
