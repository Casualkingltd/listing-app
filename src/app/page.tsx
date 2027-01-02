import Link from "next/link";
import { dashboard } from "@/lib/dashboard";
import { currentUser } from "@/lib/users";
import { marketplaceLabel } from "@/lib/channels";
import { ChannelMark } from "@/components/Brand";
import { listAccounts } from "@/lib/products";
import { db } from "@/lib/db";
import { currentPrice, listWatched, repriceSettings, watchEverything, targetFor, waitingSuggestions } from "@/lib/competitors";
import { quickFloorAction, quickWatchAction, repriceSettingsAction } from "@/app/competitor-actions";
import { AccountPriceChips } from "@/components/AccountPriceChips";
import { SubmitButton } from "@/components/SubmitButton";

export const dynamic = "force-dynamic";

const gbp = (n: number) => `£${n.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

function greeting() {
  const h = Number(new Date().toLocaleTimeString("en-GB", { timeZone: "Europe/London", hour: "2-digit", hour12: false }));
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

/** A number that leads somewhere: one job to do, with a status colour only when it needs attention. */
function Stat({ href, value, label, note, tone }: { href: string; value: string | number; label: string; note?: string; tone?: "bad" | "warn" | "ok" }) {
  return (
    <Link href={href} className={`dash-stat ${tone ? `tone-${tone}` : ""}`}>
      <span className="dash-stat-label">{label}</span>
      <strong className="dash-stat-value">{value}</strong>
      {note && <span className="dash-stat-note">{tone === "bad" && "⚠ "}{note}</span>}
    </Link>
  );
}

export default async function Dashboard({ searchParams }: { searchParams: Promise<{ pw?: string; pc?: string; pcbad?: string; denied?: string }> }) {
  const { pw, pc, pcbad, denied } = await searchParams;
  const rs = repriceSettings();
  watchEverything();
  const watched = listWatched();
  // Products whose price is about to move (or that need a cost price) first, then the rest.
  const shown = watched
    .map((w) => ({ w, moving: w.accounts.some((a) => a.enabled && targetFor(w, a).price != null && targetFor(w, a).price !== currentPrice(a)) || (w.cost_price == null && w.floor_price == null) }))
    .sort((a, b) => Number(b.moving) - Number(a.moving))
    .slice(0, 25);
  const priceWaiting = waitingSuggestions();
  const skus = db().prepare(`SELECT sku FROM products WHERE status != 'generating' ORDER BY sku LIMIT 3000`).all() as { sku: string }[];
  const user = await currentUser();
  const d = dashboard(14);
  const max = Math.max(1, ...d.series.map((s) => s.sales));
  const nice = Math.ceil(max / 10 ** Math.floor(Math.log10(max))) * 10 ** Math.floor(Math.log10(max));
  const ticks = [nice, nice / 2, 0];
  const margin = d.period.sales > 0 ? (d.period.profit / d.period.sales) * 100 : 0;
  // Every purchase order until its goods are booked in.
  const poOpen: [number, string][] = [[d.po.toSend, "to send"], [d.po.toPay, "to pay"], [d.po.toNotify, "to tell supplier"], [d.po.toCollect, "to collect"], [d.po.toArrive, "to arrive"]];
  const todo = [
    d.orders.overdue > 0 && { href: "/orders?status=overdue&period=all&sort=dispatch_asc", text: `${plural(d.orders.overdue, "order")} past the dispatch-by date`, tone: "bad" },
    d.channelProblems.length > 0 && { href: "/settings/integrations", text: `${plural(d.channelProblems.length, "channel")} not connected or failing to sync`, tone: "bad" },
    d.listings.errors > 0 && { href: "/products", text: `${plural(d.listings.errors, "listing")} failed to publish`, tone: "bad" },
    d.po.toSend > 0 && { href: "/purchasing?tab=send", text: `${plural(d.po.toSend, "purchase order")} ready to send`, tone: "warn" },
    d.po.toPay > 0 && { href: "/purchasing?tab=send", text: `${plural(d.po.toPay, "website order")} to pay`, tone: "warn" },
    d.stock.lowCount > 0 && { href: "/stock", text: `${plural(d.stock.lowCount, "SKU")} at 2 or fewer`, tone: "warn" },
    priceWaiting > 0 && { href: "/#price-check", text: `${plural(priceWaiting, "product")} the price check could not reprice`, tone: "warn" },
    d.listings.drafts > 0 && { href: "/products", text: `${plural(d.listings.drafts, "product")} waiting for approval`, tone: "warn" },
  ].filter(Boolean) as { href: string; text: string; tone: string }[];

  return (
    <>
      {denied && <p className="warn">Only an admin can do that. Ask an admin to change it for you.</p>}
      <div className="spread">
        <div>
          <h1 style={{ margin: 0 }}>{greeting()}{user ? `, ${user.name.split(" ")[0]}` : ""}</h1>
          <p className="muted" style={{ margin: "2px 0 0" }}>{new Date().toLocaleDateString("en-GB", { timeZone: "Europe/London", weekday: "long", day: "numeric", month: "long" })}</p>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <Link className="button secondary" href="/print">Print pick list</Link>
          <Link className="button secondary" href="/print?type=packlist">Print packing list</Link>
          <Link className="button secondary" href="/orders">Orders</Link>
          <Link className="button" href="/products/new">＋ Add product</Link>
        </div>
      </div>

      {pw && <p className="ok">Your password has been changed.</p>}
      <div className="dash-stats">
        <Stat href="/orders?status=awaiting&period=all" label="To dispatch" value={d.orders.waiting} note={d.orders.overdue ? `${d.orders.overdue} late` : d.orders.dueToday ? `${d.orders.dueToday} due today` : "All on time"} tone={d.orders.overdue ? "bad" : undefined} />
        <Stat href="/orders?status=labelling&period=all" label="Labels created" value={d.orders.labelsWaiting} note={`Of the ${d.orders.waiting} to dispatch`} />
        <Stat href="/profit?tab=report" label="Sales today" value={gbp(d.today.sales)} note={`${plural(d.today.orders, "order")} · yesterday ${gbp(d.yesterday.sales)}`} />
        <Stat href="/profit?tab=report" label="Profit today" value={gbp(d.today.profit)} note={d.today.sales ? `${((d.today.profit / d.today.sales) * 100).toFixed(1)}% margin` : "No sales yet"} />
        <Stat href="/purchasing" label="Purchase orders" value={poOpen.reduce((t, [n]) => t + n, 0)} note={poOpen.filter(([n]) => n).map(([n, l]) => `${n} ${l}`).join(" · ") || "None open"} tone={d.po.toSend + d.po.toPay ? "warn" : undefined} />
      </div>

      <div className="dash-grid">
        <section className="card">
          <div className="spread" style={{ alignItems: "baseline" }}>
            <h2 style={{ margin: 0 }}>Sales, last 14 days</h2>
            <span className="muted">{gbp(d.period.sales)} · {plural(d.period.orders, "order")} · profit {gbp(d.period.profit)} ({margin.toFixed(1)}%)</span>
          </div>
          <div className="dash-chart" role="img" aria-label="Sales per day for the last 14 days">
            <div className="dash-axis">{ticks.map((t) => <span key={t}>{gbp(t).replace(".00", "")}</span>)}</div>
            <div className="dash-bars">
              {d.series.map((s) => {
                const day = new Date(`${s.key}T12:00:00Z`);
                return (
                  <div key={s.key} className="dash-bar-col" tabIndex={0}>
                    <div className="dash-bar" style={{ height: `${(s.sales / nice) * 100}%` }} />
                    <span className="dash-tip"><b>{day.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })}</b><br />{gbp(s.sales)} sales<br />{plural(s.orders, "order")} · profit {gbp(s.profit)}</span>
                    <span className="dash-x">{day.toLocaleDateString("en-GB", { day: "numeric", timeZone: "UTC" })}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        <section className="card">
          <h2 style={{ marginTop: 0 }}>Needs you</h2>
          {todo.length === 0 ? (
            <p className="muted">✓ Nothing waiting. Every order is on time and every channel is connected.</p>
          ) : (
            <ul className="dash-todo">
              {todo.map((t) => (
                <li key={t.text}><Link href={t.href}><span className={`dash-dot tone-${t.tone}`} aria-hidden />{t.text}<span className="muted">›</span></Link></li>
              ))}
            </ul>
          )}
        </section>

        <section className="card">
          <div className="spread" style={{ alignItems: "baseline" }}>
            <h2 style={{ margin: 0 }}>Sales by channel, 14 days</h2>
            <Link href="/profit?tab=report">Profit report</Link>
          </div>
          {d.byAccount.length === 0 ? <p className="muted">No sales in the last 14 days.</p> : (
            <table className="dash-table">
              <thead><tr><th>Account</th><th className="num">Orders</th><th className="num">Sales</th><th className="num">Profit</th><th style={{ width: "28%" }}></th></tr></thead>
              <tbody>
                {d.byAccount.map((a) => (
                  <tr key={a.key}>
                    <td>{a.label}</td>
                    <td className="num">{a.orders}</td>
                    <td className="num">{gbp(a.sales)}</td>
                    <td className="num"><strong>{gbp(a.profit)}</strong></td>
                    <td><div className="dash-meter"><span style={{ width: `${(a.sales / Math.max(1, d.byAccount[0] ? Math.max(...d.byAccount.map((x) => x.sales)) : 1)) * 100}%` }} /></div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <section className="card">
          <div className="spread" style={{ alignItems: "baseline" }}>
            <h2 style={{ margin: 0 }}>Low stock</h2>
            <Link href="/stock">Stock</Link>
          </div>
          {d.stock.alertCount > 0 && <p style={{ margin: "6px 0" }}><Link href="/stock#alerts" className="badge error">{d.stock.alertCount} stock alert{d.stock.alertCount === 1 ? "" : "s"}</Link></p>}
          {d.stock.low.length === 0 ? <p className="muted">Nothing at 2 or fewer.</p> : (
            <table className="dash-table">
              <tbody>
                {d.stock.low.map((p) => (
                  <tr key={p.id}>
                    <td><Link href={`/products/${p.link_id}`}>{p.sku}</Link><div className="muted" style={{ fontSize: 13 }}>{p.title}{p.supplier_oos ? " · supplier out of stock" : ""}</div></td>
                    <td className="num"><span className={`badge ${p.stock_qty <= 0 ? "error" : "draft"}`}>{p.stock_qty <= 0 ? (p.stock_qty < 0 ? `${p.stock_qty} (oversold)` : "Out") : `${p.stock_qty} left`}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <section className="card dash-wide" id="price-check">
          <div className="spread" style={{ alignItems: "baseline" }}>
            <div>
              <h2 style={{ margin: 0 }}>Price check <span className="badge approved" style={{ verticalAlign: "middle" }}>Always on</span></h2>
              <span className="muted" style={{ fontSize: 13 }}>Every SKU on a selling account is checked against competitors and repriced on each account by itself: {gbp(rs.beatBy)} under the cheapest, up or down, never below {gbp(rs.minProfit)} profit after cost, fees, VAT, postage and packaging.</span>
            </div>
            <Link href="/price-watch">Price watch</Link>
          </div>
          {pc && <p className={pcbad ? "warn" : "ok"} style={{ margin: "10px 0 0" }}>{pc}</p>}
          <div className="row" style={{ marginTop: 12, alignItems: "flex-end", gap: 24 }}>
            <form action={repriceSettingsAction} className="row" style={{ alignItems: "flex-end" }}>
              <label style={{ width: 150 }}>
                Minimum profit (£)
                <input name="min_profit" inputMode="decimal" defaultValue={rs.minProfit.toFixed(2)} />
              </label>
              <label style={{ width: 150 }}>
                Under the cheapest by (£)
                <input name="beat_by" inputMode="decimal" defaultValue={rs.beatBy.toFixed(2)} />
              </label>
              <SubmitButton className="secondary" pending="Saving...">Save</SubmitButton>
            </form>
            <form action={quickWatchAction} className="row" style={{ alignItems: "flex-end", flex: 1 }}>
              <label style={{ flex: 2, minWidth: 180 }}>
                Own lowest price for one SKU (optional)
                <input name="sku" list="pc-skus" placeholder="Type or pick a SKU" required />
                <datalist id="pc-skus">{skus.map((s) => <option key={s.sku} value={s.sku} />)}</datalist>
              </label>
              <label style={{ width: 120 }}>
                Lowest (£)
                <input name="floor" inputMode="decimal" placeholder="blank: profit" />
              </label>
              <SubmitButton pending="Starting...">Check now</SubmitButton>
            </form>
          </div>
          {shown.length > 0 ? (
            <div className="table-scroll">
              <table className="dash-table">
                <thead><tr><th>SKU</th><th>Lowest</th><th>Each account: price now → next price</th><th>Mode</th></tr></thead>
                <tbody>
                  {shown.map(({ w }) => (
                    <tr key={w.product_id}>
                      <td><Link href={`/price-watch?sku=${w.product_id}#rule`}><strong>{w.sku}</strong></Link><div className="muted" style={{ fontSize: 13 }}>{w.title}</div></td>
                      <td>
                        <form action={quickFloorAction} className="row" style={{ gap: 4, flexWrap: "nowrap" }}>
                          <input type="hidden" name="id" value={w.product_id} />
                          <input name="floor" inputMode="decimal" defaultValue={w.floor_price ?? ""} placeholder="auto" style={{ width: 80 }} aria-label={`Lowest price for ${w.sku}`} title="Blank: the price that leaves your minimum profit on each account" />
                          <button className="secondary" style={{ padding: "4px 8px" }}>Save</button>
                        </form>
                        {w.cost_price == null && w.floor_price == null && w.accounts.every((a) => a.profit_floor == null) && <Link href={`/products/${w.product_id}`} className="badge error" style={{ marginTop: 4 }}>Add cost price</Link>}
                      </td>
                      <td><AccountPriceChips w={w} /><div className="muted" style={{ fontSize: 12, marginTop: 4 }}>{w.mode === "off" ? "Turned off for this SKU" : w.last_run ? `Checked ${w.last_run} UTC. ${w.last_note ?? ""}` : "First check coming up..."}</div></td>
                      <td><span className={`badge ${w.mode === "auto" ? "approved" : w.mode === "off" ? "error" : ""}`}>{w.mode === "auto" ? "Auto" : w.mode === "off" ? "Off" : "Suggest"}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {watched.length > shown.length && <p className="muted" style={{ margin: "8px 0 0" }}>Showing {shown.length} of {watched.length} SKUs, the ones moving first. <Link href="/price-watch">See them all</Link></p>}
            </div>
          ) : <p className="muted">No SKUs on a selling account yet. Each one joins here by itself once it is.</p>}
        </section>

        <section className="card dash-wide">
          <div className="spread" style={{ alignItems: "baseline" }}>
            <h2 style={{ margin: 0 }}>Channels</h2>
            <Link href="/settings/integrations">Channels and integration</Link>
          </div>
          <div className="dash-channels">
            {d.byAccount.length === 0 && d.channelProblems.length === 0 && <p className="muted">Add your eBay, Amazon, Etsy, TikTok, Temu and OnBuy accounts in Channels and integration.</p>}
            {listAccounts(true).map((a) => {
              const bad = d.channelProblems.some((p) => p.id === a.id);
              return (
                <Link key={a.id} href={`/accounts/${a.id}`} className={`dash-chan ${bad ? "is-bad" : ""}`}>
                  <ChannelMark channel={a.channel} size={18} />
                  <span>{a.name}</span>
                  <span className={`dash-chan-state ${bad ? "is-bad" : a.connected ? "is-ok" : ""}`}>{bad ? (a.sync_error ? "Sync problem" : "Not connected") : a.connected ? "Connected" : `${marketplaceLabel(a.channel)} file`}</span>
                </Link>
              );
            })}
          </div>
        </section>
      </div>
    </>
  );
}
