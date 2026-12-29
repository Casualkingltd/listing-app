import Link from "next/link";
import { RefreshButton } from "./RefreshButton";
import { UndoBar } from "./UndoBar";
import { undoState } from "@/lib/undo";
import { requireUser } from "@/lib/users";
import { findOrders, serviceChoices } from "@/lib/ordersView";
import { listAccounts } from "@/lib/products";
import { marketplaceLabel } from "@/lib/channels";
import { auditOrdersList, shown } from "@/lib/audit";
import { canSeeBuyers } from "@/lib/buyerData";
import { addOrderGroupAction, deleteOrderGroupAction, importOrdersAction } from "@/app/workflow-actions";
import { ConfirmButton } from "@/components/ConfirmButton";
import { SubmitButton } from "@/components/SubmitButton";
import { db } from "@/lib/db";
import { ukNow } from "@/lib/settings";
import { OrdersList } from "./OrdersList";

export const dynamic = "force-dynamic";

const TABS = [
  ["new", "To ship"],
  ["labelling", "In shipping file"],
  ["shipped", "Shipped"],
  ["cancelled", "Cancelled"],
  ["all", "All"],
] as const;

export default async function OrdersPage({ searchParams }: { searchParams: Promise<{ status?: string; q?: string; msg?: string; group?: string; view?: string; period?: string; by?: string; sort?: string; page?: string; csv?: string; file?: string }> }) {
  const sp = await searchParams;
  const user = await requireUser();
  // One set of filters for both layouts; the layout (list or table) is only how the rows look.
  const layout = sp.view === "table" ? "table" : "list";
  const { status, period, by, sort, csv, file, orders: found, raw, groups, current, want } = findOrders(user, sp);
  const accounts = listAccounts();
  const now = ukNow();
  const serviceOpts = serviceChoices();
  // 200 orders a page.
  const PER = 200;
  const pages = Math.max(1, Math.ceil(found.length / PER));
  const pageNo = Math.min(pages, Math.max(1, Number(sp.page) || 1));
  const pageRows = found.slice((pageNo - 1) * PER, pageNo * PER);
  if (canSeeBuyers(user)) {
    // What was typed may be the buyer's own name, email or postcode, so only its length is kept, unless it matched an order number, SKU, title or tracking number.
    const search = want ? `search by ${by === "any" ? "any detail" : by}: ${found.length && ["ref", "sku", "title", "item", "tracking"].includes(by) ? `"${want}"` : `text of ${want.length} characters (not kept)`}` : "no search";
    await auditOrdersList(
      user,
      [`Orders list: ${status}`, period === "all" ? "all dates" : `last ${period} days`, ...(current ? [`group ${current.label}`] : []), ...(csv ? [`CSV: ${csv}`] : []), ...(file ? [`orders file ${file}`] : []), search, `page ${pageNo} of ${pages}`].join(", "),
      shown(pageRows.map((o) => raw.get(o.id)!)),
    );
  }
  const sum = found.reduce((t, o) => t + (o.value ?? 0), 0);
  const counts: Record<string, number> = { all: 0 };
  for (const r of db().prepare(`SELECT status, COUNT(*) n FROM orders GROUP BY status`).all() as { status: string; n: number }[]) {
    counts[r.status] = r.n;
    if (r.status !== "deleted") counts.all += r.n;
  }
  const query: Record<string, string> = Object.fromEntries(
    Object.entries({ status, period, by, q: sp.q ?? "", sort, csv, file: file ? String(file) : "", group: current?.key ?? "", view: layout === "table" ? "table" : "" }).filter(([, v]) => v),
  );
  const viewHref = (v: string) => {
    const u = new URLSearchParams(v === "table" ? { view: "table", ...(current ? { group: current.key } : {}) } : query);
    return `/orders?${u}`;
  };

  return (
    <>
      <div className="spread">
        <h1>
          Orders{current && <span className="muted" style={{ fontWeight: 500 }}> · {current.label}</span>}
        </h1>
        <div className="row" style={{ gap: 8 }}>
          <UndoBar {...undoState(user.id)} />
          <RefreshButton />
          <Link className="button secondary" href="/orders/files">Orders files (CSV)</Link>
          <Link className="button secondary" href="/settings/shipping-accounts">Shipping integration</Link>
        </div>
      </div>
      {sp.msg && <p className="warn">{sp.msg}</p>}

      <details className="card">
        <summary style={{ cursor: "pointer", fontWeight: 600 }}>Import orders from a file</summary>
        <form action={importOrdersAction} className="stack" style={{ marginTop: 12 }}>
          <p className="hint">
            Upload the orders file from Royal Mail Click &amp; Drop, eBay, Amazon, Etsy, TikTok Shop or any other channel (CSV). Each sale takes the item off stock.
            Orders already imported are skipped, so uploading the same file twice is safe.
          </p>
          <div className="grid2">
            <label>Orders file (CSV)<input type="file" name="file" accept=".csv,.txt,text/csv" required /></label>
            <label>
              Which account are these from?
              <select name="account_id" defaultValue="">
                <option value="">Mixed / Click &amp; Drop export</option>
                {accounts.map((a) => <option key={a.id} value={a.id}>{marketplaceLabel(a.channel)}: {a.name}</option>)}
              </select>
            </label>
          </div>
          <div className="row">
            <b>Take orders:</b>
            <label className="row" style={{ flexDirection: "row", fontWeight: 400 }}><input type="radio" name="take" value="none" defaultChecked style={{ width: "auto" }} /> No cut-off time: every order in the file, till now</label>
            <label className="row" style={{ flexDirection: "row", fontWeight: 400 }}><input type="radio" name="take" value="time" style={{ width: "auto" }} /> Only orders placed up to</label>
            <input type="date" name="d" defaultValue={now.date} aria-label="Date" style={{ width: 160 }} />
            <input type="time" name="t" defaultValue={now.time} aria-label="Time (UK)" style={{ width: 120 }} />
          </div>
          <div><SubmitButton pending="Importing...">Import orders</SubmitButton></div>
        </form>
      </details>

      {current && (
        <p className="hint">
          {current.kind === "supplier"
            ? `Orders where every item comes from ${current.label}. Orders moved here by hand show here too.`
            : current.kind === "misc"
              ? "Orders with items from no supplier, an unknown SKU, or more than one supplier, plus orders moved here by hand."
              : "Orders you moved into this group."}{" "}
          Tick orders and use “Move to group” to change where they go.
        </p>
      )}
      <OrdersList
        layout={layout}
        filters={{ status, period, by, q: sp.q ?? "", counts, group: current?.key, csv, file }}
        orders={pageRows}
        total={found.length}
        sum={sum}
        from={(pageNo - 1) * PER + 1}
        to={Math.min(pageNo * PER, found.length)}
        page={pageNo}
        pages={pages}
        sort={sort}
        couriers={serviceOpts}
        groups={groups.map((g) => ({ key: g.key, label: g.label, kind: g.kind }))}
        query={query}
      />
      <div className="card" style={{ marginTop: 16 }}>
        <h2 style={{ marginTop: 0 }}>Order groups</h2>
        <p className="hint">Each supplier gets its own group under Orders in the left menu. Add your own groups here, for example “Gifts” or “Wholesale”.</p>
        <form action={addOrderGroupAction} className="row">
          <input name="name" placeholder="New group name" style={{ width: 240 }} required />
          <button className="secondary">Add group</button>
        </form>
        {groups.some((g) => g.kind === "group") && (
          <div className="row" style={{ marginTop: 10 }}>
            {groups.filter((g) => g.kind === "group").map((g) => (
              <form key={g.key} action={deleteOrderGroupAction} className="row" style={{ gap: 4 }}>
                <input type="hidden" name="id" value={g.key.slice(2)} />
                <span className="badge">{g.label}</span>
                <ConfirmButton className="danger-outline" message={`Remove the group “${g.label}”? Its orders go back to their supplier or Miscellaneous.`}>Remove</ConfirmButton>
              </form>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
