import Link from "next/link";
import { db } from "@/lib/db";
import { activeAccounts, feesFor, POSTAGE_KEYS, postageCosts, productProfit, productsMissingCost, profitReport, type Period, type ReportRow } from "@/lib/profit";
import { marketplaceLabel } from "@/lib/channels";
import { saveCostsAction, savePostageAction } from "@/app/profit-actions";
import { SubmitButton } from "@/components/SubmitButton";
import { ProfitCheck } from "./ProfitCheck";

export const dynamic = "force-dynamic";

const TABS = [
  ["check", "Profit check"],
  ["report", "Daily profit"],
  ["products", "Product margins"],
  ["costs", "Missing costs"],
  ["fees", "Fees and postage"],
] as const;

const gbp = (n: number) => `${n < 0 ? "-" : ""}£${Math.abs(n).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const ukDay = (d: Date) => {
  const [dd, mm, yy] = d.toLocaleDateString("en-GB", { timeZone: "Europe/London" }).split("/");
  return `${yy}-${mm}-${dd}`;
};

function Rows({ rows, total, first }: { rows: ReportRow[]; total: ReportRow; first: string }) {
  const max = Math.max(1, ...rows.map((r) => Math.abs(r.profit)));
  const line = (r: ReportRow, isTotal = false) => (
    <tr key={r.key} className={isTotal ? "total" : ""}>
      <td>{r.label}</td>
      <td>{r.orders}</td>
      <td>{r.units}</td>
      <td>{gbp(r.sales)}</td>
      <td>{gbp(r.fees)}</td>
      <td>{r.vat ? gbp(r.vat) : "-"}</td>
      <td>{gbp(r.cost)}{r.missingCost ? <span className="error" title="Items sold without a cost price"> ({r.missingCost} no cost)</span> : null}</td>
      <td>{gbp(r.postage)}</td>
      <td className={r.profit < 0 ? "error" : ""}><b>{gbp(r.profit)}</b></td>
      <td>{r.sales ? `${Math.round((r.profit / r.sales) * 1000) / 10}%` : "-"}</td>
      <td style={{ width: 160 }}>
        {!isTotal && <div className={`pbar ${r.profit < 0 ? "neg" : ""}`} style={{ width: `${Math.round((Math.abs(r.profit) / max) * 100)}%` }} />}
      </td>
    </tr>
  );
  return (
    <table className="profit-table">
      <thead><tr><th>{first}</th><th>Orders</th><th>Items</th><th>Sales</th><th>Fees</th><th>VAT</th><th>Product cost</th><th>Postage + pack</th><th>Profit</th><th>Margin</th><th></th></tr></thead>
      <tbody>
        {rows.map((r) => line(r))}
        {rows.length > 1 && line(total, true)}
      </tbody>
    </table>
  );
}

export default async function ProfitPage({ searchParams }: { searchParams: Promise<{ tab?: string; period?: string; from?: string; to?: string; account?: string; msg?: string; q?: string }> }) {
  const sp = await searchParams;
  const tab = TABS.some(([k]) => k === sp.tab) ? sp.tab! : "report";
  const accounts = activeAccounts();
  return (
    <>
      <h1>Profit</h1>
      {sp.msg && <p className="ok">{sp.msg}</p>}
      <div className="tabs">
        {TABS.map(([k, l]) => (
          <Link key={k} href={`/profit?tab=${k}`} className={`button ${tab === k ? "" : "secondary"}`} style={{ marginRight: 4 }}>{l}</Link>
        ))}
      </div>
      {tab === "check" && (
        <ProfitCheck
          accounts={accounts.map((a) => ({ id: a.id, label: `${marketplaceLabel(a.channel)}: ${a.name}`, channel: a.channel, active: !!a.active, fees: feesFor(a) }))}
          postage={postageCosts()}
        />
      )}
      {tab === "report" && <Report sp={sp} accounts={accounts} />}
      {tab === "products" && <Margins q={sp.q} accounts={accounts} />}
      {tab === "costs" && <Costs />}
      {tab === "fees" && <FeesTab accounts={accounts} />}
    </>
  );
}

function Report({ sp, accounts }: { sp: { period?: string; from?: string; to?: string; account?: string }; accounts: ReturnType<typeof activeAccounts> }) {
  const period = (["day", "week", "month"].includes(sp.period ?? "") ? sp.period : "day") as Period;
  const today = ukDay(new Date());
  const back = { day: 30, week: 12 * 7, month: 365 }[period];
  const from = /^\d{4}-\d{2}-\d{2}$/.test(sp.from ?? "") ? sp.from! : ukDay(new Date(Date.now() - (back - 1) * 864e5));
  const to = /^\d{4}-\d{2}-\d{2}$/.test(sp.to ?? "") ? sp.to! : today;
  const accountId = Number(sp.account) || undefined;
  const r = profitReport({ period, from, to, accountId });
  return (
    <>
      <form className="row card" style={{ alignItems: "flex-end" }}>
        <input type="hidden" name="tab" value="report" />
        <label style={{ width: 150 }}>
          Show by
          <select name="period" defaultValue={period}>
            <option value="day">Day</option>
            <option value="week">Week</option>
            <option value="month">Month</option>
          </select>
        </label>
        <label style={{ width: 170 }}>From<input type="date" name="from" defaultValue={sp.from ?? ""} placeholder={from} /></label>
        <label style={{ width: 170 }}>To<input type="date" name="to" defaultValue={sp.to ?? ""} /></label>
        <label style={{ width: 240 }}>
          Account
          <select name="account" defaultValue={sp.account ?? ""}>
            <option value="">All accounts</option>
            {accounts.map((a) => <option key={a.id} value={a.id}>{marketplaceLabel(a.channel)}: {a.name}</option>)}
          </select>
        </label>
        <button>Show</button>
      </form>
      <div className="queue-bar" style={{ marginBottom: 16 }}>
        <div><b>{gbp(r.total.sales)}</b><br />Sales</div>
        <div><b>{gbp(r.total.fees + r.total.vat)}</b><br />Fees and VAT</div>
        <div><b>{gbp(r.total.cost + r.total.postage)}</b><br />Stock and postage</div>
        <div><b className={r.total.profit < 0 ? "error" : ""}>{gbp(r.total.profit)}</b><br />Profit ({r.total.sales ? `${Math.round((r.total.profit / r.total.sales) * 1000) / 10}%` : "-"})</div>
        <div><b>{r.total.orders}</b><br />Orders</div>
      </div>
      <p className="hint">{from} to {to}, UK time. Cancelled and deleted orders are left out. Fees come from each account&apos;s fee settings; postage by parcel size from the Fees and postage tab.</p>
      {r.missing.length > 0 && (
        <p className="warn">
          {r.total.missingCost} item(s) sold without a cost price, so profit here is too high. <Link href="/profit?tab=costs">Add the missing costs</Link> ({r.missing.slice(0, 4).map((m) => m.sku || m.title).join(", ")}{r.missing.length > 4 ? " …" : ""}).
        </p>
      )}
      {r.rows.length === 0 ? <p className="muted">No sales in these dates.</p> : <Rows rows={r.rows} total={r.total} first={period === "day" ? "Day" : period === "week" ? "Week (Mon–Sun)" : "Month"} />}
      {r.accounts.length > 1 && (
        <>
          <h2>By account</h2>
          <Rows rows={r.accounts} total={r.total} first="Account" />
        </>
      )}
    </>
  );
}

function Margins({ q, accounts }: { q?: string; accounts: ReturnType<typeof activeAccounts> }) {
  const live = accounts.filter((a) => a.active);
  const like = `%${q ?? ""}%`;
  const products = db()
    .prepare(`SELECT id, sku, title, sell_price, cost_price, weight_g FROM products WHERE parent_id IS NULL AND (sku LIKE ? OR title LIKE ?) ORDER BY id DESC LIMIT 300`)
    .all(like, like) as { id: number; sku: string; title: string | null; sell_price: number | null; cost_price: number | null; weight_g: number | null }[];
  return (
    <>
      <form className="row" style={{ margin: "12px 0" }}>
        <input type="hidden" name="tab" value="products" />
        <input name="q" defaultValue={q} placeholder="Search SKU or title" style={{ width: 260 }} />
        <button className="secondary">Search</button>
      </form>
      <p className="hint">Profit per sale and margin for every product on every account in use. Red means you lose money there.</p>
      <div className="ot-scroll">
        <table className="profit-table">
          <thead>
            <tr>
              <th>Product</th><th>Cost</th>
              {live.map((a) => <th key={a.id}>{marketplaceLabel(a.channel)}<br /><span style={{ fontWeight: 400 }}>{a.name}</span></th>)}
            </tr>
          </thead>
          <tbody>
            {products.map((p) => (
              <tr key={p.id}>
                <td><Link href={`/products/${p.id}#profit`}>{p.sku}</Link><div className="muted ot-ellipsis">{p.title}</div></td>
                <td>{p.cost_price == null ? <Link href={`/products/${p.id}#profit`} className="error">Add cost</Link> : gbp(p.cost_price)}</td>
                {productProfit(p, live).map(({ account, price, line }) => (
                  <td key={account.id} className={line?.profit != null && line.profit < 0 ? "error" : ""}>
                    {line?.profit != null ? <><b>{gbp(line.profit)}</b><div className="muted">{line.margin}% at {gbp(price ?? 0)}</div></> : <span className="muted">-</span>}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function Costs() {
  const list = productsMissingCost(300);
  return (
    <>
      <p className="hint" style={{ marginTop: 12 }}>
        Products with no cost price, best sellers first. Type the cost you pay (ex VAT if you are VAT registered) and save: profit on past sales of that product fills in straight away.
      </p>
      {list.length === 0 ? (
        <p className="ok">Every product has a cost price.</p>
      ) : (
        <form action={saveCostsAction} className="stack">
          <table className="profit-table">
            <thead><tr><th></th><th>SKU</th><th>Product</th><th>Sold</th><th>Selling price</th><th style={{ width: 140 }}>Cost price (£)</th></tr></thead>
            <tbody>
              {list.map((p) => {
                const img = (JSON.parse(p.images || "[]") as string[])[0];
                return (
                  <tr key={p.id}>
                    <td>{img ? <img className="ot-thumb" src={`/files/${encodeURIComponent(img)}`} alt="" /> : <div className="ot-thumb" />}</td>
                    <td><Link href={`/products/${p.id}`}>{p.sku}</Link></td>
                    <td>{p.title}</td>
                    <td>{p.sold}</td>
                    <td>{p.sell_price != null ? gbp(p.sell_price) : "-"}</td>
                    <td><input name={`cost_${p.id}`} inputMode="decimal" placeholder="0.00" /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div><SubmitButton pending="Saving...">Save costs</SubmitButton></div>
        </form>
      )}
    </>
  );
}

function FeesTab({ accounts }: { accounts: ReturnType<typeof activeAccounts> }) {
  const pc = postageCosts();
  return (
    <>
      <form action={savePostageAction} className="card stack" style={{ marginTop: 12 }}>
        <h2 style={{ marginTop: 0 }}>What postage costs you</h2>
        <p className="hint">Evri UK Standard delivery, Level 2 prices (inc. VAT) are filled in. Change any price to match your account, e.g. when your level changes.</p>
        <div className="grid2">
          {POSTAGE_KEYS.map(([k, l]) => (
            <label key={k}>{l} (£)<input name={k} inputMode="decimal" defaultValue={pc[k].toFixed(2)} /></label>
          ))}
          <label>
            Parcels up to 1kg usually go as
            <select name="postage_band_1kg" defaultValue={pc.band1kg}>
              <option value="evri_postable">Postable</option>
              <option value="evri_1kg_small">0–1kg Small</option>
              <option value="evri_1kg_standard">0–1kg Standard</option>
            </select>
            <span className="hint">Products use their weight (with packaging) to pick the band; up to 1kg uses this one.</span>
          </label>
        </div>
        <div><SubmitButton pending="Saving...">Save postage costs</SubmitButton></div>
      </form>
      <h2>Marketplace fees</h2>
      <p className="hint">Each account has its own fees. Typical values are used until you set yours: click an account to change them.</p>
      <table className="profit-table">
        <thead><tr><th>Account</th><th>Selling fee</th><th>Payment</th><th>Advertising</th><th>Per order</th><th>Postage charged</th><th>VAT</th><th></th></tr></thead>
        <tbody>
          {accounts.map((a) => {
            const f = feesFor(a);
            return (
              <tr key={a.id} className={a.active ? "" : "muted"}>
                <td>{marketplaceLabel(a.channel)}: {a.name}{!a.active && " (not in use)"}</td>
                <td>{f.fee_pct}%</td>
                <td>{f.payment_pct}%</td>
                <td>{f.ads_pct}%</td>
                <td>{gbp(f.fee_fixed)}</td>
                <td>{gbp(f.postage_charge)}</td>
                <td>{f.vat ? `${f.vat}%` : "-"}</td>
                <td>{f.custom ? <span className="badge listed">Your fees</span> : <span className="badge">Typical</span>} <Link href={`/accounts/${a.id}#fees`}>Change</Link></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}
