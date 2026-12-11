"use client";
import { useEffect, useState } from "react";
import { bandFor, calcProfit, markupPrice, toCm, type Fees, type PostageTable } from "@/lib/profitCalc";

export type SummaryAccount = { id: number; label: string; fees: Fees & { vat: number }; markup: { pct?: number; add?: number; ending?: string; addVat?: number } };

const num = (v: FormDataEntryValue | null) => {
  const n = Number(String(v ?? "").replace(/[£,\s]/g, ""));
  return Number.isFinite(n) && String(v ?? "").trim() !== "" ? n : null;
};
const grams = (v: number | null, unit: string) => (v == null ? null : v * (unit === "kg" ? 1000 : unit === "lb" ? 453.592 : unit === "oz" ? 28.3495 : 1));

type Target = { pct: string; gbp: string; last: "pct" | "gbp" };
const TKEY = "lf.targets";

/** The item price that gives this profit on one account: profit = R x k - C, where R = price + postage charged. */
function priceFor(target: { pct?: number; gbp?: number }, a: SummaryAccount, cost: number, post: number, pack: number) {
  const f = (a.fees.fee_pct + a.fees.payment_pct + a.fees.ads_pct) / 100;
  const k = (a.fees.vat > 0 ? 1 / (1 + a.fees.vat / 100) : 1) - f;
  const C = a.fees.fee_fixed + cost + post + pack;
  let R: number | null = null;
  if (target.pct != null) R = k - target.pct / 100 > 0 ? C / (k - target.pct / 100) : null;
  else if (target.gbp != null) R = k > 0 ? (target.gbp + C) / k : null;
  if (R == null) return null;
  return Math.ceil((R - a.fees.postage_charge) * 100) / 100;
}

/** The base selling price that, after this account's markup, gives at least `want`. */
function baseFor(want: number, m: SummaryAccount["markup"]) {
  let b = want;
  if (m.addVat) b /= 1 + m.addVat / 100;
  b = (b - (m.add || 0)) / (1 + (m.pct || 0) / 100);
  b = Math.ceil(b * 100) / 100;
  while (markupPrice(b, m) < want) b = Math.round((b + 0.01) * 100) / 100;
  return b;
}

/** Live profit for every account while the form is filled in: price, cost, weight and size decide it.
 *  Each account also takes a target margin (% or £) and shows the price that reaches it. */
export function ProfitSummary({ accounts, postage }: { accounts: SummaryAccount[]; postage: PostageTable }) {
  const [targets, setTargets] = useState<Record<number, Target>>({});
  useEffect(() => {
    try {
      setTargets(JSON.parse(localStorage.getItem(TKEY) || "{}"));
    } catch {}
  }, []);
  const setT = (id: number, t: Target) => {
    const next = { ...targets, [id]: t };
    setTargets(next);
    try {
      localStorage.setItem(TKEY, JSON.stringify(next));
    } catch {}
  };
  const usePrice = (base: number) => {
    const el = document.querySelector("form.add-product input[name=b_price]") as HTMLInputElement | null;
    if (!el) return;
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    set?.call(el, base.toFixed(2));
    el.dispatchEvent(new Event("input", { bubbles: true }));
  };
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
    // Read after React has handled the event: re-rendering inside it would undo typing in controlled boxes.
    let t: ReturnType<typeof setTimeout> | undefined;
    const later = () => {
      clearTimeout(t);
      t = setTimeout(read, 0);
    };
    form.addEventListener("input", later);
    form.addEventListener("change", later);
    return () => {
      clearTimeout(t);
      form.removeEventListener("input", later);
      form.removeEventListener("change", later);
    };
  }, []);

  const band = bandFor(v.weight ?? 0, v.dims, postage);
  const post = postage[band.key];
  const pack = postage.packaging_cost;
  const empty: Target = { pct: "", gbp: "", last: "pct" };
  // The target in use for an account, and the price it needs.
  const wantFor = (a: SummaryAccount) => {
    const t = targets[a.id] ?? empty;
    const tp = t.pct.trim() === "" ? null : Number(t.pct);
    const tg = t.gbp.trim() === "" ? null : Number(t.gbp);
    const want =
      v.cost == null ? null : t.last === "pct" && tp != null && Number.isFinite(tp) ? priceFor({ pct: tp }, a, v.cost, post, pack) : t.last === "gbp" && tg != null && Number.isFinite(tg) ? priceFor({ gbp: tg }, a, v.cost, post, pack) : null;
    return { t, want, hasTarget: (t.last === "pct" ? tp : tg) != null };
  };
  // "All channels": typing here sets every channel's target; each channel can then be changed on its own.
  const all = targets[0] ?? empty;
  const setAll = (t: Target) => {
    const next: Record<number, Target> = { ...targets, 0: t };
    for (const a of accounts) next[a.id] = { ...t };
    setTargets(next);
    try {
      localStorage.setItem(TKEY, JSON.stringify(next));
    } catch {}
  };
  const bases = accounts.map((a) => {
    const w = wantFor(a).want;
    return w == null ? null : baseFor(w, a.markup);
  }).filter((x): x is number => x != null);
  const highest = bases.length ? Math.max(...bases) : null;
  return (
    <div className="stack">
      {v.price == null && <p className="hint" style={{ margin: 0 }}>Type the selling price to see the profit on every channel, or set a target margin and press Use. Weight and size below set the postage band.</p>}
      <div className="hint">
        Postage: <strong>Evri {band.label} £{postage[band.key].toFixed(2)}</strong> + packaging £{postage.packaging_cost.toFixed(2)} ({v.weight ? band.why : "add the weight for the right band"}). <a href="/settings/shipping/costs">Postage costs</a>
      </div>
      <div className="table-scroll">
        <table className="profit-table">
          <thead><tr><th>Account</th><th>Price</th><th>Fees</th><th>VAT</th><th>Cost</th><th>Postage + pack</th><th>Profit</th><th>Margin</th><th>Target margin (%)</th><th>Target margin (£)</th><th>Price for target</th></tr></thead>
          <tbody>
            <tr className="tgt-all">
              <td colSpan={8}><strong>All channels</strong> <span className="hint">Type a target here to set it for every channel. You can still change any channel below.</span></td>
              <td><input className="tgt" inputMode="decimal" aria-label="Target margin % for all channels" value={all.last === "pct" ? all.pct : ""} placeholder="%" onChange={(e) => setAll({ pct: e.target.value, gbp: "", last: "pct" })} /></td>
              <td><input className="tgt" inputMode="decimal" aria-label="Target margin £ for all channels" value={all.last === "gbp" ? all.gbp : ""} placeholder="£" onChange={(e) => setAll({ pct: "", gbp: e.target.value, last: "gbp" })} /></td>
              <td>
                {highest != null && (
                  <button type="button" className="secondary tgt-use" title="Set the selling price so every channel reaches at least its target" onClick={() => usePrice(highest)}>Use for all</button>
                )}
              </td>
            </tr>
            {accounts.map((a) => {
              const price = v.price == null ? null : markupPrice(v.price, a.markup);
              const l = price == null ? null : calcProfit({ price, postageCharged: a.fees.postage_charge, cost: v.cost, weightG: v.weight ?? 0, fees: a.fees, postage, parcel: band.key });
              const tag = l?.margin == null ? "" : l.margin >= 20 ? "good" : l.margin >= 10 ? "ok" : "thin";
              const { t, want, hasTarget } = wantFor(a);
              // The other box shows what that price gives.
              const at = want == null || v.cost == null ? null : calcProfit({ price: want, postageCharged: a.fees.postage_charge, cost: v.cost, weightG: v.weight ?? 0, fees: a.fees, postage, parcel: band.key });
              const pctShown = t.last === "pct" ? t.pct : at?.margin != null ? String(at.margin) : "";
              const gbpShown = t.last === "gbp" ? t.gbp : at?.profit != null ? at.profit.toFixed(2) : "";
              return (
                <tr key={a.id}>
                  <td>{a.label}</td>
                  <td>{price == null ? "-" : `£${price.toFixed(2)}`}</td>
                  <td>{l ? `£${l.fees.toFixed(2)}` : "-"}</td>
                  <td>{l?.vat ? `£${l.vat.toFixed(2)}` : "-"}</td>
                  <td>{v.cost == null ? "-" : `£${v.cost.toFixed(2)}`}</td>
                  <td>£{(post + pack).toFixed(2)}</td>
                  <td>{l == null ? "-" : <strong className={l.profit != null && l.profit < 0 ? "error" : ""}>{l.profit == null ? "Add cost" : `£${l.profit.toFixed(2)}`}</strong>}</td>
                  <td>{l?.margin == null ? "-" : <span className={`badge ${tag === "good" ? "approved" : tag === "thin" ? "error" : ""}`}>{l.margin}%</span>}</td>
                  <td>
                    <input className="tgt" inputMode="decimal" aria-label={`Target margin % for ${a.label}`} value={pctShown} placeholder="%" onChange={(e) => setT(a.id, { pct: e.target.value, gbp: "", last: "pct" })} />
                  </td>
                  <td>
                    <input className="tgt" inputMode="decimal" aria-label={`Target margin £ for ${a.label}`} value={gbpShown} placeholder="£" onChange={(e) => setT(a.id, { pct: "", gbp: e.target.value, last: "gbp" })} />
                  </td>
                  <td>
                    {!hasTarget ? <span className="muted">-</span> : v.cost == null ? <span className="muted">Add cost</span> : want == null ? <span className="error">Too high</span> : (
                      <span className="row" style={{ gap: 6, flexWrap: "nowrap" }}>
                        <strong>£{want.toFixed(2)}</strong>
                        <button type="button" className="secondary tgt-use" title="Set the selling price so this channel reaches the target" onClick={() => usePrice(baseFor(want, a.markup))}>Use</button>
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
