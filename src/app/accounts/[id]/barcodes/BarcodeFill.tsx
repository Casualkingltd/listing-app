"use client";

import { useState, useTransition } from "react";
import { checkBarcodesAction, saveBarcodesAction } from "@/app/barcode-actions";
import type { BarcodePlan, StandbyRow } from "@/lib/onbuyBarcodes";

export function BarcodeFill({ accountId, rows }: { accountId: number; rows: StandbyRow[] }) {
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [raw, setRaw] = useState("");
  const [plan, setPlan] = useState<BarcodePlan | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, start] = useTransition();
  const need = rows.filter((r) => picked.has(r.id)).reduce((t, r) => t + r.missing, 0);

  // A changed list or choice has to be checked again before it can be saved.
  const pick = (ids: number[]) => {
    setPicked(new Set(ids));
    setPlan(null);
  };
  const type = (t: string) => {
    setRaw(t);
    setPlan(null);
    setNote(null);
  };
  const check = () =>
    start(async () => {
      setNote(null);
      const r = await checkBarcodesAction(accountId, raw, [...picked]);
      if ("error" in r) setNote({ ok: false, text: r.error });
      else setPlan(r);
    });
  const save = () =>
    start(async () => {
      const r = await saveBarcodesAction(accountId, plan!.rows.map(({ id, code }) => ({ id, code })));
      if ("error" in r) return setNote({ ok: false, text: r.error });
      setNote({ ok: true, text: r.message });
      setRaw("");
      setPlan(null);
      setPicked(new Set());
    });

  return (
    <>
      {rows.length > 0 && (
        <div className="card stack">
          <div className="spread">
            <h2 style={{ margin: 0 }}>Listings on standby, best sellers first</h2>
            <span className="row">
              {rows.length > 10 && <button type="button" className="secondary" onClick={() => pick(rows.slice(0, 10).map((r) => r.id))}>Tick the top 10</button>}
              <button type="button" className="secondary" onClick={() => pick(picked.size ? [] : rows.map((r) => r.id))}>{picked.size ? "Untick all" : "Tick all"}</button>
            </span>
          </div>
          <p style={{ margin: 0 }}>{picked.size ? <><b>{picked.size}</b> ticked, needing <b>{need}</b> barcode(s).</> : "Tick products to see how many barcodes to buy for them."}</p>
          <div style={{ maxHeight: 460, overflow: "auto" }}>
            <table>
              <thead><tr><th style={{ width: 28 }}></th><th>SKU</th><th>Title</th><th>Sold in 90 days</th><th>Barcodes needed</th><th>Also missing</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td><input type="checkbox" aria-label={`Pick ${r.sku}`} checked={picked.has(r.id)} onChange={(e) => pick(e.target.checked ? [...picked, r.id] : [...picked].filter((x) => x !== r.id))} /></td>
                    <td><a href={`/products/${r.id}`}>{r.sku}</a></td>
                    <td>{r.title ?? <span className="muted">No title</span>}</td>
                    <td>{r.sold}</td>
                    <td>{r.missing}{r.missing !== r.skus && <span className="muted"> of {r.skus}</span>}</td>
                    <td>{r.needs.length ? <span className="error">{r.needs.map((n, i) => <span key={n}>{i > 0 && ", "}{n === "OnBuy category" ? <a href="/categories">{n}</a> : n}</span>)}</span> : <span className="badge approved">Ready</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="card stack">
        <h2 style={{ margin: 0 }}>Add barcodes</h2>
        <p className="hint" style={{ margin: 0 }}>
          Paste one line for each barcode, with its SKU if you have already decided: <code>SW-Hoodie-BLK-S, 5012345678900</code>. For a list of barcodes only, tick the products above and ListFlow hands them out in order. They are used for OnBuy only: your eBay and Amazon listings do not change.
        </p>
        <textarea rows={7} value={raw} onChange={(e) => type(e.target.value)} aria-label="Barcodes" />
        <div className="row">
          <label className="row" style={{ flexDirection: "row" }}>Or a CSV or text file <input type="file" accept=".csv,.txt,text/csv,text/plain" onChange={async (e) => { const f = e.target.files?.[0]; if (f) type(await f.text()); e.target.value = ""; }} /></label>
          <button type="button" disabled={busy || !raw.trim()} onClick={check}>{busy && !plan ? "Checking..." : "Check the list"}</button>
        </div>
        {note && <p className={note.ok ? "ok" : "error"} style={{ margin: 0 }}>{note.text}</p>}
        {plan && (
          <>
            {plan.problems.length > 0 && (
              <div className="error">
                {plan.problems.length} line(s) left out:
                <ul style={{ margin: "4px 0 0" }}>{plan.problems.slice(0, 20).map((p, i) => <li key={i}>{p}</li>)}</ul>
                {plan.problems.length > 20 && <span>and {plan.problems.length - 20} more.</span>}
              </div>
            )}
            {!plan.bySku && plan.rows.length > 0 && <p style={{ margin: 0 }}>None of your SKUs were found in the list, so the barcodes are handed out in order.{plan.unfilled ? ` ${plan.unfilled} SKU(s) of the ticked products still get none.` : ""}{plan.spare ? ` ${plan.spare} barcode(s) are left over: keep them for later.` : ""}</p>}
            {plan.rows.length ? (
              <>
                <div style={{ maxHeight: 360, overflow: "auto" }}>
                  <table>
                    <thead><tr><th>SKU</th><th>Barcode</th></tr></thead>
                    <tbody>{plan.rows.map((r) => <tr key={r.id}><td>{r.sku}</td><td>{r.code}{r.was && <span className="muted"> instead of {r.was}</span>}</td></tr>)}</tbody>
                  </table>
                </div>
                <p className="hint" style={{ margin: 0 }}>Check that each barcode is on the right size and colour. Once saved, every product on standby that has all of its barcodes goes on sale on OnBuy by itself, and a live product&apos;s barcode cannot be changed.</p>
                <div><button type="button" disabled={busy} onClick={save}>{busy ? "Saving..." : `Save ${plan.rows.length} barcode(s)`}</button></div>
              </>
            ) : <p style={{ margin: 0 }}>There is nothing to save in this list.</p>}
          </>
        )}
      </div>
    </>
  );
}
