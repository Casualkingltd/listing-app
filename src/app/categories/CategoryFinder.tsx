"use client";
import { useState, useTransition } from "react";
import { findChannelCategoryAction } from "@/app/product-actions";

/** One marketplace's category for a ListFlow category: type the number, or search the marketplace and pick. */
export function CategoryFinder({ channel, label, what, placeholder, value, valueLabel, query }: { channel: string; label: string; what: string; placeholder: string; value: string; valueLabel: string; query: string }) {
  const [v, setV] = useState(value);
  const [vl, setVl] = useState(valueLabel);
  const [q, setQ] = useState(query);
  const [open, setOpen] = useState(false);
  const [res, setRes] = useState<{ value: string; label: string }[] | null>(null);
  const [err, setErr] = useState("");
  const [busy, start] = useTransition();

  function search() {
    setErr("");
    setRes(null);
    start(async () => {
      const r = await findChannelCategoryAction(channel, q);
      if (r.ok) setRes(r.results);
      else setErr(r.error);
    });
  }

  return (
    <div className="stack" style={{ gap: 6 }}>
      <label style={{ marginBottom: 0 }}>
        {label}
        <div className="row" style={{ flexWrap: "nowrap" }}>
          <input name={`map_${channel}`} value={v} onChange={(e) => { setV(e.target.value); setVl(""); }} placeholder={placeholder} aria-label={what} />
          <button type="button" className="secondary" onClick={() => { setOpen(!open); if (!open && !res) search(); }}>{open ? "Close" : "Find"}</button>
        </div>
      </label>
      <input type="hidden" name={`map_${channel}_label`} value={vl} />
      <span className="hint">{v ? vl || what : `No ${what} set: the AI's suggestion is used.`}</span>
      {open && (
        <div className="stack prompt-peek" style={{ gap: 6 }}>
          <div className="row" style={{ flexWrap: "nowrap" }}>
            <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); search(); } }} placeholder={`Search ${label}`} />
            <button type="button" className="secondary" onClick={search} disabled={busy}>{busy ? "Searching..." : "Search"}</button>
          </div>
          {err && <span className="warn" style={{ margin: 0 }}>{err}</span>}
          {res && !res.length && <span className="hint">Nothing found. Try other words, e.g. just &quot;T-shirt&quot;.</span>}
          {res?.map((r) => (
            <button key={r.value} type="button" className="linklike" style={{ textAlign: "left", padding: 0 }} onClick={() => { setV(r.value); setVl(r.label); setOpen(false); }}>
              {r.label} <span className="muted">({r.value})</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
