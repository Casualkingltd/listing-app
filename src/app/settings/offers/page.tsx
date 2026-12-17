import { SettingsShell } from "@/components/SettingsShell";
import { SubmitButton } from "@/components/SubmitButton";
import { marketplaceLabel } from "@/lib/channels";
import { ebayCanManageOffers } from "@/lib/connectors/ebay";
import { getSettings } from "@/lib/settings";
import { ebayPlan, getOffers, marginsFor, offerAccounts, offerStates, tierText } from "@/lib/offers";
import { resyncOffersAction, saveOffersAction } from "./actions";

export const dynamic = "force-dynamic";

const when = (iso?: string | null) => (iso ? new Date(iso).toLocaleString("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");

export default async function OffersPage({ searchParams }: { searchParams: Promise<{ saved?: string; synced?: string; err?: string }> }) {
  const sp = await searchParams;
  const cfg = getOffers();
  const accounts = offerAccounts();
  const states = offerStates();
  const plan = ebayPlan(cfg.tiers);
  const rows = Array.from({ length: Math.max(6, cfg.tiers.length + 2) }, (_, i) => cfg.tiers[i] ?? null);
  const margins = cfg.on || cfg.tiers.length ? accounts.flatMap((a) => marginsFor(a, cfg)) : [];
  const low = margins.filter((m) => m.low).sort((a, b) => (a.worst ?? 0) - (b.worst ?? 0));
  const noCost = new Set(margins.filter((m) => m.worst == null).map((m) => m.productId)).size;
  const brand = getSettings().amazon_brand;
  const byChannel = (c: string) => accounts.filter((a) => a.channel === c);

  return (
    <SettingsShell title="Multi-buy offers" intro="Buyers save more the more they buy, on every channel. Existing listings and new ones." saved={!!sp.saved}>
      {sp.synced && <p className="ok">Checked with eBay.</p>}
      {sp.err && <p className="warn">Not saved: {sp.err}</p>}

      <form action={saveOffersAction} className="stack">
        <div className="card stack">
          <h2 style={{ marginTop: 0 }}>Offers</h2>
          <label className="row" style={{ flexDirection: "row", fontWeight: 400 }}>
            <input type="checkbox" name="on" value="1" defaultChecked={cfg.on} style={{ width: "auto" }} /> <strong>Offers on</strong>
          </label>
          <table style={{ maxWidth: 520 }}>
            <thead>
              <tr><th>Buyer buys at least</th><th>Saves</th></tr>
            </thead>
            <tbody>
              {rows.map((t, i) => (
                <tr key={i}>
                  <td><input name={`qty_${i}`} type="number" min={2} max={50} defaultValue={t?.qty ?? ""} placeholder="items" style={{ width: 110 }} /> items</td>
                  <td><input name={`pct_${i}`} type="number" min={1} max={80} step="0.5" defaultValue={t?.pct ?? ""} placeholder="%" style={{ width: 90 }} /> %</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="hint" style={{ margin: 0 }}>Leave a row empty to remove that tier. Each bigger quantity must save more than the one before.</p>
          {cfg.tiers.length > 0 && (
            <div>
              <p className="hint" style={{ margin: "0 0 6px" }}>What buyers see:</p>
              <div className="stack" style={{ gap: 4 }}>
                {cfg.tiers.map((t) => (
                  <div key={t.qty}><span className="badge listed">Save {t.pct}%</span> on any {t.qty} qualifying items</div>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="card stack">
          <h2 style={{ marginTop: 0 }}>Profit check</h2>
          <div className="grid2">
            <label>
              Lowest margin an offer may leave (%)
              <input name="min_margin" type="number" step="0.5" defaultValue={cfg.minMargin} />
              <span className="hint">For products with a target margin of their own (Add product → profit), that target is used instead.</span>
            </label>
          </div>
          <label className="row" style={{ flexDirection: "row", fontWeight: 400 }}>
            <input type="checkbox" name="skip_low" value="1" defaultChecked={cfg.skipLow} style={{ width: "auto" }} /> Leave out products that would go below their margin
          </label>
          <p className="hint" style={{ margin: 0 }}>
            Worked out per order: the discounted price for that many items, the account&apos;s fees, the cost price for each item and the postage for their total weight.
            Leaving products out works for eBay when the offer covers ListFlow&apos;s listings only (below), and for the Amazon and TikTok product lists.
          </p>
        </div>

        <div className="card stack">
          <h2 style={{ marginTop: 0 }}>Accounts</h2>
          {accounts.length === 0 && <p className="muted">No eBay, Amazon or TikTok accounts yet.</p>}
          {accounts.map((a) => (
            <label key={a.id} className="row" style={{ flexDirection: "row", fontWeight: 400 }}>
              <input type="checkbox" name={`acc_${a.id}`} value="1" defaultChecked={!cfg.off.includes(a.id)} style={{ width: "auto" }} /> {marketplaceLabel(a.channel)}: {a.name}
            </label>
          ))}
          <h3 style={{ marginBottom: 0 }}>Which eBay listings</h3>
          <label className="row" style={{ flexDirection: "row", fontWeight: 400 }}>
            <input type="radio" name="ebay_scope" value="all" defaultChecked={cfg.ebayScope === "all"} style={{ width: "auto" }} /> Every listing in the shop. New listings join by themselves, also ones not made in ListFlow.
          </label>
          <label className="row" style={{ flexDirection: "row", fontWeight: 400 }}>
            <input type="radio" name="ebay_scope" value="listflow" defaultChecked={cfg.ebayScope === "listflow"} style={{ width: "auto" }} /> Only listings published from ListFlow. New ones are added within 10 minutes, and low-margin products can be left out.
          </label>
        </div>

        <div className="row">
          <SubmitButton pending="Saving and sending to eBay...">Save</SubmitButton>
        </div>
      </form>

      <div className="card stack">
        <h2 style={{ marginTop: 0 }}>eBay</h2>
        <p className="hint" style={{ margin: 0 }}>ListFlow sets these up in eBay&apos;s Discounts Manager and keeps them running.</p>
        {plan.notes.map((n) => <p key={n} className="hint" style={{ margin: 0 }}>{n}</p>)}
        {byChannel("ebay").length === 0 && <p className="muted">No eBay accounts.</p>}
        {byChannel("ebay").map((a) => {
          const st = states[String(a.id)];
          const on = cfg.on && !cfg.off.includes(a.id);
          return (
            <div key={a.id} style={{ borderTop: "1px solid var(--line)", paddingTop: 10 }}>
              <strong>{a.name}</strong>{" "}
              {!a.connected ? (
                <span className="badge">Not connected</span>
              ) : st?.error ? (
                <span className="badge error">Problem</span>
              ) : on && (st?.volumeIds?.length || st?.orderIds?.length) ? (
                <span className="badge listed">Running</span>
              ) : (
                <span className="badge">Off</span>
              )}
              {st?.ok_at && <span className="muted"> · last sent {when(st.ok_at)}</span>}
              {on && st?.listings != null && <span className="muted"> · {st.listings} listing{st.listings === 1 ? "" : "s"}</span>}
              {a.connected && !ebayCanManageOffers(a.id) && (
                <p className="warn" style={{ margin: "8px 0 0" }}>Press <strong>Connect</strong> again on this account (Settings → Channels and integration) and accept, so ListFlow may manage its discounts.</p>
              )}
              {st?.error && <p className="warn" style={{ margin: "8px 0 0" }}>{st.error}</p>}
            </div>
          );
        })}
        {byChannel("ebay").length > 0 && (
          <form action={resyncOffersAction}>
            <SubmitButton className="secondary" pending="Checking...">Check with eBay now</SubmitButton>
          </form>
        )}
        <p className="hint" style={{ margin: 0 }}>Multi-buy shows on listings with more than one in stock. A shop subscription is needed to see the discounts under Seller Hub → Marketing.</p>
      </div>

      <div className="card stack">
        <h2 style={{ marginTop: 0 }}>Amazon</h2>
        <p className="hint" style={{ margin: 0 }}>Amazon does not let other software create promotions, so this is done once in Seller Central for each account. It takes about five minutes.</p>
        <ol style={{ margin: 0, paddingLeft: 20, lineHeight: 1.7 }}>
          <li>Seller Central → <strong>Advertising → Promotions</strong> → <strong>Percentage Off</strong> → Create.</li>
          <li>
            Buyer purchases <strong>At least this quantity of items</strong>, then add a tier for each line:{" "}
            {cfg.tiers.map((t) => `${t.qty} items, ${t.pct}% off`).join("; ") || "set your tiers above first"}.
          </li>
          <li>
            Purchased items: <strong>Create a new product selection</strong>.{" "}
            {brand ? <>Choose <strong>Brand</strong> and type <strong>{brand}</strong> so new listings join by themselves, or</> : "Choose"}{" "}
            <strong>SKU list</strong> and paste the SKUs from the download below.
          </li>
          <li>Set the end date as far ahead as Amazon allows, and tick to show the offer on the product page.</li>
        </ol>
        {byChannel("amazon").map((a) => (
          <div key={a.id} className="row">
            <strong>{a.name}</strong>
            <a className="button secondary" href={`/settings/offers/skus?account=${a.id}`}>Download SKU list</a>
          </div>
        ))}
        {!brand && byChannel("amazon").length > 0 && <p className="hint" style={{ margin: 0 }}>With a SKU list, new listings must be added to the product selection by hand. Download the list again after publishing.</p>}
      </div>

      <div className="card stack">
        <h2 style={{ marginTop: 0 }}>TikTok Shop</h2>
        <p className="hint" style={{ margin: 0 }}>
          TikTok&apos;s promotions API covers price cuts and flash sales, not &quot;buy more, save more&quot;, so this is set up by hand. In TikTok Seller Center → <strong>Marketing → Promotions</strong>, create a
          multi-buy / buy more save more promotion with the same tiers ({cfg.tiers.map(tierText).join(", ") || "set your tiers above first"}) and add your products.
          If you cannot find it, ask TikTok seller support whether it is open to your shop.
        </p>
        {byChannel("tiktok").map((a) => (
          <div key={a.id} className="row">
            <strong>{a.name}</strong>
            <a className="button secondary" href={`/settings/offers/skus?account=${a.id}`}>Download SKU list</a>
          </div>
        ))}
      </div>

      <div className="card stack">
        <h2 style={{ marginTop: 0 }}>Products below their margin</h2>
        {noCost > 0 && <p className="hint" style={{ margin: 0 }}>{noCost} listed product{noCost === 1 ? " has" : "s have"} no cost price, so {noCost === 1 ? "it" : "they"} cannot be checked.</p>}
        {low.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>{margins.length ? "None. Every checked listing keeps its margin at every tier." : "Nothing listed yet."}</p>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>SKU</th><th>Account</th><th>Price</th><th>Floor</th>
                  {cfg.tiers.map((t) => <th key={t.qty}>{t.qty} items −{t.pct}%</th>)}
                </tr>
              </thead>
              <tbody>
                {low.slice(0, 200).map((r) => (
                  <tr key={`${r.productId}:${r.accountId}`}>
                    <td><a href={`/products/${r.productId}`}>{r.sku}</a><div className="muted" style={{ fontSize: 12 }}>{r.title.slice(0, 60)}</div></td>
                    <td>{r.account}</td>
                    <td>{r.price != null ? `£${r.price.toFixed(2)}` : ""}</td>
                    <td>{r.floor}%</td>
                    {r.tiers.map((t) => (
                      <td key={t.qty} style={{ color: t.margin != null && t.margin < r.floor ? "var(--bad)" : undefined }}>
                        {t.margin != null ? `${t.margin}%` : ""}
                        {t.profit != null && <div className="muted" style={{ fontSize: 12 }}>£{t.profit.toFixed(2)}</div>}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {low.length > 0 && <p className="hint" style={{ margin: 0 }}>{cfg.skipLow ? "These are left out of the ListFlow-listings eBay offer and the SKU lists." : "These are still in the offers. Tick “Leave out products...” above to leave them out."} Raise the price or the cost on the product to bring them back.</p>}
      </div>
    </SettingsShell>
  );
}
