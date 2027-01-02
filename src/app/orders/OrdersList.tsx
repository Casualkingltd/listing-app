"use client";

import { useState } from "react";
import type { ServiceOpt } from "./ServiceOptions";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { OrderMenu, OrderToast } from "./OrderMenu";
import { DEFAULT_STATUS, isWaiting, ORDER_STATUSES } from "@/lib/orderStatus";
import { OrderSigns, SignsKey } from "./OrderSigns";
import { ColumnChooser, DEFAULT_ORDER, loadPrefs, OrdersGrid, PREFS_KEY, type OrderView, type Prefs } from "./OrdersTable";

type Opt = { key: string; label: string; kind: string };

/** The tabs: everything to send, its stages in order, then the rest. The Status menu next to them has every choice. */
const STATUS_TABS = [
  ["awaiting", "Awaiting dispatch"],
  ["new", "1. Needs postage"],
  ["labelling", "2. Labels created"],
  ["shipped", "3. Dispatched"],
  ["cancelled", "Cancelled"],
  ["all", "All orders"],
  ["deleted", "Deleted"],
] as const;
export const PERIODS = [
  ["1", "Last 24 hours"],
  ["7", "Last 7 days"],
  ["30", "Last 30 days"],
  ["90", "Last 90 days"],
  ["365", "Last 12 months"],
  ["all", "All time"],
] as const;
export const CSV_CHOICES = [
  ["", "All"],
  ["no", "Not downloaded yet"],
  ["yes", "Already downloaded"],
  ["imported", "Imported from a file"],
] as const;
export const SEARCH_BY = [
  ["any", "Anything"],
  ["ref", "Order number (LF or channel)"],
  ["buyer", "Buyer name"],
  ["sku", "SKU"],
  ["title", "Item title"],
  ["item", "Item number"],
  ["postcode", "Postcode"],
  ["tracking", "Tracking number"],
] as const;
export const SORTS = [
  ["paid_desc", "Date paid: newest first"],
  ["paid_asc", "Date paid: oldest first"],
  ["dispatch_asc", "Dispatch by: soonest first"],
  ["total_desc", "Total: highest first"],
  ["total_asc", "Total: lowest first"],
  ["buyer_asc", "Buyer name: A to Z"],
] as const;

const STAGE_HINT: Record<string, string> = {
  archived: "Tick orders, then More, to move them out of Archived.",
  new: "Tick orders, then Generate labels.",
  labelling: "Tick orders to print, dispatch or manifest.",
  deleted: "Deleted here only. Your shops still have these orders. Tick orders to restore them.",
};

const money = (n: number | null | undefined) => (n == null ? "-" : `£${n.toFixed(2)}`);

export function OrdersFilters({
  status, period, by, q, sort, counts, view, group, csv, file,
}: { status: string; period: string; by: string; q: string; sort: string; counts: Record<string, number>; view: string; group?: string; csv?: string; file?: number | null }) {
  const router = useRouter();
  const go = (patch: Record<string, string>) => {
    const u = new URLSearchParams({ status, period, by, q, sort, csv: csv ?? "", file: file ? String(file) : "", ...(group ? { group } : {}), ...(view !== "list" ? { view } : {}), ...patch });
    for (const [k, v] of [...u.entries()]) if (!v) u.delete(k);
    router.push(`/orders?${u}`);
  };
  const [text, setText] = useState(q);
  // Overdue, next 24 hours and express are parts of Awaiting dispatch.
  const tab = STATUS_TABS.some(([k]) => k === status) ? status : isWaiting(status) ? "awaiting" : "";
  return (
    <>
    <nav className="eo-stages" aria-label="Order stage">
      {STATUS_TABS.map(([k, l]) => (
        <button key={k} type="button" className={`${tab === k ? "on" : ""}${["cancelled", "all", "deleted"].includes(k) ? " minor" : ""}`} onClick={() => go({ status: k, page: "" })} aria-current={tab === k ? "page" : undefined}>
          {l} <span className="eo-count">{counts[k] ?? 0}</span>
        </button>
      ))}
    </nav>
    <div className="eo-filters">
      <label className="eo-pill">
        <span>Status:</span>
        <select value={status} onChange={(e) => go({ status: e.target.value, page: "" })}>
          {ORDER_STATUSES.map(([k, l]) => <option key={k} value={k}>{l}{counts[k] ? ` (${counts[k]})` : ""}</option>)}
        </select>
      </label>
      <label className="eo-pill">
        <span>Period:</span>
        <select value={period} onChange={(e) => go({ period: e.target.value, page: "" })}>
          {PERIODS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </label>
      <label className="eo-pill">
        <span>CSV:</span>
        <select value={csv ?? ""} onChange={(e) => go({ csv: e.target.value, page: "" })}>
          {CSV_CHOICES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </label>
      {file && <button type="button" className="secondary" title="Show every order again" onClick={() => go({ file: "", page: "" })}>Orders file {file} ✕</button>}
      <form className="eo-search" onSubmit={(e) => { e.preventDefault(); go({ q: text.trim(), page: "" }); }}>
        <label className="eo-pill eo-by">
          <span>Search by:</span>
          <select value={by} onChange={(e) => go({ by: e.target.value, page: "" })}>
            {SEARCH_BY.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Search..." aria-label="Search orders" />
        <button className="eo-go" aria-label="Search">⌕</button>
      </form>
      <button type="button" className="linklike" onClick={() => { setText(""); router.push(`/orders?status=${DEFAULT_STATUS}&period=90${view !== "list" ? `&view=${view}` : ""}`); }}>Reset</button>
    </div>
    </>
  );
}

export function OrdersList({
  layout, filters, orders, total, sum, from, to, page, pages, sort, couriers, groups, query,
}: {
  layout: "list" | "table";
  filters: { status: string; period: string; by: string; q: string; counts: Record<string, number>; group?: string; csv?: string; file?: number | null };
  orders: OrderView[];
  total: number;
  sum: number;
  from: number;
  to: number;
  page: number;
  pages: number;
  sort: string;
  couriers: ServiceOpt[];
  groups: Opt[];
  query: Record<string, string>;
}) {
  const router = useRouter();
  const pageHref = (patch: Record<string, string>) => {
    const u = new URLSearchParams({ ...query, ...patch });
    for (const [k, v] of [...u.entries()]) if (!v) u.delete(k);
    return `/orders?${u}`;
  };
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const ids = [...selected];
  const none = ids.length === 0;
  const allOn = orders.length > 0 && orders.every((o) => selected.has(o.id));
  // Table layout: which columns show, and in what order (kept in this browser).
  const [prefs, setPrefs] = useState<Prefs>({ order: DEFAULT_ORDER, hidden: [], perPage: 200 });
  const [ready, setReady] = useState(false);
  const [showCols, setShowCols] = useState(false);
  useEffect(() => {
    setPrefs(loadPrefs());
    setReady(true);
  }, []);
  useEffect(() => {
    if (ready) localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  }, [prefs, ready]);
  const toggle = (id: number) => {
    const s = new Set(selected);
    s.has(id) ? s.delete(id) : s.add(id);
    setSelected(s);
  };
  const statusOf = (o: OrderView) => o.status;

  // Ticked orders, or everything that matches the filters (every page of it).
  const { view: _v, ...filter } = query;
  const which = new URLSearchParams(none ? filter : { ids: ids.join(","), sort });
  const amount = none ? "" : ` (${ids.length})`;

  return (
    <div className="card eo">
      <OrderToast />
      <OrdersFilters status={filters.status} period={filters.period} by={filters.by} q={filters.q} sort={sort} counts={filters.counts} view={layout} group={filters.group} csv={filters.csv} file={filters.file} />
      <div className="spread eo-head">
        <div className="eo-results">
          <b>Results: {total ? `${from}-${to}` : 0} of {total}</b>
          <span>Total: <b className="eo-sum">£{sum.toFixed(2)}</b></span>
        </div>
        <div className="row" style={{ gap: 6 }}>
          <div className="seg" role="group" aria-label="Layout">
            <Link href={pageHref({ view: "" })} className={layout === "list" ? "on" : ""}>☰ List</Link>
            <Link href={pageHref({ view: "table" })} className={layout === "table" ? "on" : ""}>▦ Table</Link>
          </div>
          {layout === "table" && <button type="button" className="secondary" onClick={() => setShowCols(true)}>Columns</button>}
          {layout === "table" && <button type="button" className="linklike" title="Put the columns back in their normal order and width" onClick={() => setPrefs({ ...prefs, order: DEFAULT_ORDER, hidden: [], widths: {} })}>Reset columns</button>}
          <span className="muted">|</span>
          {total > 0 && (
            <>
              <a href={`/print?type=orders&${which}`} target="_blank" rel="noreferrer" title={`${none ? `All ${total} orders found` : "The ticked orders"}, as a list. Choose the layout, then print or download it.`}>Print orders{amount}</a>
              <span className="muted">|</span>
              <a href={`/orders/csv?${which}`} title={`${none ? `All ${total} orders found` : "The ticked orders"}, as a spreadsheet file. The orders are marked as downloaded. The columns are the ones chosen on Print orders.`}>Download CSV{amount}</a>
              <span className="muted">|</span>
              <a href={`/print?type=packing&ids=${(none ? orders.map((o) => o.id) : ids).join(",")}`} target="_blank" rel="noreferrer" title="One slip per order, to put in the parcel">Despatch notes{amount}</a>
              <span className="muted">|</span>
            </>
          )}
          <SignsKey />
        </div>
      </div>
      <div className="spread eo-bulk">
        <div className="row" style={{ gap: 8 }}>
          {filters.status === "deleted" ? (
            none ? <span className="hint">{STAGE_HINT.deleted}</span> : (
              <>
                <OrderMenu ids={ids} status="deleted" couriers={couriers} groups={groups} className="eo-btn primary" button={<>Restore</>} direct="restore" onDone={() => setSelected(new Set())} />
                <span><b>{ids.length}</b> selected</span>
              </>
            )
          ) : none ? (
            <>
              <button type="button" className="eo-btn" disabled>Shipping service ▾</button>
              <span className="eo-split">
                <button type="button" className="eo-btn primary" disabled>Generate labels</button>
                <button type="button" className="eo-btn primary" disabled aria-label="More label actions">▾</button>
              </span>
              <button type="button" className="eo-btn" disabled>Mark as dispatched</button>
              <button type="button" className="eo-btn" disabled>More ▾</button>
              <button type="button" className="eo-btn" disabled>Delete</button>
              <span className="hint">{STAGE_HINT[filters.status] ?? (isWaiting(filters.status) ? "Tick orders, then Generate labels or print." : null) ?? "Tick orders to use these."}</span>
            </>
          ) : (
            <>
              <OrderMenu ids={ids} couriers={couriers} groups={groups} className="eo-btn" button={<>Shipping service ▾</>} only={["postage", "service"]} onDone={() => setSelected(new Set())} />
              <span className="eo-split">
                <OrderMenu ids={ids} couriers={couriers} groups={groups} className="eo-btn primary" button={<>Generate labels</>} direct="labels" onDone={() => setSelected(new Set())} />
                <OrderMenu ids={ids} couriers={couriers} groups={groups} className="eo-btn primary" button={<span aria-label="More label actions">▾</span>} only={["print_labels", "despatched_other", "manifest"]} onDone={() => setSelected(new Set())} />
              </span>
              <OrderMenu ids={ids} couriers={couriers} groups={groups} className="eo-btn" button={<>Mark as dispatched</>} direct="despatched" onDone={() => setSelected(new Set())} />
              <OrderMenu ids={ids} couriers={couriers} groups={groups} className="eo-btn" button={<>More ▾</>} only={["notes", "packlist", "tag", "untag", "group", "supplier", "clone", "edit", "manage", "batch", "cancel", "reset", filters.status === "archived" ? "unarchive" : "archive"]} onDone={() => setSelected(new Set())} />
              <OrderMenu ids={ids} couriers={couriers} groups={groups} className="eo-btn danger-text" button={<>Delete</>} direct="delete" onDone={() => setSelected(new Set())} />
              <span><b>{ids.length}</b> selected</span>
              <button type="button" className="linklike" onClick={() => setSelected(new Set())}>Clear</button>
            </>
          )}
        </div>
        <label className="eo-check eo-sort">
          Sort by:
          <select value={sort} onChange={(e) => router.push(pageHref({ sort: e.target.value, page: "" }))}>
            {SORTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
      </div>

      {layout === "table" ? (
        <OrdersGrid
          orders={orders}
          couriers={couriers}
          groups={groups}
          prefs={prefs}
          selected={selected}
          onToggle={toggle}
          onToggleAll={() => setSelected(allOn ? new Set() : new Set(orders.map((o) => o.id)))}
          onWidths={(widths) => setPrefs((p) => ({ ...p, widths }))}
          onOrder={(order) => setPrefs((p) => ({ ...p, order }))}
          onHide={(c) => setPrefs((p) => ({ ...p, hidden: [...new Set([...p.hidden, c])] }))}
        />
      ) : (
      <div className="table-scroll">
        <table className="eo-table">
          <thead>
            <tr>
              <th style={{ width: 200 }}>
                <label className="eo-check">
                  <input type="checkbox" checked={allOn} onChange={() => setSelected(allOn ? new Set() : new Set(orders.map((o) => o.id)))} aria-label="Select all orders on this page" /> Actions
                </label>
              </th>
              <th>Order</th>
              <th>Quantity</th>
              <th className="num">Subtotal</th>
              <th className="num">Total</th>
              <th className="num">Date sold</th>
              <th className="num">Date paid</th>
            </tr>
          </thead>
          <tbody>
            {orders.length === 0 && <tr><td colSpan={7} className="muted" style={{ padding: 24 }}>No orders match.</td></tr>}
            {orders.map((o) => {
              const st = statusOf(o);
              const open = st === "new" || st === "labelling";
              return (
                <tr key={o.id} className={selected.has(o.id) ? "sel" : ""}>
                  <td>
                    <div className="eo-act">
                      <label className="eo-check">
                        <input type="checkbox" checked={selected.has(o.id)} onChange={() => toggle(o.id)} aria-label={`Select order ${o.ref}`} />
                        {open ? (
                          <b className={o.dispatchLate ? "error" : ""}>Dispatch by {o.dispatchBy}</b>
                        ) : st === "shipped" ? (
                          <b className="eo-done">Dispatched{o.despatched ? ` ${o.despatched}` : ""}</b>
                        ) : (
                          <b className="muted">{o.statusLabel}</b>
                        )}
                        <span className="eo-truck" title={open ? "Waiting to be dispatched" : o.statusLabel}>🚚</span>
                      </label>
                      <div className="row" style={{ gap: 6, flexWrap: "nowrap", marginTop: 8 }}>
                        {open ? (
                          st === "labelling" ? (
                            <OrderMenu ids={[o.id]} status={st} couriers={couriers} groups={groups} className="eo-label" button={<>Mark as dispatched</>} direct="despatched" />
                          ) : (
                            <OrderMenu ids={[o.id]} status={st} couriers={couriers} groups={groups} className="eo-label" button={<>Generate label</>} direct="labels" />
                          )
                        ) : (
                          <Link href={`/orders/${o.id}`} className="button secondary eo-label">View order</Link>
                        )}
                        <OrderMenu ids={[o.id]} status={o.archived ? "archived" : st} couriers={couriers} groups={groups} className="eo-dots" button="⋮" />
                      </div>
                      {st === "labelling" && (
                        <div className="hint" style={{ marginTop: 6 }}>
                          {o.hasLabel ? (
                            <>
                              Label created{o.carrier ? ` (${o.carrier})` : ""} ·{" "}
                              <a href={`/orders/labels?ids=${o.id}`} target="_blank" rel="noreferrer">Print label</a>
                            </>
                          ) : (
                            <>In shipping file {o.batch ?? ""}: <Link href="/shipping">courier file on Despatch</Link></>
                          )}
                        </div>
                      )}
                    </div>
                  </td>
                  <td>
                    {o.items.map((i, n) => (
                      <div key={n} className="eo-order">
                        <div className="eo-photo">{i.image ? <img src={i.image} alt="" /> : <span className="muted" title={i.productId ? "This product has no photo yet" : "This SKU is not in your Products, and the marketplace has not sent a photo"}>No photo</span>}</div>
                        <div className="eo-info">
                          {n === 0 && (
                            <div className="eo-top">
                              <Link href={`/orders/${o.id}`} className="eo-ref"><b>{o.no}</b></Link>
                              <span className="eo-ch">{o.ref}</span>
                              <span className="eo-buyer">{o.customer || <span className="muted">No name</span>}</span>
                              <span className="eo-ch">{o.channel} · {o.trading}</span>
                            </div>
                          )}
                          {n === 0 && <OrderSigns signs={o.signs} />}
                          {n === 0 && !!o.csvFiles?.length && <div className="csv-marks">{o.csvFiles.slice(0, 2).map((x) => <Link key={x.id} href={`/orders?status=all&period=all&file=${x.id}`} className={`badge${x.kind === "export" ? " listed" : ""}`}>{x.text}</Link>)}{o.csvFiles.length > 2 && <span className="muted"> and {o.csvFiles.length - 2} more</span>}</div>}
                          {i.productId ? <Link href={`/products/${i.productId}`} className="eo-title">{i.title || i.sku}</Link> : <span className="eo-title">{i.title || i.sku}</span>}
                          {i.listingId && <div className="muted">{i.listingId}</div>}
                          {Object.keys(i.options ?? {}).length > 0 && (
                            <div>{Object.entries(i.options!).map(([k, v]) => <span key={k} style={{ marginRight: 10 }}>{k}: <b>{v}</b></span>)}</div>
                          )}
                          <div>Custom label (SKU): <b>{i.sku || "-"}</b>{!i.productId && i.sku && <span className="error" title="This SKU is not in your products"> (not in your products)</span>}</div>
                          {n === o.items.length - 1 && (
                            <>
                              {o.tracking ? (
                                <div>Tracking: <b>{o.tracking}</b> <span className="muted">{o.carrier}</span>{o.trackingError && <span className="error" title={o.trackingError}> not sent to channel</span>}</div>
                              ) : open ? (
                                <OrderMenu ids={[o.id]} status={st} couriers={couriers} groups={groups} className="linklike" button={<>+ Add tracking</>} direct="despatched_other" />
                              ) : null}
                              <div className="muted">Postcode {o.postcode || "-"}</div>
                              <div className="row" style={{ gap: 6, flexWrap: "nowrap" }}>
                                Shipping service: <b>{o.service || <span className="error">not chosen</span>}</b>
                                {open && <OrderMenu ids={[o.id]} status={st} couriers={couriers} groups={groups} className="linklike" button={<>Change</>} direct="service" />}
                              </div>
                              {o.tags.length > 0 && <div>{o.tags.map((t) => <span key={t} className="ot-tag">{t}</span>)}</div>}
                            </>
                          )}
                        </div>
                      </div>
                    ))}
                  </td>
                  <td>
                    {o.items.map((i, n) => (
                      <div key={n} className="eo-qty"><b>{i.qty}</b>{i.stock != null && <span className="muted"> ({Math.max(0, i.stock)} available)</span>}</div>
                    ))}
                  </td>
                  <td className="num">
                    <div>{money(o.subtotal)}</div>
                    {o.postage != null && <div className="muted">{o.postage > 0 ? `${money(o.postage)} postage` : "Free postage"}</div>}
                  </td>
                  <td className="num">{money(o.value)}</td>
                  <td className="num"><div>{o.dateFull}</div><div className="muted">{o.dateText}</div></td>
                  <td className="num">{o.dateFull}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      )}
      {showCols && (
        <ColumnChooser prefs={prefs} onChange={setPrefs} onClose={() => setShowCols(false)} onReset={() => setPrefs({ ...prefs, order: DEFAULT_ORDER, hidden: [], widths: {} })} />
      )}
      {pages > 1 && (
        <div className="row" style={{ justifyContent: "center", marginTop: 12 }}>
          {page > 1 && <Link className="button secondary" href={pageHref({ page: String(page - 1) })}>Previous</Link>}
          <span>Page <b>{page}</b> of <b>{pages}</b></span>
          {page < pages && <Link className="button secondary" href={pageHref({ page: String(page + 1) })}>Next</Link>}
        </div>
      )}
    </div>
  );
}
