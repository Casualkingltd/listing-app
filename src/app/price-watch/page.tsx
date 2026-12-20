import { PageTabs, WATCH_TABS } from "@/components/PageTabs";
import { db } from "@/lib/db";
import { listWatched, priceLog, targetPrice } from "@/lib/competitors";
import { addCompetitorsAction, checkNowAction, manualPriceAction, removeCompetitorAction, saveRuleAction, unwatchSkuAction, useSuggestedAction, watchSkuAction } from "@/app/competitor-actions";
import { SubmitButton } from "@/components/SubmitButton";
import { ConfirmButton } from "@/components/ConfirmButton";

export const dynamic = "force-dynamic";

const gbp = (n: number | null | undefined) => (n == null ? "-" : `£${n.toFixed(2)}`);

export default async function PriceWatchPage({ searchParams }: { searchParams: Promise<{ sku?: string; msg?: string; bad?: string }> }) {
  const sp = await searchParams;
  const watched = listWatched();
  const current = watched.find((w) => String(w.product_id) === sp.sku) ?? null;
  const skus = db().prepare(`SELECT sku FROM products WHERE status != 'generating' ORDER BY sku LIMIT 3000`).all() as { sku: string }[];
  const t = current ? targetPrice(current) : null;
  const log = current ? priceLog(current.product_id) : [];
  return (
    <>
      <PageTabs items={WATCH_TABS} current="/price-watch" />
      <div className="spread">
        <h1>Price Watch</h1>
        <span className="hint">Watch competitors for each SKU and move your price with them, never below your lowest price.</span>
      </div>
      {sp.msg && <p className={sp.bad ? "warn" : "ok"}>{sp.msg}</p>}

      <form action={watchSkuAction} className="card row">
        <label style={{ flex: 1 }}>
          Watch a SKU
          <input name="sku" list="all-skus" placeholder="Type or pick a SKU, e.g. SW-Hoodie-BLK-S" required />
          <datalist id="all-skus">{skus.map((s) => <option key={s.sku} value={s.sku} />)}</datalist>
        </label>
        <SubmitButton pending="Adding...">Watch</SubmitButton>
      </form>

      {watched.length > 0 ? (
        <div className="card" style={{ padding: 0 }}>
          <table className="profit-table">
            <thead><tr><th>SKU</th><th>Your price</th><th>Cheapest competitor</th><th>Target</th><th>Lowest you go</th><th>Competitors</th><th>Mode</th><th>Last check</th></tr></thead>
            <tbody>
              {watched.map((w) => {
                const x = targetPrice(w);
                const below = x.price != null && w.sell_price != null && x.price < w.sell_price;
                return (
                  <tr key={w.product_id} className={current?.product_id === w.product_id ? "selected" : ""}>
                    <td><a href={`/price-watch?sku=${w.product_id}#rule`}><strong>{w.sku}</strong></a><div className="hint">{w.title}</div></td>
                    <td>{gbp(w.sell_price)}</td>
                    <td>{x.cheapest ? <>{gbp(x.cheapest.price! + (w.match_postage ? x.cheapest.postage ?? 0 : 0))} <span className="hint">{x.cheapest.label}</span></> : <span className="muted">-</span>}</td>
                    <td className={below ? "error" : ""}>{gbp(x.price)}</td>
                    <td>{w.floor_price == null ? <span className="badge error">Not set</span> : gbp(w.floor_price)}</td>
                    <td>{w.competitors.length}</td>
                    <td><span className={`badge ${w.mode === "auto" ? "approved" : ""}`}>{w.mode === "auto" ? "Auto" : "Suggest"}</span></td>
                    <td className="hint">{w.last_run ? `${w.last_run} UTC` : "Not yet"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : <p className="muted">No SKUs watched yet. Add one above.</p>}

      {current && (
        <div className="stack" id="rule">
          <h2 style={{ marginBottom: 0 }}>{current.sku} <span className="muted" style={{ fontWeight: 400 }}>{current.title}</span></h2>
          <div className="grid2">
            <form action={saveRuleAction} className="card stack">
              <input type="hidden" name="id" value={current.product_id} />
              <h3 style={{ margin: 0 }}>Price rule</h3>
              <div className="grid2">
                <label className="required">
                  Lowest price you will go to (£)
                  <input name="floor" inputMode="decimal" defaultValue={current.floor_price ?? ""} placeholder={current.cost_price ? `cost is £${current.cost_price.toFixed(2)}` : "e.g. 14.99"} />
                  <span className="hint">Your price never goes below this.</span>
                </label>
                <label>
                  Highest price (£)
                  <input name="ceiling" inputMode="decimal" defaultValue={current.ceiling_price ?? ""} placeholder="optional" />
                  <span className="hint">When competitors are dearer, it rises to this at most.</span>
                </label>
                <label>
                  Beat the cheapest by
                  <div className="wt">
                    <input name="beat_by" inputMode="decimal" defaultValue={current.beat_by} />
                    <select name="beat_unit" defaultValue={current.beat_unit}><option value="gbp">£</option><option value="pct">%</option></select>
                  </div>
                  <span className="hint">0 matches the cheapest price.</span>
                </label>
                <label>
                  Check every
                  <select name="every_hours" defaultValue={String(current.every_hours)}>
                    {[1, 2, 3, 6, 12, 24].map((h) => <option key={h} value={h}>{h} hour{h > 1 ? "s" : ""}</option>)}
                  </select>
                </label>
              </div>
              <label className="row" style={{ flexDirection: "row", fontWeight: 400 }}>
                <input type="checkbox" name="match_postage" defaultChecked={!!current.match_postage} style={{ width: "auto" }} /> Compare price + postage (your listings have free postage)
              </label>
              <label>
                When a competitor changes price
                <select name="mode" defaultValue={current.mode}>
                  <option value="suggest">Suggest the new price; I change it</option>
                  <option value="auto">Change my price automatically</option>
                </select>
              </label>
              <div className="row">
                <SubmitButton pending="Saving...">Save rule</SubmitButton>
                <ConfirmButton className="danger-outline" formAction={unwatchSkuAction} message={`Stop watching ${current.sku}? Its competitor links are removed.`}>Stop watching</ConfirmButton>
              </div>
            </form>

            <div className="card stack">
              <h3 style={{ margin: 0 }}>Now</h3>
              <table>
                <tbody>
                  <tr><th>Your price</th><td><strong>{gbp(current.sell_price)}</strong></td></tr>
                  <tr><th>Target</th><td><strong className={t?.price != null && current.sell_price != null && t.price < current.sell_price ? "error" : ""}>{gbp(t?.price)}</strong></td></tr>
                  <tr><th>Why</th><td className="hint">{t?.note}</td></tr>
                  {current.cost_price != null && t?.price != null && <tr><th>Before fees</th><td>{gbp(t.price - current.cost_price)} over cost</td></tr>}
                  <tr><th>Last check</th><td className="hint">{current.last_run ? `${current.last_run} UTC. ${current.last_note ?? ""}` : "Not yet"}</td></tr>
                </tbody>
              </table>
              <div className="row">
                <form action={checkNowAction}><input type="hidden" name="id" value={current.product_id} /><SubmitButton className="secondary" pending="Checking...">Check now</SubmitButton></form>
                {t?.price != null && t.price !== current.sell_price && (
                  <form action={useSuggestedAction}><input type="hidden" name="id" value={current.product_id} /><SubmitButton pending="Changing...">Use {gbp(t.price)} now</SubmitButton></form>
                )}
              </div>
              <span className="hint">A new price is saved and sent to every account where this SKU is live.</span>
            </div>
          </div>

          <div className="card stack">
            <h3 style={{ margin: 0 }}>Competitors ({current.competitors.length})</h3>
            {current.competitors.length > 0 && (
              <div className="table-scroll">
                <table>
                  <thead><tr><th>Competitor</th><th>Price</th><th>Postage</th><th>Checked</th><th>Type a price</th><th></th></tr></thead>
                  <tbody>
                    {current.competitors.map((c) => (
                      <tr key={c.id}>
                        <td><a href={c.url} target="_blank" rel="noreferrer">{c.label}</a>{c.error && <div className="error" style={{ fontSize: 12 }}>{c.error}</div>}</td>
                        <td><strong>{gbp(c.price)}</strong>{c.manual ? <span className="hint"> typed</span> : null}</td>
                        <td>{c.postage == null ? <span className="muted">-</span> : gbp(c.postage)}</td>
                        <td className="hint">{c.checked_at ? `${c.checked_at} UTC` : "Not yet"}</td>
                        <td>
                          <form action={manualPriceAction} className="row" style={{ gap: 4 }}>
                            <input type="hidden" name="id" value={current.product_id} />
                            <input type="hidden" name="cid" value={c.id} />
                            <input name="price" inputMode="decimal" placeholder="price" style={{ width: 70 }} />
                            <input name="postage" inputMode="decimal" placeholder="postage" style={{ width: 70 }} />
                            <button className="secondary" style={{ padding: "4px 10px" }}>Save</button>
                          </form>
                        </td>
                        <td>
                          <form action={removeCompetitorAction}>
                            <input type="hidden" name="id" value={current.product_id} />
                            <input type="hidden" name="cid" value={c.id} />
                            <button className="danger-outline" style={{ padding: "2px 8px" }} title="Remove">×</button>
                          </form>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <form action={addCompetitorsAction} className="stack">
              <input type="hidden" name="id" value={current.product_id} />
              <label>
                Add competitor links
                <textarea name="urls" rows={3} placeholder={"Paste as many as you like, one per line\nhttps://www.ebay.co.uk/itm/...\nhttps://www.amazon.co.uk/dp/..."} required />
                <span className="hint">The price is read from each page. Some sites (often Amazon) block automatic checks: type their price in the table instead and it is used until a check reads a new one.</span>
              </label>
              <div><SubmitButton className="secondary" pending="Adding...">Add links</SubmitButton></div>
            </form>
          </div>

          {log.length > 0 && (
            <div className="card stack">
              <h3 style={{ margin: 0 }}>History</h3>
              <table>
                <thead><tr><th>When (UTC)</th><th>What</th><th>From</th><th>To</th><th></th></tr></thead>
                <tbody>
                  {log.map((l) => (
                    <tr key={l.id}>
                      <td className="hint">{l.at}</td>
                      <td>{l.kind === "ours" ? <strong>Your price changed</strong> : `${l.label ?? "Competitor"} price`}</td>
                      <td>{gbp(l.old_price)}</td>
                      <td>{gbp(l.new_price)}</td>
                      <td className="hint">{l.note}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </>
  );
}
