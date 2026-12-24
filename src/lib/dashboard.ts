import { db } from "./db";
import { profitReport } from "./profit";
import { getAccountSettings } from "./accountSettings";
import { poQueues } from "./purchasing";
import { listAccounts } from "./products";

const TZ = "Europe/London";
export const londonDay = (d: Date) => {
  const [dd, mm, yy] = d.toLocaleDateString("en-GB", { timeZone: TZ }).split("/");
  return `${yy}-${mm}-${dd}`;
};
const parse = (s: string) => new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : s.replace(" ", "T") + "Z");

function addWorkingDays(d: Date, n: number) {
  const x = new Date(d);
  let left = n;
  while (left > 0) {
    x.setUTCDate(x.getUTCDate() + 1);
    if (x.getUTCDay() !== 0 && x.getUTCDay() !== 6) left--;
  }
  return x;
}

/** Everything the Home dashboard shows, in one read. */
export function dashboard(days = 14) {
  const d = db();
  const accounts = listAccounts();
  const handling = new Map(accounts.map((a) => [a.id, Number(getAccountSettings(a.id).handling_days || 1)]));

  // Orders waiting to be sent: same "Dispatch by" rule as the Orders page.
  const open = d.prepare(`SELECT id, order_date, account_id, label_file FROM orders WHERE status = 'new'`).all() as { id: number; order_date: string; account_id: number | null; label_file: string | null }[];
  const today = londonDay(new Date());
  let late = 0;
  let dueToday = 0;
  for (const o of open) {
    const by = addWorkingDays(parse(o.order_date), o.account_id ? handling.get(o.account_id) ?? 1 : 1);
    if (by.getTime() < Date.now() - 864e5) late++;
    else if (londonDay(by) <= today) dueToday++;
  }
  const labelsWaiting = (d.prepare(`SELECT COUNT(*) AS n FROM orders WHERE status = 'labelling'`).get() as { n: number } | undefined)?.n ?? 0;

  // Sales and profit per day, oldest first, with empty days filled in.
  const from = londonDay(new Date(Date.now() - (days - 1) * 864e5));
  const rep = profitReport({ period: "day", from, to: today });
  const byDay = new Map(rep.rows.map((r) => [r.key, r]));
  const series = Array.from({ length: days }, (_, i) => {
    const key = londonDay(new Date(Date.now() - (days - 1 - i) * 864e5));
    const r = byDay.get(key);
    return { key, sales: r?.sales ?? 0, profit: r?.profit ?? 0, orders: r?.orders ?? 0 };
  });
  const t = byDay.get(today);
  const yKey = londonDay(new Date(Date.now() - 864e5));
  const y = byDay.get(yKey);

  // Stock: what channels show is nearly out (SKUs kept topped up never are, unless the supplier is out of stock).
  const shown = `CASE WHEN p.supplier_oos = 1 THEN MAX(0, COALESCE(p.manual_qty, 0)) WHEN COALESCE(p.keep_qty, 0) > 0 THEN MAX(p.keep_qty, p.stock_qty) ELSE p.stock_qty END`;
  const stock = d
    .prepare(
      `SELECT * FROM (SELECT p.id, COALESCE(p.parent_id, p.id) AS link_id, p.sku, COALESCE(p.title, pp.title) AS title, ${shown} AS stock_qty, p.supplier_oos FROM products p
       LEFT JOIN products pp ON pp.id = p.parent_id
       WHERE NOT EXISTS (SELECT 1 FROM products c WHERE c.parent_id = p.id)) WHERE stock_qty <= 2
       ORDER BY stock_qty ASC, sku LIMIT 6`,
    )
    .all() as { id: number; link_id: number; sku: string; title: string | null; stock_qty: number; supplier_oos: number }[];
  const lowCount = (d.prepare(`SELECT COUNT(*) AS n FROM products p WHERE NOT EXISTS (SELECT 1 FROM products c WHERE c.parent_id = p.id) AND ${shown} <= 2`).get() as { n: number }).n;
  const alertCount = (d.prepare(`SELECT COUNT(*) AS n FROM stock_alerts WHERE dismissed = 0`).get() as { n: number }).n;

  const q = poQueues();
  const listings = d
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM products WHERE parent_id IS NULL AND status = 'draft') AS drafts,
         (SELECT COUNT(*) FROM listing_targets WHERE status = 'error') AS errors,
         (SELECT COUNT(*) FROM products WHERE parent_id IS NULL AND status = 'listed') AS live`,
    )
    .get() as { drafts: number; errors: number; live: number };

  const channelProblems = accounts.filter((a) => a.active && (a.sync_error || (["ebay", "etsy", "amazon", "temu", "onbuy"].includes(a.channel) && !a.connected)));

  return {
    orders: { open: open.length, late, dueToday, labelsWaiting },
    today: { sales: t?.sales ?? 0, profit: t?.profit ?? 0, orders: t?.orders ?? 0 },
    yesterday: { sales: y?.sales ?? 0, orders: y?.orders ?? 0 },
    period: { sales: rep.total.sales, profit: rep.total.profit, orders: rep.total.orders },
    series,
    byAccount: rep.accounts,
    stock: { low: stock, lowCount, alertCount },
    po: { toSend: q.toSend.length, toPay: q.toPay.length, toCollect: q.toCollect.length },
    listings,
    channelProblems,
  };
}
