"use client";
import { useEffect, useState } from "react";
import { bandFor, calcProfit, markupPrice, toCm, type Fees, type PostageTable } from "@/lib/profitCalc";

export type SummaryAccount = { id: number; label: string; fees: Fees & { vat: number }; markup: { pct?: number; add?: number; ending?: string; addVat?: number } };

const num = (v: FormDataEntryValue | null) => {
  const n = Number(String(v ?? "").replace(/[£,\s]/g, ""));
  return Number.isFinite(n) && String(v ?? "").trim() !== "" ? n : null;
};
const grams = (v: number | null, unit: string) => (v == null ? null : v * (unit === "kg" ? 1000 : unit === "lb" ? 453.592 : unit === "oz" ? 28.3495 : 1));

/** Live profit for every account while the form is filled in: price, cost, weight and size decide it. */
export function ProfitSummary({ accounts, postage }: { accounts: SummaryAccount[]; postage: PostageTable }) {
  const [v, setV] = useState({ price: null as number | null, cost: null as number | null, weight: null as number | null, dims: null as number[] | null });
  useEffect(() => {
    const form = document.querySelector("form.add-product") as HTMLFormElement | null;
    if (!form) return;
    const read = () => {
      const f = new FormData(form);
      const pw = grams(num(f.get("pkg_weight")), String(f.get("pkg_weight_unit") || "g"));
      const iw = grams(num(f.get("b_weight")), String(f.get("b_weight_unit") || "g"));
      const dim = (p: string) => {
        const u = String(f.get(`${p}_unit`) || "cm");
        const d = ["l", "w", "h"].map((x) => num(f.get(`${p}_${x}`)));
        return d.every((x) => x != null && x > 0) ? d.map((x) => toCm(x!, u)) : null;
      };
      setV({ price: num(f.get("b_price")), cost: num(f.get("b_cost")), weight: pw ?? iw, dims: dim("pkg") ?? dim("b_size") });
    };
    read();
    form.addEventListener("input", read);
    form.addEventListener("change", read);
    return () => {
      form.removeEventListener("input", read);
      form.removeEventListener("change", read);
    };
  }, []);

  if (v.price == null) return <p className="hint" style={{ margin: 0 }}>Type the selling price to see the profit on every channel here. Weight and size below set the postage band.</p>;
  const band = bandFor(v.weight ?? 0, v.dims, postage);
  return (
    <div className="stack">
      <div className="hint">
        Postage: <strong>Evri {band.label} £{postage[band.key].toFixed(2)}</strong> + packaging £{postage.packaging_cost.toFixed(2)} ({v.weight ? band.why : "add the weight for the right band"}). <a href="/settings/shipping/costs">Postage costs</a>
      </div>
      <div className="table-scroll">
        <table className="profit-table">
          <thead><tr><th>Account</th><th>Price</th><th>Fees</th><th>VAT</th><th>Cost</th><th>Postage + pack</th><th>Profit</th><th>Margin</th></tr></thead>
          <tbody>
            {accounts.map((a) => {
              const price = markupPrice(v.price!, a.markup);
              const l = calcProfit({ price, postageCharged: a.fees.postage_charge, cost: v.cost, weightG: v.weight ?? 0, fees: a.fees, postage, parcel: band.key });
              const tag = l.margin == null ? "" : l.margin >= 20 ? "good" : l.margin >= 10 ? "ok" : "thin";
              return (
                <tr key={a.id}>
                  <td>{a.label}</td>
                  <td>£{price.toFixed(2)}</td>
                  <td>£{l.fees.toFixed(2)}</td>
                  <td>{l.vat ? `£${l.vat.toFixed(2)}` : "-"}</td>
                  <td>{l.cost == null ? "-" : `£${l.cost.toFixed(2)}`}</td>
                  <td>£{(l.postage + l.packaging).toFixed(2)}</td>
                  <td><strong className={l.profit != null && l.profit < 0 ? "error" : ""}>{l.profit == null ? "Add cost" : `£${l.profit.toFixed(2)}`}</strong></td>
                  <td>{l.margin == null ? "-" : <span className={`badge ${tag === "good" ? "approved" : tag === "thin" ? "error" : ""}`}>{l.margin}%</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
