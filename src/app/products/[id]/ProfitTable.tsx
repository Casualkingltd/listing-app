"use client";
import { useState } from "react";
import { calcProfit, type ProfitLine } from "@/lib/profitCalc";
import { SubmitButton } from "@/components/SubmitButton";

type Row = {
  id: number;
  label: string;
  active: boolean;
  price: number | null;
  markup: number | null;
  typed: boolean;
  /** Ticked for this product: only then can it have its own price. */
  ticked: boolean;
  calc: Omit<Parameters<typeof calcProfit>[0], "price">;
};

const money = (n: number | null | undefined) => (n == null ? "-" : `£${n.toFixed(2)}`);

/** Profit on each account, with the price editable per account: profit and margin update as you type,
 *  and Save keeps the prices for this product (used the next time the listing is published or updated). */
export function ProfitTable({ productId, rows, action }: { productId: number; rows: Row[]; action: (f: FormData) => void | Promise<void> }) {
  const [vals, setVals] = useState<Record<number, string>>(() => Object.fromEntries(rows.map((r) => [r.id, r.price == null ? "" : r.price.toFixed(2)])));
  const lineFor = (r: Row): ProfitLine | null => {
    const n = Number(vals[r.id]);
    return vals[r.id] && n > 0 ? calcProfit({ price: n, ...r.calc }) : null;
  };
  return (
    <form action={action} className="stack">
      <input type="hidden" name="product_id" value={productId} />
      <table className="profit-table">
        <thead><tr><th>Account</th><th>Price</th><th>Fees</th><th>VAT</th><th>Cost</th><th>Postage + pack</th><th>Profit</th><th>Margin</th></tr></thead>
        <tbody>
          {rows.map((r) => {
            const line = lineFor(r);
            const n = Number(vals[r.id]);
            const own = vals[r.id] !== "" && (r.markup == null || Math.abs(n - r.markup) >= 0.005);
            return (
              <tr key={r.id} className={r.active ? "" : "muted"}>
                <td>{r.label}{!r.active && " (not in use)"}</td>
                <td>
                  {r.ticked ? (
                    <>
                      <div className="profit-price">
                        <span>£</span>
                        <input name={`price.${r.id}`} inputMode="decimal" value={vals[r.id]} onChange={(e) => setVals({ ...vals, [r.id]: e.target.value.replace(/[^0-9.]/g, "") })} aria-label={`Price on ${r.label}`} />
                      </div>
                      <span className="hint" style={{ display: "block" }}>
                        {own ? <>Your price{r.markup != null && <> · <button type="button" className="linklike" onClick={() => setVals({ ...vals, [r.id]: r.markup!.toFixed(2) })}>use markup {money(r.markup)}</button></>}</> : "From the account markup"}
                      </span>
                    </>
                  ) : (
                    <>
                      {money(r.price)}
                      <span className="hint" style={{ display: "block" }}>Not ticked for this product</span>
                    </>
                  )}
                </td>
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
      <div><SubmitButton pending="Saving...">Save prices</SubmitButton></div>
    </form>
  );
}
