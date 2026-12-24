"use client";

import { useMemo, useState } from "react";
import { CATEGORIES, calcProfit, PARCEL_KEYS, ROYAL_MAIL_KEYS, type Fees, type ParcelKey, type PostageTable } from "@/lib/profitCalc";

type Acc = { id: number; label: string; channel: string; active: boolean; fees: Fees & { vat: number } };

const gbp = (n: number) => `${n < 0 ? "-" : ""}£${Math.abs(n).toFixed(2)}`;

function feesFor(a: Acc, cat: string, price: number, useCat: boolean): Fees & { vat: number } {
  if (!useCat || a.channel !== "amazon") return a.fees;
  const c = CATEGORIES.find((x) => x.key === cat);
  return c ? { ...a.fees, fee_pct: c.amazon(price) } : a.fees;
}

/** Lowest price that gives the target margin (fees that change with price are re-checked). */
function priceFor(target: number, a: Acc, cat: string, useCat: boolean, cost: number, ship: number, packaging: number, pc: number) {
  let price = cost * 2 + 1;
  for (let i = 0; i < 8; i++) {
    const f = feesFor(a, cat, price, useCat);
    const vf = f.vat > 0 ? 1 - 1 / (1 + f.vat / 100) : 0;
    const pct = (f.fee_pct + f.payment_pct + f.ads_pct) / 100;
    const fixed = f.fee_fixed + cost + ship + packaging;
    const denom = 1 - vf - pct - target / 100;
    if (denom <= 0) return null;
    price = Math.max(0, fixed / denom - pc);
  }
  return Math.ceil(price * 100) / 100;
}

export function ProfitCheck({ accounts, postage }: { accounts: Acc[]; postage: PostageTable }) {
  const [name, setName] = useState("");
  const [cat, setCat] = useState("clothing");
  const [cost, setCost] = useState("");
  const [inbound, setInbound] = useState("");
  const [pack, setPack] = useState("");
  const [reclaim, setReclaim] = useState(false);
  const [price, setPrice] = useState("");
  const [parcel, setParcel] = useState<ParcelKey>(postage.band1kg);
  const [shipManual, setShipManual] = useState("");
  const [postCharged, setPostCharged] = useState("");
  const [extraAds, setExtraAds] = useState("");
  const [target, setTarget] = useState("20");
  const [useCat, setUseCat] = useState(true);
  const [showAll, setShowAll] = useState(false);

  // Item cost = purchase price (inc. VAT, less VAT if you reclaim it) + shipping to you per item.
  const purchase = Number(cost) || 0;
  const c = (reclaim ? purchase / 1.2 : purchase) + (Number(inbound) || 0);
  const post = useMemo(() => (pack === "" ? postage : { ...postage, packaging_cost: Number(pack) || 0 }), [postage, pack]);
  const p = Number(price) || 0;
  const ship = shipManual.trim() !== "" ? Number(shipManual) || 0 : post[parcel];
  const ready = purchase > 0 && p > 0;
  const list = accounts.filter((a) => showAll || a.active);

  const rows = useMemo(
    () =>
      list.map((a) => {
        const base = feesFor(a, cat, p, useCat);
        const f = { ...base, ads_pct: base.ads_pct + (Number(extraAds) || 0) };
        const pc = postCharged === "" ? f.postage_charge : Number(postCharged) || 0;
        const line = calcProfit({ price: p, postageCharged: pc, cost: c, weightG: 0, fees: f, postage: post, postageCost: ship });
        const need = priceFor(Number(target) || 0, { ...a, fees: f }, cat, useCat, c, ship, post.packaging_cost, pc);
        return { a, f, line, need };
      }),
    [list, cat, p, c, ship, post, useCat, extraAds, postCharged, target],
  );
  const best = ready ? rows.reduce((m, r) => ((r.line.profit ?? -1e9) > (m?.line.profit ?? -1e9) ? r : m), rows[0]) : null;
  const verdict = (m: number | null) => (m == null ? null : m < 0 ? ["Loss", "bad"] : m < 10 ? ["Thin", "warn"] : m < 20 ? ["OK", "mid"] : ["Good", "good"]);
  const catInfo = CATEGORIES.find((x) => x.key === cat);

  return (
    <div className="pc">
      <div className="card stack">
        <h2 style={{ marginTop: 0 }}>Is it worth listing?</h2>
        <p className="hint" style={{ margin: 0 }}>Try an item before you buy or list it. Nothing is saved. Fees and postage come from your settings.</p>
        <div className="pc-grid">
          <label>Item (optional)<input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Girls fleece joggers" /></label>
          <label>
            Category
            <select value={cat} onChange={(e) => setCat(e.target.value)}>
              {CATEGORIES.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
            </select>
          </label>
          <label>Purchase cost inc. VAT (£)<input value={cost} onChange={(e) => setCost(e.target.value)} inputMode="decimal" placeholder="price per item you pay" autoFocus /></label>
          <label>Shipping to you per item (£)<input value={inbound} onChange={(e) => setInbound(e.target.value)} inputMode="decimal" placeholder="0" /></label>
          <label>Packaging per order (£)<input value={pack} onChange={(e) => setPack(e.target.value)} inputMode="decimal" placeholder={postage.packaging_cost.toFixed(2)} /></label>
          <label>Selling price (£)<input value={price} onChange={(e) => setPrice(e.target.value)} inputMode="decimal" placeholder="what buyers pay" /></label>
          <label>
            Parcel size
            <select value={parcel} onChange={(e) => setParcel(e.target.value as ParcelKey)} disabled={shipManual.trim() !== ""}>
              <optgroup label="Evri">{PARCEL_KEYS.map(([k, l]) => <option key={k} value={k}>{l} · {gbp(postage[k])}</option>)}</optgroup>
              <optgroup label="Royal Mail Tracked 48">{ROYAL_MAIL_KEYS.map(([k, l]) => <option key={k} value={k}>{l} · {gbp(postage[k])}</option>)}</optgroup>
            </select>
          </label>
          <label>Or shipping cost by hand (£)<input value={shipManual} onChange={(e) => setShipManual(e.target.value)} inputMode="decimal" placeholder="e.g. Royal Mail price" /></label>
          <label>Postage you charge (£)<input value={postCharged} onChange={(e) => setPostCharged(e.target.value)} inputMode="decimal" placeholder="account setting" /></label>
          <label>Extra advertising (%)<input value={extraAds} onChange={(e) => setExtraAds(e.target.value)} inputMode="decimal" placeholder="0" /></label>
          <label>Target margin (%)<input value={target} onChange={(e) => setTarget(e.target.value)} inputMode="decimal" /></label>
        </div>
        <div className="row" style={{ gap: 18 }}>
          <label className="row" style={{ flexDirection: "row", fontWeight: 400 }}><input type="checkbox" checked={useCat} onChange={(e) => setUseCat(e.target.checked)} style={{ width: "auto" }} /> Use Amazon&apos;s fee for this category{catInfo?.note ? ` (${catInfo.note})` : ""}</label>
          <label className="row" style={{ flexDirection: "row", fontWeight: 400 }}><input type="checkbox" checked={reclaim} onChange={(e) => setReclaim(e.target.checked)} style={{ width: "auto" }} /> I reclaim VAT on purchases (take 20% VAT off the purchase cost)</label>
          <label className="row" style={{ flexDirection: "row", fontWeight: 400 }}><input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} style={{ width: "auto" }} /> Include accounts not in use</label>
        </div>
      </div>

      {!ready ? (
        <p className="muted">Type a cost price and a selling price to see the profit on every account.</p>
      ) : (
        <>
          {best && best.line.profit != null && (
            <div className={`pc-summary ${verdict(best.line.margin)?.[1]}`}>
              {name ? <b>{name}: </b> : null}
              best on <b>{best.a.label}</b>, {gbp(best.line.profit)} profit per sale ({best.line.margin}%).{" "}
              {rows.every((r) => (r.line.profit ?? 0) < 0) ? "It loses money everywhere at this price." : rows.some((r) => (r.line.profit ?? 0) < 0) ? "It loses money on some accounts (in red)." : ""}
            </div>
          )}
          <table className="profit-table">
            <thead>
              <tr><th>Account</th><th>Fees</th><th>VAT</th><th>Item cost</th><th>Postage</th><th>Packaging</th><th>Profit</th><th>Margin</th><th></th><th>Price for {Number(target) || 0}% margin</th></tr>
            </thead>
            <tbody>
              {rows.map(({ a, f, line, need }) => {
                const v = verdict(line.margin);
                return (
                  <tr key={a.id} className={a.active ? "" : "muted"}>
                    <td>{a.label}</td>
                    <td>{gbp(line.fees)} <span className="muted">({+(f.fee_pct + f.payment_pct + f.ads_pct).toFixed(1)}%{f.fee_fixed ? ` + ${gbp(f.fee_fixed)}` : ""})</span></td>
                    <td>{line.vat ? gbp(line.vat) : "-"}</td>
                    <td>{gbp(c)}</td>
                    <td>{gbp(line.postage)}</td>
                    <td>{gbp(line.packaging)}</td>
                    <td className={(line.profit ?? 0) < 0 ? "error" : ""}><b>{gbp(line.profit ?? 0)}</b></td>
                    <td className={(line.margin ?? 0) < 0 ? "error" : ""}>{line.margin}%</td>
                    <td>{v && <span className={`pc-tag ${v[1]}`}>{v[0]}</span>}</td>
                    <td>{need == null ? <span className="muted">not reachable</span> : gbp(need)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="hint">
            Item cost {gbp(c)} = purchase {gbp(reclaim ? purchase / 1.2 : purchase)}{reclaim ? " (ex VAT)" : " (inc. VAT)"}{Number(inbound) ? ` + shipping to you ${gbp(Number(inbound))}` : ""}. Margin is profit divided by what the buyer pays. Good is 20% or more, OK 10–20%, Thin under 10%. Shipping: {shipManual.trim() !== "" ? `${gbp(ship)} typed by hand` : `Evri ${PARCEL_KEYS.find(([k]) => k === parcel)?.[1]} ${gbp(ship)}`}.
            Amazon category fees are a guide: check Seller Central for your exact category.
          </p>
        </>
      )}
    </div>
  );
}
