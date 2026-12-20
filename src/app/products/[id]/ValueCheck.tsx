"use client";

import { useState } from "react";
import { checkValuesAction, pickValueAction } from "@/app/value-actions";
import type { AccountValues, ValueCheck as Row } from "@/lib/connectors/common";

// Each marketplace category takes its own values for sizes, colours and other details (eBay: 2XL, Amazon: XXL
// for one size system and 2XL for another). This shows, per account, which of the product's values are changed
// before sending (by rules, else the AI) and which have no match, with the category's list to pick from.

export function ValueCheck({ productId }: { productId: number }) {
  const [result, setResult] = useState<AccountValues[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState<Record<string, boolean>>({});

  const run = async () => {
    setBusy(true);
    setError("");
    try {
      setResult(await checkValuesAction(productId));
      setSaved({});
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const keyOf = (a: AccountValues, r: Row) => `${a.accountId}|${r.aspect}|${r.value}`;
  const save = async (a: AccountValues, r: Row) => {
    const k = keyOf(a, r);
    const v = picked[k];
    if (!v) return;
    await pickValueAction(r.channel, r.category, r.aspect, r.value, v);
    setSaved((s) => ({ ...s, [k]: true }));
  };

  const problems = result?.reduce((n, a) => n + a.rows.filter((r) => !r.sentAs).length + (a.error ? 1 : 0), 0) ?? 0;
  return (
    <details>
      <summary>Check values for each channel{result ? (problems ? ` (${problems} to fix)` : " (all fine)") : ""}</summary>
      <div className="stack">
        <p className="hint" style={{ margin: 0 }}>
          Sizes, colours and other details are changed to the values each account&apos;s category takes (XXL → 2XL), by rules first and then by the AI, and the choice is kept for next time. Red ones have no match: pick the right value and it is used from now on.
        </p>
        <div className="row">
          <button type="button" className="secondary" onClick={run} disabled={busy}>{busy ? "Checking with each channel..." : result ? "Check again" : "Check values"}</button>
          {error && <span className="error">{error}</span>}
        </div>
        {result?.length === 0 && <p className="hint">No connected eBay or Amazon account is ticked for this product.</p>}
        {result?.map((a) => (
          <div key={a.accountId} className="stack">
            <strong>{a.account}</strong>
            {a.error && <p className="error" style={{ margin: 0 }}>Could not check: {a.error}</p>}
            {!a.error && !a.rows.length && <p className="ok" style={{ margin: 0 }}>Every value is taken as it is.</p>}
            {a.rows.length > 0 && (
              <table>
                <thead><tr><th>Detail</th><th>Your value</th><th>Sent as</th><th></th></tr></thead>
                <tbody>
                  {a.rows.map((r) => {
                    const k = keyOf(a, r);
                    return (
                      <tr key={k}>
                        <td>{r.field}</td>
                        <td>{r.value}</td>
                        <td className={r.sentAs ? "" : "error"}>{saved[k] ? picked[k] : r.sentAs ?? (r.mustMatch ? "No match: this would be refused" : "No match")}</td>
                        <td>
                          {r.options.length > 0 && (
                            <div className="row" style={{ gap: 6 }}>
                              <select value={picked[k] ?? ""} onChange={(e) => setPicked((p) => ({ ...p, [k]: e.target.value }))}>
                                <option value="">{r.sentAs ? "Use another value..." : "Pick a value..."}</option>
                                {r.options.map((o) => <option key={o} value={o}>{o}</option>)}
                              </select>
                              <button type="button" className="secondary" disabled={!picked[k] || saved[k]} onClick={() => save(a, r)}>{saved[k] ? "Saved" : "Use this"}</button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        ))}
      </div>
    </details>
  );
}
