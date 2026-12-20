import { PageTabs, WATCH_TABS } from "@/components/PageTabs";
import { db } from "@/lib/db";
import { currentPrice, listWatched, priceLog, repriceSettings, targetFor } from "@/lib/competitors";
import { MARKETPLACES, marketplaceLabel } from "@/lib/channels";
import {
  addCompetitorsAction, checkNowAction, competitorMarketplaceAction, manualPriceAction, removeCompetitorAction, resetAccountPriceAction,
  saveAccountRuleAction, saveRuleAction, turnOnAction, unwatchSkuAction, useAccountPriceAction, watchSkuAction,
} from "@/app/competitor-actions";
import { SubmitButton } from "@/components/SubmitButton";
import { ConfirmButton } from "@/components/ConfirmButton";
import { ChannelMark } from "@/components/Brand";
import { AccountPriceChips } from "@/components/AccountPriceChips";

export const dynamic = "force-dynamic";

const gbp = (n: number | null | undefined) => (n == null ? "-" : `£${n.toFixed(2)}`);

export default async function PriceWatchPage({ searchParams }: { searchParams: Promise<{ sku?: string; msg?: string; bad?: string }> }) {
  const sp = await searchParams;
  const watched = listWatched();
  const current = watched.find((w) => String(w.product_id) === sp.sku) ?? null;
  const skus = db().prepare(`SELECT sku FROM products WHERE status != 'generating' ORDER BY sku LIMIT 3000`).all() as { sku: string }[];
  const log = current ? priceLog(current.product_id) : [];
  const rs = repriceSettings();
  const channels = current ? [...new Set(current.accounts.map((a) => a.channel))] : [];
  const anyMove = current?.accounts.some((a) => {
    const t = targetFor(current, a);
    return a.enabled && t.price != null && t.price !== currentPrice(a);
  });
  return (
    <>
      <PageTabs items={WATCH_TABS} current="/price-watch" />
      <div className="spread">
        <h1>Price Watch</h1>
        <span className="hint">Always on: every account gets its own price, £{rs.beatBy.toFixed(2)} under the cheapest competitor on that marketplace, never below £{rs.minProfit.toFixed(2)} profit after every cost.</span>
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
            <thead><tr><th>SKU</th><th>Lowest you go</th><th>Price on each account (now → suggested)</th><th>Mode</th><th>Last check</th></tr></thead>
            <tbody>
              {watched.map((w) => (
                <tr key={w.product_id} className={current?.product_id === w.product_id ? "selected" : ""}>
                  <td><a href={`/price-watch?sku=${w.product_id}#rule`}><strong>{w.sku}</strong></a><div className="hint">{w.title}</div></td>
                  <td>{w.floor_price != null ? gbp(w.floor_price) : w.cost_price == null && w.accounts.every((a) => a.profit_floor == null) ? <span className="badge error">Add cost price</span> : <span className="hint">£{rs.minProfit.toFixed(2)} profit</span>}</td>
                  <td><AccountPriceChips w={w} /></td>
                  <td><span className={`badge ${w.mode === "auto" ? "approved" : w.mode === "off" ? "error" : ""}`}>{w.mode === "auto" ? "Auto" : w.mode === "off" ? "Off" : "Suggest"}</span></td>
                  <td className="hint">{w.last_run ? `${w.last_run} UTC` : "Not yet"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="muted">No SKUs watched yet. Add one above, or from Price check on the home page.</p>}

      {current && (
        <div className="stack" id="rule">
          <h2 style={{ marginBottom: 0 }}>{current.sku} <span className="muted" style={{ fontWeight: 400 }}>{current.title}</span></h2>
          <div className="grid2">
            <form action={saveRuleAction} className="card stack">
              <input type="hidden" name="id" value={current.product_id} />
              <h3 style={{ margin: 0 }}>Price rule (every account)</h3>
              <div className="grid2">
                <label>
                  Lowest price you will go to (£)
                  <input name="floor" inputMode="decimal" defaultValue={current.floor_price ?? ""} placeholder={`blank: £${rs.minProfit.toFixed(2)} profit`} />
                  <span className="hint">Blank: each account goes down to the price that still leaves £{rs.minProfit.toFixed(2)} profit after cost, fees, VAT, postage and packaging (shown per account below).</span>
                </label>
                <label>
                  Highest price (£)
                  <input name="ceiling" inputMode="decimal" defaultValue={current.ceiling_price ?? ""} placeholder="optional" />
                  <span className="hint">When competitors are dearer, the price rises to this at most.</span>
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
                  Check competitor links every
                  <select name="every_hours" defaultValue={String(current.every_hours)}>
                    {[1, 2, 3, 6, 12, 24].map((h) => <option key={h} value={h}>{h} hour{h > 1 ? "s" : ""}</option>)}
                  </select>
                </label>
              </div>
              <label className="row" style={{ flexDirection: "row", fontWeight: 400 }}>
                <input type="checkbox" name="use_ai" defaultChecked={!!current.use_ai} style={{ width: "auto", flex: "none" }} /> <span>AI market check: the AI searches each marketplace for the same item and counts the cheapest prices it finds as competitors</span>
              </label>
              <label>
                AI market check every
                <select name="ai_every_hours" defaultValue={String(current.ai_every_hours)}>
                  {[6, 12, 24, 48, 168].map((h) => <option key={h} value={h}>{h === 168 ? "week" : `${h} hours`}</option>)}
                </select>
                <span className="hint">Each AI check uses your AI key (web search), so it runs less often than the link checks.</span>
              </label>
              <label className="row" style={{ flexDirection: "row", fontWeight: 400 }}>
                <input type="checkbox" name="match_postage" defaultChecked={!!current.match_postage} style={{ width: "auto" }} /> Compare price + postage (your listings have free postage)
              </label>
              <label>
                When a competitor changes price
                <select name="mode" defaultValue={current.mode}>
                  <option value="suggest">Suggest the new price; I press Use</option>
                  <option value="auto">Change my price on each account automatically</option>
                </select>
                <span className="hint">Automatic changes never go below the lowest price.</span>
              </label>
              <div className="row">
                <SubmitButton pending="Saving...">Save rule</SubmitButton>
                {current.mode === "off"
                  ? <SubmitButton className="secondary" formAction={turnOnAction} pending="...">Turn price check on</SubmitButton>
                  : <ConfirmButton className="danger-outline" formAction={unwatchSkuAction} message={`Turn the price check off for ${current.sku}? Every account goes back to its normal price.`}>Turn off for this SKU</ConfirmButton>}
              </div>
            </form>

            <div className="card stack">
              <h3 style={{ margin: 0 }}>Now</h3>
              <table>
                <tbody>
                  <tr><th>Last check</th><td className="hint">{current.last_run ? `${current.last_run} UTC. ${current.last_note ?? ""}` : "Not yet"}</td></tr>
                  <tr><th>AI market check</th><td className="hint">{!current.use_ai ? "Off" : current.ai_checked_at ? `${current.ai_checked_at} UTC` : "Not yet"}</td></tr>
                  {current.cost_price != null && <tr><th>Cost</th><td>{gbp(current.cost_price)}</td></tr>}
                </tbody>
              </table>
              <div className="row">
                <form action={checkNowAction}><input type="hidden" name="id" value={current.product_id} /><SubmitButton className="secondary" pending="Checking...">Check links now</SubmitButton></form>
                {!!current.use_ai && <form action={checkNowAction}><input type="hidden" name="id" value={current.product_id} /><input type="hidden" name="market" value="1" /><SubmitButton className="secondary" pending="The AI is searching (about a minute)...">Check links + AI market now</SubmitButton></form>}
                {anyMove && <form action={useAccountPriceAction}><input type="hidden" name="id" value={current.product_id} /><input type="hidden" name="account" value="all" /><SubmitButton pending="Changing...">Use every suggested price</SubmitButton></form>}
              </div>
              <span className="hint">A new price goes to that account only, and is sent straight away where the product is live.</span>
            </div>
          </div>

          <div className="card stack">
            <h3 style={{ margin: 0 }}>Each account</h3>
            {current.accounts.length === 0 ? <p className="muted">This product is not on any selling account yet. Tick accounts on the product page.</p> : (
              <div className="table-scroll">
                <table>
                  <thead><tr><th>Account</th><th>Price now</th><th>Cheapest competitor there</th><th>Suggested</th><th>Own lowest / highest (£)</th><th></th></tr></thead>
                  <tbody>
                    {current.accounts.map((a) => {
                      const t = targetFor(current, a);
                      const now = currentPrice(a);
                      const differs = t.price != null && t.price !== now;
                      return (
                        <tr key={a.account_id} className={a.enabled ? "" : "muted"}>
                          <td><span className="row" style={{ gap: 6 }}><ChannelMark channel={a.channel} size={16} /><strong>{a.name}</strong></span><div className="hint">{a.status === "listed" ? (a.connected ? "Live" : "Live (file)") : "Not published yet"}</div></td>
                          <td><strong>{gbp(now)}</strong><div className="hint">{a.price != null ? `set by price check${a.changed_at ? ` ${a.changed_at} UTC` : ""}` : "normal price"}</div></td>
                          <td>{t.cheapest ? <>{t.cheapest.url ? <a href={t.cheapest.url} target="_blank" rel="noreferrer">{gbp(t.cheapest.total)}</a> : gbp(t.cheapest.total)} <span className="hint">{t.cheapest.label}</span></> : <span className="muted">none yet</span>}</td>
                          <td>
                            <strong style={differs ? { color: t.price! < (now ?? 0) ? "var(--bad)" : "var(--ok)" } : undefined}>{a.enabled ? gbp(t.price) : "left out"}</strong>
                            {a.enabled && <div className="hint">{a.note ?? t.note}</div>}
                          </td>
                          <td>
                            <form action={saveAccountRuleAction} className="row" style={{ gap: 4, flexWrap: "nowrap" }}>
                              <input type="hidden" name="id" value={current.product_id} />
                              <input type="hidden" name="account" value={a.account_id} />
                              <label className="row" style={{ flexDirection: "row", fontWeight: 400, gap: 4 }} title="Include this account in the price check"><input type="checkbox" name="enabled" defaultChecked={!!a.enabled} style={{ width: "auto" }} />on</label>
                              <input name="floor" inputMode="decimal" defaultValue={a.floor_price ?? ""} placeholder={current.floor_price != null ? current.floor_price.toFixed(2) : a.profit_floor != null ? a.profit_floor.toFixed(2) : "lowest"} title={a.profit_floor != null ? `£${a.profit_floor.toFixed(2)} leaves £${rs.minProfit.toFixed(2)} profit on this account` : "Add a cost price for the profit floor"} style={{ width: 72 }} />
                              <input name="ceiling" inputMode="decimal" defaultValue={a.ceiling_price ?? ""} placeholder={current.ceiling_price != null ? current.ceiling_price.toFixed(2) : "highest"} style={{ width: 72 }} />
                              <button className="secondary" style={{ padding: "4px 10px" }}>Save</button>
                            </form>
                          </td>
                          <td>
                            <div className="row" style={{ gap: 4, flexWrap: "nowrap" }}>
                              {a.enabled && differs && <form action={useAccountPriceAction}><input type="hidden" name="id" value={current.product_id} /><input type="hidden" name="account" value={a.account_id} /><SubmitButton pending="...">Use {gbp(t.price)}</SubmitButton></form>}
                              {a.price != null && <form action={resetAccountPriceAction}><input type="hidden" name="id" value={current.product_id} /><input type="hidden" name="account" value={a.account_id} /><button className="secondary" style={{ padding: "4px 10px" }} title={`Back to the normal price ${gbp(a.base_price)}`}>Normal price</button></form>}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {!!current.use_ai && (
            <div className="card stack">
              <h3 style={{ margin: 0 }}>AI market check</h3>
              {channels.length === 0 ? <p className="muted">Runs once the product is on a selling account.</p> : (
                <table>
                  <thead><tr><th>Marketplace</th><th>Cheapest normal price</th><th>Middle</th><th>Dearest</th><th>What it found</th></tr></thead>
                  <tbody>
                    {channels.map((c) => {
                      const m = current.marketData[c];
                      return (
                        <tr key={c}>
                          <td><span className="row" style={{ gap: 6 }}><ChannelMark channel={c} size={16} />{marketplaceLabel(c)}</span></td>
                          <td><strong>{gbp(m?.low)}</strong></td>
                          <td>{gbp(m?.middle)}</td>
                          <td>{gbp(m?.high)}</td>
                          <td className="hint">{m ? <>{m.why} {m.sources.map((s, i) => <a key={s} href={s} target="_blank" rel="noreferrer" style={{ marginRight: 6 }}>[{i + 1}]</a>)} <span>({m.at} UTC)</span></> : "Not checked yet."}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
              <span className="hint">eBay is read from eBay&apos;s own search (your listing left out). Other marketplaces are found by the AI searching the web. Exact competitor links below are more reliable: add them for the sellers you really compete with.</span>
            </div>
          )}

          <div className="card stack">
            <h3 style={{ margin: 0 }}>Competitor links ({current.competitors.length})</h3>
            {current.competitors.length > 0 && (
              <div className="table-scroll">
                <table>
                  <thead><tr><th>Competitor</th><th>Counts for</th><th>Price</th><th>Postage</th><th>Checked</th><th>Type a price</th><th></th></tr></thead>
                  <tbody>
                    {current.competitors.map((c) => (
                      <tr key={c.id}>
                        <td><a href={c.url} target="_blank" rel="noreferrer">{c.label}</a>{c.error && <div className="error" style={{ fontSize: 12 }}>{c.error}</div>}</td>
                        <td>
                          <form action={competitorMarketplaceAction} className="row" style={{ gap: 4, flexWrap: "nowrap" }}>
                            <input type="hidden" name="id" value={current.product_id} />
                            <input type="hidden" name="cid" value={c.id} />
                            <select name="marketplace" defaultValue={c.marketplace ?? ""} style={{ width: "auto" }}>
                              <option value="">Every account</option>
                              {MARKETPLACES.map((m) => <option key={m.key} value={m.key}>{m.label} accounts</option>)}
                            </select>
                            <button className="secondary" style={{ padding: "4px 8px" }}>Save</button>
                          </form>
                        </td>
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
              <label>
                Counts for
                <select name="marketplace" defaultValue="auto" style={{ width: "auto" }}>
                  <option value="auto">Found from the link (eBay link → eBay accounts; other websites → every account)</option>
                  <option value="">Every account</option>
                  {MARKETPLACES.map((m) => <option key={m.key} value={m.key}>{m.label} accounts</option>)}
                </select>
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
                      <td>{l.kind === "ours" ? <strong>Your price{l.account_name ? ` on ${l.account_name}` : ""} changed</strong> : `${l.label ?? "Competitor"} price`}</td>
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
