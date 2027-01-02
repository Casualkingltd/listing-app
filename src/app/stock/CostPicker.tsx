"use client";

import { createContext, useContext, useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { previewBulkCostAction, saveBulkCostAction } from "@/app/stock-actions";
import type { BulkCostPreview } from "@/lib/bulkCost";

// Tick SKUs on the Stock page (one, a parent SKU for all its variations, or all) and give them one cost price.

const Picked = createContext<{ picked: Set<number>; set: (ids: number[], on: boolean) => void }>({ picked: new Set(), set: () => {} });

const gbp = (n: number | null) => (n == null ? "none" : `£${n.toFixed(2)}`);
const plural = (n: number, s: string) => `${n} ${s}${n === 1 ? "" : "s"}`;

/** One tick box for one or more SKUs: a SKU, a parent SKU (all its variations) or every SKU shown. */
export function PickBox({ ids, label }: { ids: number[]; label: string }) {
  const { picked, set } = useContext(Picked);
  const n = ids.filter((id) => picked.has(id)).length;
  const all = ids.length > 0 && n === ids.length;
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = n > 0 && !all;
  }, [n, all]);
  return <input ref={ref} type="checkbox" className="pd-pick" aria-label={label} title={label} checked={all} onChange={() => set(ids, !all)} />;
}

export function CostPicker({ ids, children }: { ids: number[]; children: React.ReactNode }) {
  const router = useRouter();
  const [ticked, setTicked] = useState<Set<number>>(new Set());
  const [cost, setCost] = useState("");
  const [onlyMissing, setOnlyMissing] = useState(false);
  const [preview, setPreview] = useState<BulkCostPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, start] = useTransition();

  // Only SKUs on the list now count: one hidden by a search is never changed.
  const picked = new Set(ids.filter((id) => ticked.has(id)));
  const set = (some: number[], on: boolean) => {
    setDone(null);
    setTicked((s) => {
      const n = new Set(s);
      for (const id of some) if (on) n.add(id); else n.delete(id);
      return n;
    });
  };
  const input = { ids: [...picked], cost, onlyMissing };

  const look = () => {
    setError(null);
    setDone(null);
    start(async () => {
      const r = await previewBulkCostAction(input);
      if (r.ok) setPreview(r.preview);
      else setError(r.error);
    });
  };
  const save = () => {
    setError(null);
    start(async () => {
      const r = await saveBulkCostAction(input);
      if (!r.ok) return setError(r.error);
      setPreview(null);
      setTicked(new Set());
      setCost("");
      setDone(`Saved the cost price on ${plural(r.saved, "SKU")}.`);
      router.refresh();
    });
  };

  return (
    <Picked.Provider value={{ picked, set }}>
      <div className="ot-bulk cost-bar">
        {picked.size === 0 ? (
          <>
            <span><strong>Set cost prices together:</strong> tick SKUs, or a parent SKU for all its sizes and colours.</span>
            <button type="button" className="secondary" disabled={!ids.length} onClick={() => set(ids, true)}>Select all {ids.length}</button>
          </>
        ) : (
          <form className="row" onSubmit={(e) => { e.preventDefault(); look(); }}>
            <strong>{plural(picked.size, "SKU")} ticked</strong>
            <label className="cost-box">
              Cost price, what you pay (£)
              <input value={cost} onChange={(e) => setCost(e.target.value)} placeholder="4.50 or +10%" title="A number sets the cost. +10% or -5% changes it by a percentage, +2 or -1.50 adds or takes off pounds." />
            </label>
            <label className="pd-check">
              <input type="checkbox" checked={onlyMissing} onChange={(e) => setOnlyMissing(e.target.checked)} />
              <span>Only SKUs with no cost yet</span>
            </label>
            <button disabled={busy || !cost.trim()}>{busy && !preview ? "Checking..." : "Apply to ticked"}</button>
            {picked.size < ids.length && <button type="button" className="secondary" onClick={() => set(ids, true)}>Select all {ids.length}</button>}
            <button type="button" className="secondary" onClick={() => setTicked(new Set())}>Clear</button>
          </form>
        )}
        {done && <span className="ok" role="status" style={{ margin: 0 }}>{done}</span>}
        {error && !preview && <span className="danger-text" role="alert">{error}</span>}
      </div>

      {children}

      {preview && (
        <>
          <div onClick={() => !busy && setPreview(null)} style={{ position: "fixed", inset: 0, background: "rgba(16,24,40,.35)", zIndex: 45 }} />
          <div className="om-dialog card stack" role="dialog" aria-modal="true" aria-label="Check the new cost prices" style={{ width: 560, top: "8vh", maxHeight: "84vh", overflow: "auto" }}>
            <h3 style={{ margin: 0 }}>{preview.rows.length ? `Change the cost price of ${plural(preview.rows.length, "SKU")}?` : "Nothing to change"}</h3>
            {preview.rows.length > 0 && (
              <div className="cost-list">
                <table>
                  <thead><tr><th>SKU</th><th>Cost now</th><th>New cost</th></tr></thead>
                  <tbody>{preview.rows.map((r) => <tr key={r.id}><td>{r.sku}</td><td>{gbp(r.from)}</td><td><strong>{gbp(r.to)}</strong></td></tr>)}</tbody>
                </table>
              </div>
            )}
            {preview.same > 0 && <p className="muted" style={{ margin: 0 }}>{plural(preview.same, "ticked SKU")} {preview.same === 1 ? "stays" : "stay"} as {preview.same === 1 ? "it is" : "they are"}.</p>}
            {preview.noCost > 0 && <p className="warn" style={{ margin: 0 }}>{plural(preview.noCost, "SKU")} left out: no cost yet to change. Type a plain price like 4.50 for {preview.noCost === 1 ? "it" : "them"}.</p>}
            {preview.aboveSelling.length > 0 && (
              <p className="warn" style={{ margin: 0 }}>
                The new cost is above the selling price of {preview.aboveSelling.slice(0, 5).join(", ")}{preview.aboveSelling.length > 5 ? ` and ${preview.aboveSelling.length - 5} more` : ""}.
              </p>
            )}
            {preview.rows.length > 0 && (
              <div className="stack" style={{ gap: 6 }}>
                <strong>Your selling prices stay as they are.</strong>
                {preview.fixed.length > 0 && (
                  <p style={{ margin: 0 }}>
                    {preview.fixed.map((t) => `${t.label} (${plural(t.products, "product")})`).join(", ")} had a profit target that works the price out from the cost. Today&apos;s price is kept as a fixed price instead.
                  </p>
                )}
                {preview.held > 0 && (
                  <p style={{ margin: 0 }}>
                    The new cost would let the automatic price check change {plural(preview.held, "product")}. For {preview.held === 1 ? "it" : "them"} it will only suggest a price from now on. You can turn automatic back on in Market watch, Price watch.
                  </p>
                )}
                {preview.running > 0 && <p style={{ margin: 0 }}>The price check still follows competitors on {plural(preview.running, "product")}, as before.</p>}
              </div>
            )}
            {error && <p className="danger-text" role="alert" style={{ margin: 0 }}>{error}</p>}
            <div className="row" style={{ justifyContent: "flex-end", gap: 8 }}>
              <button type="button" className="secondary" disabled={busy} onClick={() => { setPreview(null); setError(null); }}>{preview.rows.length ? "Cancel" : "Close"}</button>
              {preview.rows.length > 0 && <button type="button" disabled={busy} onClick={save}>{busy ? "Saving..." : "Save cost prices"}</button>}
            </div>
          </div>
        </>
      )}
    </Picked.Provider>
  );
}
