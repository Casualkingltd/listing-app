"use client";
import { useEffect, useState } from "react";
import { calcProfit, markupPrice, priceForTarget, type ProfitLine } from "@/lib/profitCalc";
import { SaveChanges } from "@/components/SaveChanges";

type Mode = "markup" | "price" | "pct" | "gbp";
type Row = {
  id: number;
  label: string;
  active: boolean;
  price: number | null;
  markup: number | null;
  mode: Mode;
  target: string;
  /** The price Price check set on this account: it is the one sent to the marketplace (null: none). */
  checked?: number | null;
  /** Ticked for this product: only then can it have its own price. */
  ticked: boolean;
  calc: Omit<Parameters<typeof calcProfit>[0], "price">;
  /** The account's markup rule, so its price follows the selling price as it is typed in the SKU table. */
  rule: Parameters<typeof markupPrice>[1];
};

const money = (n: number | null | undefined) => (n == null ? "-" : `£${n.toFixed(2)}`);
const MODES: [Mode, string][] = [
  ["markup", "Account markup"],
  ["price", "Price £"],
  ["pct", "Profit %"],
  ["gbp", "Profit £"],
];

/** The price a row gets from its mode and the number typed. */
function priceOf(r: Row, mode: Mode, v: string, base: number | null | undefined): number | null {
  const n = Number(v);
  if (mode === "markup") return base === undefined ? r.markup : base == null ? null : markupPrice(base, r.rule);
  if (!v.trim() || !Number.isFinite(n)) return null;
  if (mode === "price") return n > 0 ? n : null;
  if (r.calc.cost == null) return null;
  const post = r.calc.postageCost ?? r.calc.postage[r.calc.parcel ?? "evri_1kg_standard"];
  return priceForTarget(mode === "pct" ? { pct: n } : { gbp: n }, r.calc.fees, r.calc.cost, post + r.calc.postage.packaging_cost);
}

/** Profit on each account. For each ticked account choose how its price is set: the account markup, a price,
 *  or a target profit in % or £ (like Add product). Profit and margin update as you type; Save prices keeps it. */
export function ProfitTable({ productId, rows, action }: { productId: number; rows: Row[]; action: (f: FormData) => void | Promise<void> }) {
  // The selling price as it is being typed in the SKU table (undefined: as saved).
  const [live, setLive] = useState<{ price: number | null; dirty: boolean } | undefined>(undefined);
  useEffect(() => {
    const on = (e: Event) => setLive((e as CustomEvent<{ price: number | null; dirty: boolean }>).detail);
    window.addEventListener("lf:base-price", on);
    return () => window.removeEventListener("lf:base-price", on);
  }, []);
  const base = live?.dirty ? live.price : undefined;
  const [st, setSt] = useState<Record<number, { mode: Mode; v: string }>>(() =>
    Object.fromEntries(rows.map((r) => [r.id, { mode: r.mode, v: r.mode === "price" ? (r.price?.toFixed(2) ?? "") : r.target }])),
  );
  const [all, setAll] = useState<{ mode: Mode; v: string }>({ mode: "pct", v: "" });
  const set = (id: number, x: Partial<{ mode: Mode; v: string }>) => setSt((s) => ({ ...s, [id]: { ...s[id], ...x } }));
  const applyAll = () => setSt((s) => Object.fromEntries(rows.map((r) => [r.id, r.ticked ? { ...all } : s[r.id]])));

  // Tell the channel previews below each ticked account's price as it is typed.
  const priceKey = JSON.stringify(rows.filter((r) => r.ticked).map((r) => [r.id, priceOf(r, st[r.id].mode, st[r.id].v, base)]));
  useEffect(() => {
    window.dispatchEvent(new CustomEvent("lf:account-prices", { detail: Object.fromEntries(JSON.parse(priceKey) as [number, number | null][]) }));
  }, [priceKey]);

  return (
    <form action={action} className="stack">
      <input type="hidden" name="product_id" value={productId} />
      <div className="profit-all">
        <span>Set every ticked account to</span>
        <select value={all.mode} onChange={(e) => setAll({ ...all, mode: e.target.value as Mode })} aria-label="How to set the price">
          {MODES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        {all.mode !== "markup" && <input inputMode="decimal" value={all.v} onChange={(e) => setAll({ ...all, v: e.target.value.replace(/[^0-9.]/g, "") })} placeholder={all.mode === "pct" ? "20" : "5.00"} aria-label="Value for every account" />}
        <button type="button" className="secondary" onClick={applyAll}>Apply</button>
      </div>
      <table className="profit-table">
        <thead><tr><th>Account</th><th>Price set by</th><th>Price</th><th>Fees</th><th>VAT</th><th>Cost</th><th>Postage + pack</th><th>Profit</th><th>Margin</th></tr></thead>
        <tbody>
          {rows.map((r) => {
            const s = st[r.id];
            const price = r.ticked ? priceOf(r, s.mode, s.v, base) : r.price;
            const follows = r.ticked && s.mode === "markup" && base !== undefined && price !== r.markup;
            const line: ProfitLine | null = price != null && price > 0 ? calcProfit({ price, ...r.calc }) : null;
            const changed = r.ticked && (s.mode !== r.mode || (s.mode === "price" ? Math.abs(Number(s.v) - (r.price ?? 0)) >= 0.005 : s.mode !== "markup" && s.v !== r.target));
            return (
              <tr key={r.id} className={[r.active ? "" : "muted", changed ? "step-todo" : ""].join(" ")}>
                <td>{r.label}{!r.active && " (not in use)"}{changed && <span className="ptab-flag" style={{ marginLeft: 6 }}>not saved</span>}{follows && <span className="follows-tag" title="The new price from the SKU table, with this account's markup. Save the SKU table to keep it.">new SKU price</span>}{r.ticked && s.mode === "price" && base !== undefined && <span className="hint" style={{ display: "block" }}>Fixed £ price: it does not follow the SKU price</span>}
                  {r.checked != null && s.mode !== "price" && (
                    <span className="hint" style={{ display: "block" }}>
                      Price check has this account at <b>{money(r.checked)}</b> (it follows competitors). Choose Price £ and save to keep your own price.
                    </span>
                  )}</td>
                <td>
                  {r.ticked ? (
                    <div className="profit-price">
                      <select name={`mode.${r.id}`} value={s.mode} onChange={(e) => set(r.id, { mode: e.target.value as Mode, v: e.target.value === "price" ? (price?.toFixed(2) ?? "") : e.target.value === "markup" ? "" : s.v })} aria-label={`How the price on ${r.label} is set`}>
                        {MODES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                      </select>
                      {s.mode !== "markup" && (
                        <input name={`val.${r.id}`} inputMode="decimal" value={s.v} placeholder={s.mode === "pct" ? "20" : s.mode === "gbp" ? "5.00" : "0.00"} onChange={(e) => set(r.id, { v: e.target.value.replace(/[^0-9.]/g, "") })} aria-label={`Value for ${r.label}`} />
                      )}
                      {s.mode !== "markup" && <input type="hidden" name={`price.${r.id}`} value={price?.toFixed(2) ?? ""} />}
                    </div>
                  ) : (
                    <span className="hint">Not ticked for this product</span>
                  )}
                </td>
                <td><b>{money(price)}</b>{r.ticked && s.mode !== "price" && s.mode !== "markup" && price == null && <span className="hint" style={{ display: "block" }}>{r.calc.cost == null ? "Add the cost first" : "Too high for the fees"}</span>}</td>
                <td>{line ? money(line.fees) : "-"}</td>
                <td>{line && line.vat ? money(line.vat) : "-"}</td>
                <td>{money(line?.cost)}</td>
                <td>{line ? money(line.postage + line.packaging) : "-"}</td>
                <td className={line?.profit != null && line.profit < 0 ? "error" : ""}><b>{money(line?.profit)}</b></td>
                <td className={line?.margin != null && line.margin < 0 ? "error" : ""}>{line?.margin != null ? `${line.margin}%` : "-"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="row">
        <SaveChanges dirty={rows.some((r) => { const x = st[r.id]; return r.ticked && (x.mode !== r.mode || (x.mode === "price" ? Math.abs(Number(x.v) - (r.price ?? 0)) >= 0.005 : x.mode !== "markup" && x.v !== r.target)); })} label="Save prices" />
      </div>
    </form>
  );
}
