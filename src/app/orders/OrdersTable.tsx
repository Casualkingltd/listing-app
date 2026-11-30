"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { bulkOrdersAction, setOrderCourierAction, setOrderTagsAction } from "@/app/workflow-actions";

export type OrderView = {
  id: number;
  ref: string;
  trading: string;
  channel: string; // "eBay", "Amazon", ...
  channelKey: string; // ebay, amazon, etsy, tiktok, other
  country: string;
  value: number | null;
  tags: string[];
  dateIso: string;
  dateText: string;
  dateDay: string; // Today, Yesterday, 28 Nov
  despatched: string | null;
  batch: number | null;
  customer: string;
  email: string;
  postcode: string;
  countryName: string;
  items: { qty: number; title: string; sku: string; image: string | null; productId: number | null }[];
  packageFormat: string;
  weightG: number;
  courierId: number | null;
  service: string;
  storeService: string;
  tracking: string;
  carrier: string;
  trackingError: string | null;
  enhancements: string;
  status: string;
  statusLabel: string;
  canEdit: boolean;
  group: string;
  groupManual: boolean;
};

type ColId = "group" | "channel" | "value" | "tags" | "date" | "batch" | "customer" | "products" | "package" | "service" | "tracking" | "enhancements" | "store_service";
const COLS: { id: ColId; label: string; width?: number }[] = [
  { id: "channel", label: "Channel & reference", width: 190 },
  { id: "value", label: "Order value", width: 90 },
  { id: "tags", label: "Tags", width: 110 },
  { id: "date", label: "Date", width: 150 },
  { id: "batch", label: "Batch", width: 70 },
  { id: "customer", label: "Customer", width: 190 },
  { id: "products", label: "Product details", width: 230 },
  { id: "package", label: "Package format", width: 110 },
  { id: "service", label: "Shipping service", width: 190 },
  { id: "tracking", label: "Tracking", width: 150 },
  { id: "enhancements", label: "Enhancements", width: 110 },
  { id: "store_service", label: "Store shipping service", width: 150 },
  { id: "group", label: "Group", width: 140 },
];
const DEFAULT_ORDER = COLS.map((c) => c.id);

// Filterable fields. "is" fields get a pick list, "text" fields a Contains box.
type FieldId = "group" | "trading" | "channel" | "ref" | "value" | "tags" | "date" | "batch" | "customer" | "product" | "package" | "service" | "tracking" | "enhancements" | "store_service" | "status";
type Field = { id: FieldId; label: string; kind: "is" | "text" | "sort"; get: (o: OrderView) => string | number };
const FIELDS: Record<FieldId, Field> = {
  trading: { id: "trading", label: "Trading name", kind: "is", get: (o) => o.trading },
  channel: { id: "channel", label: "Channel", kind: "is", get: (o) => o.channel },
  ref: { id: "ref", label: "Channel reference", kind: "text", get: (o) => o.ref },
  value: { id: "value", label: "Order value", kind: "sort", get: (o) => o.value ?? 0 },
  tags: { id: "tags", label: "Tags", kind: "is", get: (o) => o.tags.join(", ") },
  date: { id: "date", label: "Order date", kind: "is", get: (o) => o.dateIso },
  batch: { id: "batch", label: "Batch", kind: "is", get: (o) => (o.batch ? String(o.batch) : "") },
  customer: { id: "customer", label: "Customer", kind: "text", get: (o) => `${o.customer} ${o.email} ${o.postcode} ${o.countryName}` },
  product: { id: "product", label: "Product (title or SKU)", kind: "text", get: (o) => o.items.map((i) => `${i.title} ${i.sku}`).join(" ") },
  package: { id: "package", label: "Package format", kind: "is", get: (o) => o.packageFormat },
  service: { id: "service", label: "Shipping service", kind: "is", get: (o) => o.service },
  tracking: { id: "tracking", label: "Tracking number", kind: "text", get: (o) => `${o.tracking} ${o.carrier}` },
  enhancements: { id: "enhancements", label: "Enhancements", kind: "is", get: (o) => o.enhancements },
  store_service: { id: "store_service", label: "Store shipping service", kind: "is", get: (o) => o.storeService },
  status: { id: "status", label: "Status", kind: "is", get: (o) => o.statusLabel },
  group: { id: "group", label: "Group", kind: "is", get: (o) => o.group },
};
const COL_FIELDS: Record<ColId | "order" | "status", FieldId[]> = {
  order: ["trading", "channel", "ref"],
  channel: ["trading", "channel", "ref"],
  value: ["value"],
  tags: ["tags"],
  date: ["date"],
  batch: ["batch"],
  customer: ["customer"],
  products: ["product"],
  package: ["package"],
  service: ["service"],
  tracking: ["tracking"],
  enhancements: ["enhancements"],
  store_service: ["store_service"],
  status: ["status"],
  group: ["group"],
};
const DATE_CHOICES = ["Today", "Yesterday", "Last 7 days", "Last 30 days"];

type Filter = { op: "is" | "not" | "contains" | "equals"; value: string };
type Prefs = { order: ColId[]; hidden: ColId[]; perPage: number };
const PREFS_KEY = "orders.table.v1";

function loadPrefs(): Prefs {
  const base: Prefs = { order: DEFAULT_ORDER, hidden: [], perPage: 50 };
  try {
    const p = JSON.parse(localStorage.getItem(PREFS_KEY) || "null") as Partial<Prefs> | null;
    if (!p) return base;
    const order = (p.order ?? []).filter((c) => DEFAULT_ORDER.includes(c));
    for (const c of DEFAULT_ORDER) if (!order.includes(c)) order.push(c);
    return { order, hidden: (p.hidden ?? []).filter((c) => DEFAULT_ORDER.includes(c)), perPage: p.perPage || 50 };
  } catch {
    return base;
  }
}

function matchDate(iso: string, choice: string) {
  const d = new Date(iso).getTime();
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (choice === "Today") return d >= start;
  if (choice === "Yesterday") return d >= start - 864e5 && d < start;
  if (choice === "Last 7 days") return d >= start - 6 * 864e5;
  if (choice === "Last 30 days") return d >= start - 29 * 864e5;
  return true;
}

function passes(o: OrderView, id: FieldId, f: Filter) {
  if (!f.value) return true;
  if (id === "date") return matchDate(o.dateIso, f.value);
  const v = String(FIELDS[id].get(o)).toLowerCase();
  const want = f.value.toLowerCase();
  if (id === "tags") {
    const has = o.tags.some((t) => t.toLowerCase() === want);
    return f.op === "not" ? !has : has;
  }
  if (f.op === "contains") return v.includes(want);
  if (f.op === "not") return v !== want;
  return v === want;
}

const CHANNEL_STYLE: Record<string, { color: string; text: string }> = {
  ebay: { color: "#0064d2", text: "eBay" },
  amazon: { color: "#ff9900", text: "amazon" },
  etsy: { color: "#f1641e", text: "Etsy" },
  tiktok: { color: "#111", text: "TikTok Shop" },
};
function flag(cc: string) {
  const c = (cc || "GB").toUpperCase();
  if (!/^[A-Z]{2}$/.test(c)) return "";
  return String.fromCodePoint(...[...(c === "UK" ? "GB" : c)].map((ch) => 0x1f1e6 + ch.charCodeAt(0) - 65));
}

export function OrdersTable({
  orders,
  couriers,
  groups,
  backHref,
}: {
  orders: OrderView[];
  couriers: { id: number; name: string }[];
  groups: { key: string; label: string; kind: string }[];
  backHref: string;
}) {
  const [prefs, setPrefs] = useState<Prefs>({ order: DEFAULT_ORDER, hidden: [], perPage: 50 });
  const [ready, setReady] = useState(false);
  useEffect(() => {
    setPrefs(loadPrefs());
    setReady(true);
  }, []);
  useEffect(() => {
    if (ready) localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  }, [prefs, ready]);

  const [filters, setFilters] = useState<Partial<Record<FieldId, Filter>>>({});
  const [sort, setSort] = useState<{ field: FieldId; dir: 1 | -1 } | null>(null);
  const [openCol, setOpenCol] = useState<string | null>(null);
  const [anchor, setAnchor] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const [showCols, setShowCols] = useState(false);
  const [page, setPage] = useState(1);
  useEffect(() => {
    if (!openCol) return;
    const opened = Date.now();
    const close = (e: Event) => {
      const t = e.target as Element | null;
      if (t instanceof Element && t.closest(".ot-panel")) return;
      if (Date.now() - opened < 300) return; // ignore the scroll that brought the column into view
      setOpenCol(null);
    };
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [openCol]);
  const [selected, setSelected] = useState<Set<number>>(new Set());

  const options = useMemo(() => {
    const m: Partial<Record<FieldId, string[]>> = {};
    for (const f of Object.values(FIELDS)) {
      if (f.kind !== "is") continue;
      if (f.id === "date") m.date = DATE_CHOICES;
      else if (f.id === "tags") m.tags = [...new Set(orders.flatMap((o) => o.tags))].sort();
      else m[f.id] = [...new Set(orders.map((o) => String(f.get(o))).filter(Boolean))].sort();
    }
    return m;
  }, [orders]);

  const shown = useMemo(() => {
    let rows = orders.filter((o) => Object.entries(filters).every(([id, f]) => passes(o, id as FieldId, f!)));
    if (sort) {
      const g = FIELDS[sort.field].get;
      rows = [...rows].sort((a, b) => {
        const x = g(a), y = g(b);
        return (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true })) * sort.dir;
      });
    }
    return rows;
  }, [orders, filters, sort]);

  const pages = Math.max(1, Math.ceil(shown.length / prefs.perPage));
  const cur = Math.min(page, pages);
  const pageRows = shown.slice((cur - 1) * prefs.perPage, cur * prefs.perPage);
  const visible = prefs.order.filter((c) => !prefs.hidden.includes(c));
  const activeCount = Object.values(filters).filter((f) => f?.value).length;
  const allOnPage = pageRows.length > 0 && pageRows.every((o) => selected.has(o.id));

  const toggleAll = () => {
    const s = new Set(selected);
    for (const o of pageRows) allOnPage ? s.delete(o.id) : s.add(o.id);
    setSelected(s);
  };
  const toggle = (id: number) => {
    const s = new Set(selected);
    s.has(id) ? s.delete(id) : s.add(id);
    setSelected(s);
  };

  const headerCell = (key: ColId | "order" | "status", label: string, width?: number) => (
    <th key={key} style={{ width }}>{headerInner(key, label)}</th>
  );
  const headerInner = (key: ColId | "order" | "status", label: string) => {
    const fields = COL_FIELDS[key];
    const on = fields.some((f) => filters[f]?.value) || (sort && fields.includes(sort.field));
    return (
      <>
        <button type="button" className={`ot-head ${on ? "on" : ""}`} onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setAnchor({ top: r.bottom + 2, left: Math.max(8, Math.min(r.left, window.innerWidth - 476)) });
            setOpenCol(openCol === key ? null : key);
          }} title={`Filter or sort by ${label}`}>
          <span>{label}</span>
          <span className="ot-caret">{on ? "▼" : "▾"}</span>
        </button>
        {openCol === key && (
          <FilterPanel
            anchor={anchor}
            fields={fields}
            options={options}
            filters={filters}
            sort={sort}
            onClose={() => setOpenCol(null)}
            onApply={(nf, ns) => {
              setFilters((prev) => {
                const next = { ...prev };
                for (const f of fields) {
                  if (nf[f]?.value) next[f] = nf[f];
                  else delete next[f];
                }
                return next;
              });
              if (ns) setSort(ns);
              else if (sort && fields.includes(sort.field)) setSort(null);
              setPage(1);
              setOpenCol(null);
            }}
          />
        )}
      </>
    );
  };

  const ids = [...selected].join(",");

  return (
    <div className="ot">
      <div className="ot-bar">
        <button type="button" className="secondary ot-iconbtn" onClick={() => setShowCols(true)} title="Choose columns">
          ☰ Columns <span className="ot-count">{visible.length + 2}</span>
        </button>
        <button type="button" className="secondary ot-iconbtn" disabled={cur <= 1} onClick={() => setPage(cur - 1)} aria-label="Previous page">◀</button>
        <span>Page <b>{cur}</b> of <b>{pages}</b></span>
        <button type="button" className="secondary ot-iconbtn" disabled={cur >= pages} onClick={() => setPage(cur + 1)} aria-label="Next page">▶</button>
        <span className="muted">|</span>
        <span className="muted">
          Rows <b>{shown.length ? (cur - 1) * prefs.perPage + 1 : 0}</b> to <b>{Math.min(cur * prefs.perPage, shown.length)}</b> of <b>{shown.length}</b>
        </span>
        <select value={prefs.perPage} onChange={(e) => { setPrefs({ ...prefs, perPage: Number(e.target.value) }); setPage(1); }} style={{ width: 160 }}>
          {[25, 50, 100, 250, 500].map((n) => <option key={n} value={n}>{n} rows per page</option>)}
        </select>
        {(activeCount > 0 || sort) && (
          <button type="button" className="secondary" onClick={() => { setFilters({}); setSort(null); setPage(1); }}>
            Clear filters{activeCount ? ` (${activeCount})` : ""}
          </button>
        )}
      </div>

      {selected.size > 0 && (
        <div className="ot-bulk">
          <b>{selected.size} selected</b>
          <form action={bulkOrdersAction} className="row" onSubmit={() => setTimeout(() => setSelected(new Set()), 0)}>
            <input type="hidden" name="ids" value={ids} />
            <input type="hidden" name="op" value="courier" />
            <select name="courier_id" defaultValue="" style={{ width: 190 }}>
              <option value="">Choose shipping service</option>
              {couriers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <button className="secondary">Set service</button>
          </form>
          <form action={bulkOrdersAction} className="row" onSubmit={() => setTimeout(() => setSelected(new Set()), 0)}>
            <input type="hidden" name="ids" value={ids} />
            <input type="hidden" name="op" value="group" />
            <select name="group" defaultValue="" style={{ width: 210 }}>
              <option value="">Automatic (by supplier)</option>
              <optgroup label="Suppliers">
                {groups.filter((g) => g.kind === "supplier").map((g) => <option key={g.key} value={g.key}>{g.label}</option>)}
              </optgroup>
              {groups.some((g) => g.kind === "group") && (
                <optgroup label="Your groups">
                  {groups.filter((g) => g.kind === "group").map((g) => <option key={g.key} value={g.key}>{g.label}</option>)}
                </optgroup>
              )}
              <option value="misc">Miscellaneous orders</option>
            </select>
            <button className="secondary">Move to group</button>
          </form>
          <form action={bulkOrdersAction} className="row">
            <input type="hidden" name="ids" value={ids} />
            <input type="hidden" name="op" value="tag" />
            <input name="tag" placeholder="Tag, e.g. Priority" style={{ width: 150 }} list="ot-tags" />
            <datalist id="ot-tags">{(options.tags ?? []).map((t) => <option key={t} value={t} />)}</datalist>
            <button className="secondary">Add tag</button>
          </form>
          <form action={bulkOrdersAction} onSubmit={(e) => { if (!confirm(`Cancel ${selected.size} order(s)? Items go back into stock.`)) e.preventDefault(); else setTimeout(() => setSelected(new Set()), 0); }}>
            <input type="hidden" name="ids" value={ids} />
            <input type="hidden" name="op" value="cancel" />
            <button className="secondary">Cancel</button>
          </form>
          <form action={bulkOrdersAction} onSubmit={(e) => { if (!confirm(`Delete ${selected.size} order(s)? They disappear from every list.`)) e.preventDefault(); else setTimeout(() => setSelected(new Set()), 0); }}>
            <input type="hidden" name="ids" value={ids} />
            <input type="hidden" name="op" value="delete" />
            <button className="danger-outline">Delete</button>
          </form>
          <button type="button" className="secondary" onClick={() => setSelected(new Set())}>Clear selection</button>
        </div>
      )}

      {openCol && <div className="ot-backdrop" onClick={() => setOpenCol(null)} />}
      <div className="ot-scroll">
        <table className="ot-table">
          <thead>
            <tr>
              <th style={{ width: 130 }} className="ot-sticky">
                <div className="row" style={{ flexWrap: "nowrap", gap: 6 }}>
                  <input type="checkbox" checked={allOnPage} onChange={toggleAll} aria-label="Select all on this page" />
                  {headerInner("order", "Order")}
                </div>
              </th>
              {visible.map((c) => {
                const col = COLS.find((x) => x.id === c)!;
                return headerCell(c, col.label, col.width);
              })}
              {headerCell("status", "Status", 120)}
            </tr>
          </thead>
          <tbody>
            {pageRows.length === 0 && (
              <tr><td colSpan={visible.length + 2} className="muted" style={{ padding: 24 }}>No orders match.</td></tr>
            )}
            {pageRows.map((o) => (
              <tr key={o.id} className={selected.has(o.id) ? "sel" : ""}>
                <td className="ot-sticky">
                  <div className="row" style={{ flexWrap: "nowrap", gap: 8 }}>
                    <input type="checkbox" checked={selected.has(o.id)} onChange={() => toggle(o.id)} aria-label={`Select order ${o.ref}`} />
                    <b className="ot-num">{o.id}</b>
                    <RowMenu o={o} backHref={backHref} />
                  </div>
                </td>
                {visible.map((c) => <td key={c}>{cell(c, o, couriers)}</td>)}
                <td><span className={`ot-status s-${o.status}`}>{o.statusLabel}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {showCols && (
        <ColumnChooser
          prefs={prefs}
          onChange={setPrefs}
          onClose={() => setShowCols(false)}
          onReset={() => setPrefs({ ...prefs, order: DEFAULT_ORDER, hidden: [] })}
        />
      )}
    </div>
  );
}

function cell(c: ColId, o: OrderView, couriers: { id: number; name: string }[]) {
  switch (c) {
    case "channel": {
      const st = CHANNEL_STYLE[o.channelKey];
      return (
        <div className="ot-channel">
          <div className="row" style={{ gap: 6, flexWrap: "nowrap" }}>
            <span className="ot-logo" style={{ color: st?.color ?? "#344054" }}>{st?.text ?? o.channel}</span>
            <span title={o.country}>{flag(o.country)}</span>
          </div>
          <div className="muted">{o.trading}</div>
          <div className="ot-ref">{o.ref}</div>
        </div>
      );
    }
    case "value":
      return o.value != null ? `£${o.value.toFixed(2)}` : <span className="muted">-</span>;
    case "tags":
      return (
        <form action={setOrderTagsAction}>
          <input type="hidden" name="id" value={o.id} />
          <div className="ot-tags">{o.tags.map((t) => <span key={t} className="ot-tag">{t}</span>)}</div>
          <details className="ot-mini">
            <summary>{o.tags.length ? "Edit" : "+ Tag"}</summary>
            <div className="row" style={{ flexWrap: "nowrap", marginTop: 4 }}>
              <input name="tags" defaultValue={o.tags.join(", ")} placeholder="Comma separated" style={{ width: 130 }} />
              <button className="secondary" style={{ padding: "4px 8px" }}>Save</button>
            </div>
          </details>
        </form>
      );
    case "date":
      return (
        <div className="ot-date">
          <div><span className="ot-star">★</span> {o.dateDay} <span className="muted">{o.dateText}</span></div>
          <div className="muted">✉ {o.despatched ? `Despatched ${o.despatched}` : "Not yet despatched"}</div>
        </div>
      );
    case "batch":
      return o.batch ? <Link href={`/shipping?batch=${o.batch}`}>{o.batch}</Link> : <span className="muted">-</span>;
    case "customer":
      return (
        <div>
          <div>{o.customer || <span className="muted">No name</span>}</div>
          {o.email && <div className="muted ot-ellipsis" title={o.email}>{o.email}</div>}
          <div>{o.postcode}</div>
          <div>{o.countryName}</div>
        </div>
      );
    case "products":
      return (
        <div className="stack" style={{ gap: 6 }}>
          {o.items.map((i, n) => (
            <div key={n} className="row" style={{ flexWrap: "nowrap", gap: 8 }}>
              {i.image ? <img src={i.image} alt="" className="ot-thumb" /> : <div className="ot-thumb" />}
              <div style={{ minWidth: 0 }}>
                <div className="ot-ellipsis" title={i.title}><b>{i.qty}</b> x {i.title || i.sku}</div>
                {i.productId ? <Link href={`/products/${i.productId}`} className="muted">{i.sku}</Link> : <span className="error" title="This SKU is not in your products">{i.sku || "No SKU"}</span>}
              </div>
            </div>
          ))}
        </div>
      );
    case "package":
      return (
        <div>
          <div>{o.packageFormat}</div>
          <div className="muted">{o.weightG}g</div>
        </div>
      );
    case "service":
      return o.canEdit ? (
        <form action={setOrderCourierAction} className="row" style={{ flexWrap: "nowrap", gap: 4 }}>
          <input type="hidden" name="id" value={o.id} />
          <select name="courier_id" defaultValue={o.courierId ?? ""} style={{ width: 150 }} onChange={(e) => e.currentTarget.form?.requestSubmit()}>
            <option value="">Not planned yet</option>
            {couriers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </form>
      ) : (
        o.service || <span className="muted">-</span>
      );
    case "tracking":
      return (
        <div>
          {o.tracking ? <><div>{o.tracking}</div><div className="muted">{o.carrier}</div></> : <span className="muted">No tracking yet</span>}
          {o.trackingError && <div className="error" title={o.trackingError}>Not sent to channel</div>}
        </div>
      );
    case "enhancements":
      return o.enhancements || <span className="muted">-</span>;
    case "store_service":
      return o.storeService || <span className="muted">-</span>;
    case "group":
      return (
        <div>
          <div>{o.group}</div>
          <div className="muted" style={{ fontSize: 12 }}>{o.groupManual ? "Moved by hand" : "Automatic"}</div>
        </div>
      );
  }
}

function RowMenu({ o, backHref }: { o: OrderView; backHref: string }) {
  const [pos, setPos] = useState({ top: 0, left: 0 });
  return (
    <details
      className="ot-menu"
      onToggle={(e) => {
        const r = (e.currentTarget.querySelector("summary") as HTMLElement).getBoundingClientRect();
        setPos({ top: Math.min(r.bottom + 2, window.innerHeight - 100), left: r.left });
      }}
    >
      <summary aria-label="Order actions">⋯</summary>
      <div className="ot-menu-box" style={{ top: pos.top, left: pos.left }}>
        {o.canEdit && (
          <form action={bulkOrdersAction} onSubmit={(e) => { if (!confirm(`Cancel order ${o.ref}? Items go back into stock.`)) e.preventDefault(); }}>
            <input type="hidden" name="ids" value={o.id} />
            <input type="hidden" name="op" value="cancel" />
            <button className="linkish">Cancel order</button>
          </form>
        )}
        <form action={bulkOrdersAction} onSubmit={(e) => { if (!confirm(`Delete order ${o.ref}?${o.canEdit ? " Its items go back into stock." : ""}`)) e.preventDefault(); }}>
          <input type="hidden" name="ids" value={o.id} />
          <input type="hidden" name="op" value="delete" />
          <input type="hidden" name="back" value={backHref} />
          <button className="linkish danger-text">Delete order</button>
        </form>
      </div>
    </details>
  );
}

function FilterPanel({
  anchor,
  fields,
  options,
  filters,
  sort,
  onApply,
  onClose,
}: {
  anchor: { top: number; left: number };
  fields: FieldId[];
  options: Partial<Record<FieldId, string[]>>;
  filters: Partial<Record<FieldId, Filter>>;
  sort: { field: FieldId; dir: 1 | -1 } | null;
  onApply: (f: Partial<Record<FieldId, Filter>>, s: { field: FieldId; dir: 1 | -1 } | null) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<Partial<Record<FieldId, Filter>>>(() => {
    const d: Partial<Record<FieldId, Filter>> = {};
    for (const f of fields) d[f] = filters[f] ?? { op: FIELDS[f].kind === "text" ? "contains" : "is", value: "" };
    return d;
  });
  const [s, setS] = useState(sort && fields.includes(sort.field) ? sort : null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  const set = (f: FieldId, patch: Partial<Filter>) => setDraft({ ...draft, [f]: { ...draft[f]!, ...patch } });
  return (
    <div className="ot-panel" ref={ref} style={{ top: anchor.top, left: anchor.left, maxHeight: `calc(100vh - ${anchor.top + 12}px)` }} onClick={(e) => e.stopPropagation()}>
      {fields.map((f) => {
        const def = FIELDS[f];
        const d = draft[f]!;
        return (
          <div key={f} className="ot-panel-row">
            <div className="spread">
              <b>{def.label}</b>
              <span className="ot-sort">
                Sort:
                <label><input type="radio" name={`sort-${f}`} checked={s?.field === f && s.dir === 1} onChange={() => setS({ field: f, dir: 1 })} /> {f === "value" ? "Low–High" : f === "date" ? "Oldest" : "A–Z"}</label>
                <label><input type="radio" name={`sort-${f}`} checked={s?.field === f && s.dir === -1} onChange={() => setS({ field: f, dir: -1 })} /> {f === "value" ? "High–Low" : f === "date" ? "Newest" : "Z–A"}</label>
              </span>
            </div>
            {def.kind !== "sort" && (
              <div className="ot-panel-inputs">
                {def.kind === "is" ? (
                  <>
                    <select value={d.op} onChange={(e) => set(f, { op: e.target.value as Filter["op"] })} disabled={f === "date"}>
                      <option value="is">Is</option>
                      {f !== "date" && <option value="not">Is not</option>}
                    </select>
                    <select value={d.value} onChange={(e) => set(f, { value: e.target.value })}>
                      <option value="">Please select</option>
                      {(options[f] ?? []).map((v) => <option key={v} value={v}>{v}</option>)}
                    </select>
                  </>
                ) : (
                  <>
                    <select value={d.op} onChange={(e) => set(f, { op: e.target.value as Filter["op"] })}>
                      <option value="contains">Contains</option>
                      <option value="equals">Is exactly</option>
                    </select>
                    <input value={d.value} onChange={(e) => set(f, { value: e.target.value })} onKeyDown={(e) => e.key === "Enter" && onApply(draft, s)} autoFocus={f === fields[fields.length - 1]} />
                  </>
                )}
              </div>
            )}
          </div>
        );
      })}
      <div className="spread ot-panel-foot">
        <button type="button" className="secondary" onClick={onClose} title="Close">✕</button>
        <div className="row">
          <button
            type="button"
            className="secondary"
            onClick={() => {
              const d: Partial<Record<FieldId, Filter>> = {};
              for (const f of fields) d[f] = { op: FIELDS[f].kind === "text" ? "contains" : "is", value: "" };
              setDraft(d);
              setS(null);
              onApply(d, null);
            }}
          >
            Reset
          </button>
          <button type="button" onClick={() => onApply(draft, s)}>✓ Apply</button>
        </div>
      </div>
    </div>
  );
}

function ColumnChooser({ prefs, onChange, onClose, onReset }: { prefs: Prefs; onChange: (p: Prefs) => void; onClose: () => void; onReset: () => void }) {
  const [drag, setDrag] = useState<ColId | null>(null);
  const move = (from: ColId, to: ColId) => {
    if (from === to) return;
    const order = prefs.order.filter((c) => c !== from);
    order.splice(order.indexOf(to), 0, from);
    onChange({ ...prefs, order });
  };
  const nudge = (c: ColId, by: number) => {
    const order = [...prefs.order];
    const i = order.indexOf(c);
    const j = i + by;
    if (j < 0 || j >= order.length) return;
    [order[i], order[j]] = [order[j], order[i]];
    onChange({ ...prefs, order });
  };
  return (
    <>
      <div className="ot-backdrop dim" onClick={onClose} />
      <aside className="ot-cols">
        <div className="spread">
          <h2 style={{ margin: 0 }}>Columns</h2>
          <button type="button" className="secondary" onClick={onClose}>Done</button>
        </div>
        <p className="hint">Tick to show, untick to hide. Drag the handle to change the order.</p>
        <label className="ot-col fixed"><input type="checkbox" checked disabled /> Order</label>
        <div className="ot-sep" />
        {prefs.order.map((c) => {
          const col = COLS.find((x) => x.id === c)!;
          const on = !prefs.hidden.includes(c);
          return (
            <div
              key={c}
              className={`ot-col ${drag === c ? "dragging" : ""}`}
              draggable
              onDragStart={() => setDrag(c)}
              onDragEnd={() => setDrag(null)}
              onDragOver={(e) => {
                e.preventDefault();
                if (drag && drag !== c) move(drag, c);
              }}
            >
              <span className="ot-grip" title="Drag to move">⋮⋮</span>
              <label style={{ flex: 1 }}>
                <input
                  type="checkbox"
                  checked={on}
                  onChange={() => onChange({ ...prefs, hidden: on ? [...prefs.hidden, c] : prefs.hidden.filter((h) => h !== c) })}
                />{" "}
                {col.label}
              </label>
              <button type="button" className="ot-nudge" onClick={() => nudge(c, -1)} aria-label={`Move ${col.label} up`}>↑</button>
              <button type="button" className="ot-nudge" onClick={() => nudge(c, 1)} aria-label={`Move ${col.label} down`}>↓</button>
            </div>
          );
        })}
        <div className="ot-sep" />
        <label className="ot-col fixed"><input type="checkbox" checked disabled /> Status</label>
        <div style={{ marginTop: 16 }}>
          <button type="button" className="secondary" onClick={onReset}>⟲ Reset columns</button>
        </div>
      </aside>
    </>
  );
}
