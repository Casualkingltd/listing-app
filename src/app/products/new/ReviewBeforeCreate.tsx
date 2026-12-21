"use client";
import { useState } from "react";

// Add product → before Write listings with AI creates the SKUs: one last look at the SKUs, prices, quantities
// and the main choices, where SKUs, prices and quantities can still be changed, and any changes or suggestions
// typed for the AI. Nothing is created until Create SKUs and write listings is pressed.

export type ReviewRow = { label: string; sku: string; price: string; qty: string };
export type ReviewData = {
  main: string;
  /** How the main SKU was made, e.g. "from the Parent SKU" or "made by the AI in short form". */
  mainNote: string;
  rows: ReviewRow[];
  facts: [string, string][];
  prices: [string, string][];
};
export type ReviewResult = { main: string; mainChanged: boolean; rows: (ReviewRow & { skuChanged: boolean })[]; notes: string };

export const REVIEW_APPLY = "lf:review-apply";

export function ReviewBeforeCreate({ data, onBack, onConfirm, editing = false }: { data: ReviewData; onBack: () => void; onConfirm: (r: ReviewResult) => void; /** Changing a product that exists: its SKUs are updated, not created. */ editing?: boolean }) {
  const [main, setMain] = useState(data.main);
  const [rows, setRows] = useState(data.rows);
  const [notes, setNotes] = useState("");
  const set = (i: number, k: keyof ReviewRow, v: string) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  const dupes = new Set(rows.map((r) => r.sku.trim().toUpperCase()).filter((s, i, a) => s && a.indexOf(s) !== i));
  return (
    <div className="review-backdrop" role="dialog" aria-modal="true" aria-label="Check before creating the SKUs">
      <div className="review-dialog card stack">
        <h2 style={{ margin: 0 }}>{editing ? "Check before the changes are saved" : "Check before the SKUs are created"}</h2>
        <p className="hint" style={{ margin: 0 }}>Change anything here, or go back to the form. Nothing {editing ? "is saved until you press Save changes and rewrite listings" : "is created until you press Create SKUs and write listings"}.</p>

        <label>
          Main SKU (the listing)
          <input value={main} onChange={(e) => setMain(e.target.value)} placeholder="Left empty: the AI makes a short one" style={{ maxWidth: 360 }} />
          <span className="hint">{data.mainNote}</span>
        </label>

        {rows.length > 0 && (
          <div className="table-scroll">
            <table className="sku-table">
              <thead><tr><th>Variation</th><th>SKU</th><th>Price (£)</th><th>Quantity</th></tr></thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i}>
                    <td>{r.label}</td>
                    <td><input value={r.sku} onChange={(e) => set(i, "sku", e.target.value)} className={dupes.has(r.sku.trim().toUpperCase()) ? "bad" : ""} style={{ minWidth: 220 }} /></td>
                    <td><input value={r.price} onChange={(e) => set(i, "price", e.target.value)} inputMode="decimal" style={{ width: 80 }} /></td>
                    <td><input value={r.qty} onChange={(e) => set(i, "qty", e.target.value)} inputMode="numeric" style={{ width: 70 }} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {dupes.size > 0 && <p className="warn" style={{ margin: 0 }}>Some SKUs are the same. Every SKU must be different.</p>}

        <div className="review-facts">
          {data.facts.map(([k, v]) => <div key={k}><span className="hint">{k}</span><strong>{v || "-"}</strong></div>)}
        </div>
        {data.prices.length > 0 && (
          <div className="review-facts">
            {data.prices.map(([k, v]) => <div key={k}><span className="hint">{k}</span><strong>{v}</strong></div>)}
          </div>
        )}

        <label>
          Any changes, edits or suggestions?
          <textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={"e.g. Call it a gym hoodie, not a sweatshirt. Mention it is a great Christmas gift. Leave out the word 'premium'."} />
          <span className="hint">The AI follows these when it writes every listing. SKUs, prices and quantities: change them in the boxes above.</span>
        </label>

        <div className="row">
          <button type="button" disabled={dupes.size > 0} onClick={() => onConfirm({ main: main.trim(), mainChanged: main.trim() !== data.main, rows: rows.map((r, i) => ({ ...r, skuChanged: r.sku !== data.rows[i]?.sku })), notes: notes.trim() })}>{editing ? "Save changes and rewrite listings" : "Create SKUs and write listings"}</button>
          <button type="button" className="secondary" onClick={onBack}>Go back and edit</button>
        </div>
      </div>
    </div>
  );
}
