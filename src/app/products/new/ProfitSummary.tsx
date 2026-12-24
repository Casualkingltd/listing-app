"use client";
import { useEffect, useState } from "react";
import type { ChannelPrice } from "@/lib/priceResearch";
import { priceResearchAction, type PriceResult } from "@/app/suggest-actions";
import { isStaleAppError, reloadForUpdate } from "@/components/staleApp";
import { wasFormSent } from "@/components/FormMemory";
import { keepJson, readJson } from "@/lib/keepDraft";
import { bandFor, calcProfit, isRoyalMail, markupPrice, priceForTarget, toCm, type Fees, type PostageTable } from "@/lib/profitCalc";

export type SummaryAccount = { id: number; channel: string; label: string; fees: Fees & { vat: number }; markup: { pct?: number; add?: number; ending?: string; addVat?: number } };

const num = (v: FormDataEntryValue | null) => {
  const n = Number(String(v ?? "").replace(/[£,\s]/g, ""));
  return Number.isFinite(n) && String(v ?? "").trim() !== "" ? n : null;
};
const grams = (v: number | null, unit: string) => (v == null ? null : v * (unit === "kg" ? 1000 : unit === "lb" ? 453.592 : unit === "oz" ? 28.3495 : 1));

// A channel's price comes from a target margin (% or £) or, once accepted, from the AI's suggested price.
type Target = { pct: string; gbp: string; price?: string; last: "pct" | "gbp" | "price" };
const TKEY = "lf.targets";
// Saved targets from this browser, tidied so an old or broken entry can never stop the page.
const tidy = (raw: unknown): Record<number, Target> => {
  const out: Record<number, Target> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!v || typeof v !== "object") continue;
    const o = v as Record<string, unknown>;
    out[Number(k)] = { pct: typeof o.pct === "string" ? o.pct : "", gbp: typeof o.gbp === "string" ? o.gbp : "", price: typeof o.price === "string" ? o.price : "", last: o.last === "gbp" ? "gbp" : o.last === "price" ? "price" : "pct" };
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
export function ProfitSummary({ accounts, postage, inputs, onPriceInUse, initialTargets, keepKey = "new" }: {
  /** Where the AI's price suggestions are kept in this browser, so Back and Next don't lose them ("new", or the product changed). */
  keepKey?: string;
  /** Changing a product that exists: its own picked prices and targets, not the ones kept in this browser. */
  initialTargets?: Record<number, Target>;
  accounts: SummaryAccount[];
  postage: PostageTable;
  /** Cost price and the seller's own selling price, shown beside the AI price buttons. */
  inputs?: React.ReactNode;
  /** The selling price in use for the variation table: the highest price picked on an account (as a base), or null for the seller's own price. */
  onPriceInUse?: (base: number | null) => void;
}) {
  const [targets, setTargets] = useState<Record<number, Target>>({});
  useEffect(() => {
    // Changing a product: its saved prices, or the changes made since (kept while moving with Back and Next).
    if (initialTargets) return setTargets(readJson<Record<number, Target>>(`targets:${keepKey}`) ?? initialTargets);
    try {
      const saved = tidy(JSON.parse(localStorage.getItem(TKEY) || "{}"));
      // A price picked for the last product is not carried into a new one (target margins are kept).
      if (wasFormSent("addproduct")) for (const k of Object.keys(saved)) if (saved[Number(k)].last === "price") delete saved[Number(k)];
      setTargets(saved);
    } catch {}
  }, []);
  const saveTargets = (next: Record<number, Target>) => {
    if (initialTargets) keepJson(`targets:${keepKey}`, next);
    else localStorage.setItem(TKEY, JSON.stringify(next));
  };
  const setT = (id: number, t: Target) => {
    const next = { ...targets, [id]: t };
    setTargets(next);
    try {
      saveTargets(next);
    } catch {}
  };
  const usePrice = (base: number) => {
    const el = document.querySelector("form.add-product input[name=b_price]") as HTMLInputElement | null;
    if (!el) return;
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    set?.call(el, base.toFixed(2));
    el.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const [v, setV] = useState({ price: null as number | null, cost: null as number | null, weight: null as number | null, dims: null as number[] | null, type: "" });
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
      setV({ price: num(f.get("b_price")), cost: num(f.get("b_cost")), weight: pw ?? iw, dims: dim("pkg") ?? dim("b_size"), type: String(f.get("pkg_type") || "") });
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

  const band = bandFor(v.weight ?? 0, v.dims, postage, v.type);
  const post = postage[band.key];
  const pack = postage.packaging_cost;
  const empty: Target = { pct: "", gbp: "", last: "pct" };
  // The target in use for an account, and the price it needs.
  const wantFor = (a: SummaryAccount) => {
    const t = tidy({ 1: targets[a.id] ?? empty })[1] ?? empty;
    const tp = t.pct.trim() === "" ? null : Number(t.pct);
    const tg = t.gbp.trim() === "" ? null : Number(t.gbp);
    const tpr = Number(t.price);
    if (t.last === "price") return { t, want: Number.isFinite(tpr) && tpr > 0 ? tpr : null, hasTarget: true };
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
      saveTargets(next);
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
    if (want != null) saved[a.id] = { price: want, ...(t.last === "pct" ? { pct: t.pct } : t.last === "gbp" ? { gbp: t.gbp } : {}) };
  }
  // AI suggested prices: one per marketplace, after looking up what similar items sell for there.
  const [ai, setAi] = useState<{ busy: boolean; res: PriceResult | null }>({ busy: false, res: null });
  // Kept while moving around with Back and Next, until the product is made, so every option stays to change your mind.
  useEffect(() => {
    const kept = readJson<PriceResult>(`ai-prices:${keepKey}`);
    if (kept) setAi({ busy: false, res: kept });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (ai.res?.ok) keepJson(`ai-prices:${keepKey}`, ai.res);
  }, [ai.res, keepKey]);
  const aiPrices = ai.res?.ok ? ai.res.prices : {};
  const findPrices = async () => {
    const form = document.querySelector("form.add-product") as HTMLFormElement | null;
    if (!form) return;
    const all = new FormData(form);
    const fd = new FormData();
    const files = all.getAll("photos").filter((x): x is File => typeof x !== "string" && x.size > 0 && x.type.startsWith("image/"));
    for (const x of files.slice(0, 6)) fd.append("img", x);
    const g = (k: string) => String(all.get(k) ?? "").trim();
    fd.set("room_photos", g("room_photos"));
    fd.set("url", g("source_url"));
    fd.set("typed", ["notes", "b_features", "b_material"].map(g).filter(Boolean).join("\n"));
    fd.set("product", g("ai_product"));
    fd.set("search_words", g("ai_search_words"));
    fd.set("target", g("b_target"));
    fd.set("cost", g("b_cost"));
    setAi({ busy: true, res: null });
    try {
      setAi({ busy: false, res: await priceResearchAction(fd) });
    } catch (e) {
      if (isStaleAppError(e) && reloadForUpdate()) return;
      setAi({ busy: false, res: { ok: false, error: "Could not reach ListFlow. Try again." } });
    }
  };
  // Each account has its own suggestion (two stores on one marketplace are priced apart).
  const aiFor = (a: SummaryAccount) => aiPrices[`a${a.id}`];
  // Which of the AI's prices to use: the cheaper end of what similar items sell for, its suggested price, or the dearer end.
  type End = "low" | "price" | "high";
  const pick = (p: ChannelPrice, end: End) => (end === "low" ? p.low : end === "high" ? p.high : p.price) ?? p.price;
  const useAi = (list: SummaryAccount[], end: End = "price") => {
    const next: Record<number, Target> = { ...targets };
    for (const a of list) {
      const p = aiFor(a);
      if (p) next[a.id] = { pct: "", gbp: "", price: pick(p, end).toFixed(2), last: "price" };
    }

    setTargets(next);
    try {
      saveTargets(next);
    } catch {}
  };
  const withAi = accounts.filter((a) => aiFor(a));
  // The variation table's prices follow the price in use: a picked price wins; your own selling price stays as you typed it.
  const pickedKey = accounts.map((a) => (targets[a.id]?.last === "price" ? targets[a.id].price : "")).join("|");
  useEffect(() => {
    const picked = accounts.map((a) => (targets[a.id]?.last === "price" && Number(targets[a.id].price) > 0 ? baseFor(Number(targets[a.id].price), a.markup) : null)).filter((x): x is number => x != null);
    onPriceInUse?.(picked.length ? Math.max(...picked) : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickedKey]);
  // "My price": back to your own selling price (plus the account's markup) on these accounts.
  const useMine = (list: SummaryAccount[]) => {
    const next: Record<number, Target> = { ...targets };
    for (const a of list) next[a.id] = { pct: "", gbp: "", price: "", last: "pct" };
    setTargets(next);
    try {
      saveTargets(next);
    } catch {}
  };

  return (
    <div className="stack">
      <input type="hidden" name="target_prices" value={JSON.stringify(saved)} />
      {inputs}
      {v.price == null && <p className="hint" style={{ margin: 0 }}>Type the selling price, or a target margin: the price fills in by itself. Weight and size set the postage band.</p>}
      <div className="hint">
        Postage: <strong>{isRoyalMail(band.key) ? "Royal Mail Tracked 48" : "Evri"} {band.label} £{postage[band.key].toFixed(2)}</strong> + packaging £{postage.packaging_cost.toFixed(2)} ({v.weight ? band.why : "add the weight for the right band"}). <a href="/settings/shipping/costs">Postage costs</a>
      </div>
      <div className="row ai-price-bar">
        <button type="button" className="secondary" onClick={findPrices} disabled={ai.busy}>{ai.busy ? "Looking up prices on each marketplace... about a minute" : ai.res?.ok ? "Look up the AI prices again" : "Find AI suggested prices"}</button>
        {v.price != null && <button type="button" className="secondary" title="Back to your own selling price on every account, whatever was picked before" onClick={() => useMine(accounts)}>Use my price</button>}
        {withAi.length > 0 && (
          <>
            <button type="button" className="secondary" onClick={() => useAi(withAi, "low")}>Use each account&apos;s cheaper end</button>
            <button type="button" onClick={() => useAi(withAi)}>Use each account&apos;s AI price</button>
            <button type="button" className="secondary" onClick={() => useAi(withAi, "high")}>Use each account&apos;s dearer end</button>
          </>
        )}
        <span className="hint">
          {ai.res && !ai.res.ok
            ? <span className="error">{ai.res.error}</span>
            : ai.res?.ok
              ? `A price for every account, from what similar new items sell for now on each marketplace, for "${ai.res.product}". Pick your own price, the cheaper end, the AI price or the dearer end on a row, or use the buttons above to do it for every account.`
              : "The AI looks up what similar items sell for on each marketplace you sell on, and suggests a price for every account. Nothing changes until you press Use."}
        </span>
      </div>
      <div className="table-scroll">
        <table className="profit-table">
          <thead><tr><th>Account</th><th>Price</th><th>My price or AI suggested price</th><th>Fees</th><th>VAT</th><th>Cost</th><th>Postage + pack</th><th>Profit</th><th>Margin</th><th>Target margin (%)</th><th>Target margin (£)</th></tr></thead>
          <tbody>
            <tr className="tgt-all">
              <td colSpan={9}><strong>All channels</strong> <span className="hint">Type a target here to set it and the prices for every channel. You can still change any channel below.</span></td>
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
                    {t.last === "price" && want != null
                      ? <div className="hint">AI price <button type="button" className="linklike" onClick={() => setT(a.id, { pct: "", gbp: "", last: "pct" })}>undo</button></div>
                      : hasTarget && (v.cost == null ? <div className="hint">add the cost</div> : want == null ? <div className="hint error">target too high</div> : <div className="hint">from target</div>)}
                  </td>
                  <td className="ai-price">
                    {(() => {
                      const s = aiFor(a);
                      // "My price": your own selling price with this account's markup, in use when nothing else is picked or targeted.
                      const mine = v.price == null ? null : markupPrice(v.price, a.markup);
                      const mineInUse = t.last !== "price" && !hasTarget;
                      const myOpt = mine == null ? null : mineInUse
                        ? <span key="mine" className="badge approved" title="Your own selling price">My £{mine.toFixed(2)} in use</span>
                        : <button key="mine" type="button" className="secondary small" title="Use your own selling price" onClick={() => useMine([a])}>My £{mine.toFixed(2)}</button>;
                      if (!s) return myOpt ? <div className="row ai-ends" style={{ gap: 4, flexWrap: "nowrap" }}>{myOpt}{ai.busy && <span className="hint">...</span>}</div> : <span className="hint">{ai.busy ? "..." : "-"}</span>;
                      const at = calcProfit({ price: s.price, postageCharged: a.fees.postage_charge, cost: v.cost, weightG: v.weight ?? 0, fees: a.fees, postage, parcel: band.key });
                      const inUse = (n: number) => t.last === "price" && Number(t.price) === n;
                      const opt = (end: End, label: string) => {
                        const n = pick(s, end);
                        return inUse(n)
                          ? <span key={end} className="badge approved" title={label}>£{n.toFixed(2)} in use</span>
                          : <button key={end} type="button" className={`${end === "price" ? "" : "secondary "}small`} title={`Use the ${label}`} onClick={() => useAi([a], end)}>£{n.toFixed(2)}</button>;
                      };
                      const range = s.low != null && s.high != null && s.low < s.high;
                      return (
                        <>
                          <div className="row ai-ends" style={{ gap: 4, flexWrap: "nowrap" }}>
                            {myOpt}
                            {range && s.low !== s.price && opt("low", "cheaper end")}
                            {opt("price", "AI price")}
                            {range && s.high !== s.price && opt("high", "dearer end")}
                          </div>
                          <div className="hint" title={[s.why, ...s.sources].join("\n")}>
                            {`${mine != null ? "My price, " : ""}${range ? "cheaper end, AI price, dearer end" : "AI price"}. `}
                            {at.profit != null ? <span className={at.profit < 0 ? "error" : ""}>AI price profit £{at.profit.toFixed(2)}{at.margin != null ? ` (${at.margin}%)` : ""}</span> : "Add the cost for profit"}
                          </div>
                          {s.sources[0] && <div className="hint"><a href={s.sources[0]} target="_blank" rel="noreferrer">Where it was found</a></div>}
                        </>
                      );
                    })()}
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
