"use client";
import { useEffect, useState } from "react";
import { bandFor, calcProfit, markupPrice, priceForTarget, toCm, type Fees, type PostageTable } from "@/lib/profitCalc";

export type SummaryAccount = { id: number; label: string; fees: Fees & { vat: number }; markup: { pct?: number; add?: number; ending?: string; addVat?: number } };

const num = (v: FormDataEntryValue | null) => {
  const n = Number(String(v ?? "").replace(/[£,\s]/g, ""));
  return Number.isFinite(n) && String(v ?? "").trim() !== "" ? n : null;
};
const grams = (v: number | null, unit: string) => (v == null ? null : v * (unit === "kg" ? 1000 : unit === "lb" ? 453.592 : unit === "oz" ? 28.3495 : 1));

type Target = { pct: string; gbp: string; last: "pct" | "gbp" };
const TKEY = "lf.targets";
// Saved targets from this browser, tidied so an old or broken entry can never stop the page.
const tidy = (raw: unknown): Record<number, Target> => {
  const out: Record<number, Target> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!v || typeof v !== "object") continue;
    const o = v as Record<string, unknown>;
    out[Number(k)] = { pct: typeof o.pct === "string" ? o.pct : "", gbp: typeof o.gbp === "string" ? o.gbp : "", last: o.last === "gbp" ? "gbp" : "pct" };
  }
  return out;
};

const priceFor = (target: { pct?: number; gbp?: number }, a: SummaryAccount, cost: number, post: number, pack: number) => priceForTarget(target, a.fees, cost, post + pack);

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
      setTargets(tidy(JSON.parse(localStorage.getItem(TKEY) || "{}")));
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
    const t = tidy({ 1: targets[a.id] ?? empty })[1] ?? empty;
    const tp = t.pct.trim() === "" ? null : Number(t.pct);
    const tg = t.gbp.trim() === "" ? null : Number(t.gbp);
    const want =
      v.cost == null ? null : t.last === "pct" && tp != null && Number.isFinite(tp) ? priceFor({ pct: tp }, a, v.cost, post, pack) : t.last === "gbp" && tg != null && Number.isFinite(tg) ? priceFor({ gbp: tg }, a, v.cost, post, pack) : null;
    return { t, want, hasTarget: (t.last === "pct" ? tp : tg) != null };
  };
  // "All channels": typing here sets every channel's target; each channel can then be changed on its own.
  const all = tidy({ 1: targets[0] ?? empty })[1] ?? empty;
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
  // A target typed for all channels sets the selling price straight away (the price every channel reaches its target at).
  const allKey = `${all.last}:${all.pct}:${all.gbp}`;
  useEffect(() => {
    if ((all.pct || all.gbp) && highest != null && highest !== v.price) usePrice(highest);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allKey, v.cost, band.key]);
  // Each channel's price and target, saved with the product.
  const saved: Record<number, { price: number; pct?: string; gbp?: string }> = {};
  for (const a of accounts) {
    const { t, want } = wantFor(a);
    if (want != null) saved[a.id] = { price: want, ...(t.last === "pct" ? { pct: t.pct } : { gbp: t.gbp }) };
  }
  return (
    <div className="stack">
      <input type="hidden" name="target_prices" value={JSON.stringify(saved)} />
      {v.price == null && <p className="hint" style={{ margin: 0 }}>Type the selling price, or a target margin: the price fills in by itself. Weight and size below set the postage band.</p>}
      <div className="hint">
        Postage: <strong>Evri {band.label} £{postage[band.key].toFixed(2)}</strong> + packaging £{postage.packaging_cost.toFixed(2)} ({v.weight ? band.why : "add the weight for the right band"}). <a href="/settings/shipping/costs">Postage costs</a>
      </div>
      <div className="table-scroll">
        <table className="profit-table">
          <thead><tr><th>Account</th><th>Price</th><th>Fees</th><th>VAT</th><th>Cost</th><th>Postage + pack</th><th>Profit</th><th>Margin</th><th>Target margin (%)</th><th>Target margin (£)</th></tr></thead>
          <tbody>
            <tr className="tgt-all">
              <td colSpan={8}><strong>All channels</strong> <span className="hint">Type a target here to set it and the prices for every channel. You can still change any channel below.</span></td>
              <td><input className="tgt" inputMode="decimal" aria-label="Target margin % for all channels" value={all.last === "pct" ? all.pct : ""} placeholder="%" onChange={(e) => setAll({ pct: e.target.value, gbp: "", last: "pct" })} /></td>
              <td><input className="tgt" inputMode="decimal" aria-label="Target margin £ for all channels" value={all.last === "gbp" ? all.gbp : ""} placeholder="£" onChange={(e) => setAll({ pct: "", gbp: e.target.value, last: "gbp" })} /></td>
            </tr>
            {accounts.map((a) => {
              const { t, want, hasTarget } = wantFor(a);
              // With a target the channel's price comes from it; otherwise the selling price plus the account's markup.
              const price = want != null ? want : v.price == null ? null : markupPrice(v.price, a.markup);
              const l = price == null ? null : calcProfit({ price, postageCharged: a.fees.postage_charge, cost: v.cost, weightG: v.weight ?? 0, fees: a.fees, postage, parcel: band.key });
              const tag = l?.margin == null ? "" : l.margin >= 20 ? "good" : l.margin >= 10 ? "ok" : "thin";
              // The other box shows what that price gives.
              const at = want == null ? null : l;
              const pctShown = t.last === "pct" ? t.pct : at?.margin != null ? String(at.margin) : "";
              const gbpShown = t.last === "gbp" ? t.gbp : at?.profit != null ? at.profit.toFixed(2) : "";
              return (
                <tr key={a.id}>
                  <td>{a.label}</td>
                  <td>
                    {price == null ? "-" : <strong>£{price.toFixed(2)}</strong>}
                    {hasTarget && (v.cost == null ? <div className="hint">add the cost</div> : want == null ? <div className="hint error">target too high</div> : <div className="hint">from target</div>)}
                  </td>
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
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
