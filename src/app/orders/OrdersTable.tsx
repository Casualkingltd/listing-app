"use client";

import { useEffect, useState } from "react";
import { ServiceOptions, type ServiceOpt } from "./ServiceOptions";
import Link from "next/link";
import { setOrderCourierAction, setOrderTagsAction } from "@/app/workflow-actions";
import { OrderMenu } from "./OrderMenu";
import { OrderSigns } from "./OrderSigns";

export type OrderView = {
  id: number;
  no: string; // ListFlow's own order number, e.g. LF00065
  ref: string;
  trading: string;
  channel: string; // "eBay", "Amazon", ...
  channelKey: string; // ebay, amazon, etsy, tiktok, temu, onbuy, other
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
  items: { itemId?: number; qty: number; title: string; sku: string; image: string | null; productId: number | null; options?: Record<string, string>; stock?: number | null; listingId?: string | null; price?: number | null; row?: string; supplier?: string }[];
  packageFormat: string;
  weightG: number;
  courierId: number | null;
  carrierName?: string;
  serviceCode?: string;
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
  subtotal?: number | null;
  postage?: number | null;
  dispatchBy?: string;
  dispatchLate?: boolean;
  /** When it must go out by, as a time to sort on. */
  dispatchDue?: number;
  archived?: boolean;
  dateFull?: string;
  /** Small status icons shown on the order (label created, printed, late...). */
  signs?: Sign[];
  hasLabel?: boolean;
  /** Orders CSV files this order was downloaded or imported in, newest first. */
  csvFiles?: { id: number; kind: "export" | "import"; text: string }[];
};
export type Sign = { key: string; label: string; tone: "ok" | "info" | "warn" | "bad" };

type ColId = "photo" | "group" | "channel" | "value" | "tags" | "date" | "batch" | "customer" | "products" | "package" | "service" | "tracking" | "enhancements" | "store_service";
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
type Prefs = { order: ColId[]; hidden: ColId[]; perPage: number; widths?: Record<string, number> };
const PREFS_KEY = "orders.table.v1";

function loadPrefs(): Prefs {
  const base: Prefs = { order: DEFAULT_ORDER, hidden: [], perPage: 50 };
  try {
    const p = JSON.parse(localStorage.getItem(PREFS_KEY) || "null") as Partial<Prefs> | null;
    if (!p) return base;
    const order = (p.order ?? []).filter((c) => DEFAULT_ORDER.includes(c));
    // New columns go where they sit by default, not at the end.
    DEFAULT_ORDER.forEach((c, i) => {
      if (!order.includes(c)) order.splice(Math.min(i, order.length), 0, c);
    });
    return { order, hidden: (p.hidden ?? []).filter((c) => DEFAULT_ORDER.includes(c)), perPage: p.perPage || 50, widths: p.widths ?? {} };
  } catch {
    return base;
  }
}

const CHANNEL_STYLE: Record<string, { color: string; text: string }> = {
  ebay: { color: "#0064d2", text: "eBay" },
  amazon: { color: "#ff9900", text: "amazon" },
  etsy: { color: "#f1641e", text: "Etsy" },
  tiktok: { color: "#111", text: "TikTok Shop" },
  temu: { color: "#fb7701", text: "Temu" },
  onbuy: { color: "#0070f2", text: "OnBuy" },
};
function flag(cc: string) {
  const c = (cc || "GB").toUpperCase();
  if (!/^[A-Z]{2}$/.test(c)) return "";
  return String.fromCodePoint(...[...(c === "UK" ? "GB" : c)].map((ch) => 0x1f1e6 + ch.charCodeAt(0) - 65));
}

export type { ColId, Prefs };
export { COLS, DEFAULT_ORDER, loadPrefs, PREFS_KEY };

/** The orders as a table with the columns you choose. Filters, sorting, paging and ticked orders come from the Orders toolbar. */
export function OrdersGrid({
  orders,
  couriers,
  groups,
  prefs,
  selected,
  onToggle,
  onToggleAll,
  onWidths,
  onOrder,
  onHide,
}: {
  orders: OrderView[];
  couriers: ServiceOpt[];
  groups: { key: string; label: string; kind: string }[];
  prefs: Prefs;
  selected: Set<number>;
  onToggle: (id: number) => void;
  onToggleAll: () => void;
  /** Called when a column edge is dragged (widths in px, kept in this browser). */
  onWidths?: (w: Record<string, number>) => void;
  /** Called when a column heading is dragged to a new place. */
  onOrder?: (order: ColId[]) => void;
  /** The eye button in a column's filter: hide that column. */
  onHide?: (c: ColId) => void;
}) {
  // Column filters: the ▾ on each heading (kept in this browser).
  const [filters, setFilters] = useState<Record<string, Filter>>({});
  const [openF, setOpenF] = useState<{ k: string; x: number; y: number } | null>(null);
  useEffect(() => {
    try { setFilters(JSON.parse(localStorage.getItem(FILTER_KEY) || "{}")); } catch {}
  }, []);
  const saveFilters = (f: Record<string, Filter>) => {
    setFilters(f);
    localStorage.setItem(FILTER_KEY, JSON.stringify(f));
  };
  const [sort, setSort] = useState<{ k: string; dir: 1 | -1 } | null>(null);
  useEffect(() => {
    try { setSort(JSON.parse(localStorage.getItem(SORT_KEY) || "null")); } catch {}
  }, []);
  const saveSort = (s: { k: string; dir: 1 | -1 } | null) => {
    setSort(s);
    localStorage.setItem(SORT_KEY, JSON.stringify(s));
  };
  const filtered = orders.filter((o) => Object.entries(filters).every(([k, f]) => matches(colText(k, o), f)));
  const shown = sort ? [...filtered].sort((a, b) => sort.dir * colText(sort.k, a).localeCompare(colText(sort.k, b), "en", { numeric: true })) : filtered;
  const isOn = (k: string) => Object.keys(filters).some((x) => x === k || x.startsWith(k + ".")) || sort?.k === k || sort?.k.startsWith(k + ".");
  const fbtn = (k: string, label: string) => (
    <button
      type="button"
      className={`ot-fbtn ${isOn(k) ? "on" : ""}`}
      title={isOn(k) ? `${label}: filtered or sorted` : `Filter or sort by ${label}`}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        setOpenF(openF?.k === k ? null : { k, x: Math.min(r.left - 8, window.innerWidth - 480), y: r.bottom + 6 });
      }}
    >▾</button>
  );
  const [drag, setDrag] = useState<ColId | null>(null);
  const [over, setOver] = useState<{ c: ColId; after: boolean } | null>(null);
  const drop = (target: ColId, after: boolean) => {
    if (!drag || drag === target) return;
    const order = prefs.order.filter((c) => c !== drag);
    order.splice(order.indexOf(target) + (after ? 1 : 0), 0, drag);
    onOrder?.(order);
  };
  const visible = prefs.order.filter((c) => !prefs.hidden.includes(c));
  const [live, setLive] = useState<Record<string, number> | null>(null);
  const widths = live ?? prefs.widths ?? {};
  const DEF: Record<string, number> = { _order: 250, _status: 120, ...Object.fromEntries(COLS.map((c) => [c.id, c.width ?? 120])) };
  const w = (k: string) => widths[k] ?? DEF[k] ?? 120;
  const total = w("_order") + w("_status") + visible.reduce((t, c) => t + w(c), 0);
  // Drag a column's right edge to make it wider or narrower; double-click puts it back.
  const grip = (k: string) => (
    <span
      className="ot-grip"
      title="Drag to resize. Double-click to reset."
      onDoubleClick={() => {
        const n = { ...widths };
        delete n[k];
        onWidths?.(n);
      }}
      onPointerDown={(e) => {
        e.preventDefault();
        const x0 = e.clientX;
        const w0 = w(k);
        let cur = { ...widths };
        const move = (ev: PointerEvent) => {
          cur = { ...widths, [k]: Math.max(50, Math.min(900, Math.round(w0 + ev.clientX - x0))) };
          setLive(cur);
        };
        const up = () => {
          window.removeEventListener("pointermove", move);
          window.removeEventListener("pointerup", up);
          document.body.classList.remove("col-resizing");
          setLive(null);
          onWidths?.(cur);
        };
        document.body.classList.add("col-resizing");
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
      }}
    />
  );
  const allOn = orders.length > 0 && orders.every((o) => selected.has(o.id));
  return (
    <div className="ot-scroll">
      <table className="ot-table ot-fixed" style={{ width: total }}>
        <colgroup>
          <col style={{ width: w("_order") }} />
          {visible.map((c) => <col key={c} style={{ width: w(c) }} />)}
          <col style={{ width: w("_status") }} />
        </colgroup>
        <thead>
          <tr>
            <th className="ot-sticky ot-rs">
              <div className="row" style={{ flexWrap: "nowrap", gap: 6 }}>
                <input type="checkbox" checked={allOn} onChange={onToggleAll} aria-label="Select all on this page" /> Order {fbtn("_order", "Order")}
              </div>
              {grip("_order")}
            </th>
            {visible.map((c) => {
              const col = COLS.find((x) => x.id === c)!;
              return (
                <th
                  key={c}
                  className={`ot-rs ot-move${drag === c ? " dragging" : ""}${over?.c === c ? (over.after ? " drop-after" : " drop-before") : ""}`}
                  draggable
                  title="Drag to move this column"
                  onDragStart={(e) => { setDrag(c); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", c); }}
                  onDragOver={(e) => {
                    if (!drag) return;
                    e.preventDefault();
                    const r = e.currentTarget.getBoundingClientRect();
                    setOver({ c, after: e.clientX > r.left + r.width / 2 });
                  }}
                  onDragLeave={() => setOver((o) => (o?.c === c ? null : o))}
                  onDrop={(e) => { e.preventDefault(); drop(c, over?.c === c ? over.after : false); setDrag(null); setOver(null); }}
                  onDragEnd={() => { setDrag(null); setOver(null); }}
                >
                  <span className="ot-handle" aria-hidden>⠿</span>{col.label} {fbtn(c, col.label)}{grip(c)}
                </th>
              );
            })}
            <th className="ot-rs">Status {fbtn("_status", "Status")}{grip("_status")}</th>
          </tr>
        </thead>
        <tbody>
          {orders.length > 0 && shown.length === 0 && (
            <tr><td colSpan={visible.length + 2} className="muted" style={{ padding: 24 }}>No orders match the column filters. <button type="button" className="linklike" onClick={() => saveFilters({})}>Clear filters</button></td></tr>
          )}
          {orders.length === 0 && (
            <tr><td colSpan={visible.length + 2} className="muted" style={{ padding: 24 }}>No orders match.</td></tr>
          )}
          {shown.map((o) => (
            <tr key={o.id} className={selected.has(o.id) ? "sel" : ""}>
              <td className="ot-sticky">
                <div className="row" style={{ flexWrap: "nowrap", gap: 8 }}>
                  <input type="checkbox" checked={selected.has(o.id)} onChange={() => onToggle(o.id)} aria-label={`Select order ${o.ref}`} />
                  <Link href={`/orders/${o.id}`} className="ot-num" title="Manage order">
                    <b>{o.no}</b>
                  </Link>
                  <OrderMenu ids={[o.id]} status={o.archived ? "archived" : o.status} couriers={couriers} groups={groups} button="⋯" />
                </div>
                <div className="signs-under"><OrderSigns signs={o.signs} /></div>
              </td>
              {visible.map((c) => <td key={c}>{cell(c, o, couriers)}</td>)}
              <td><span className={`ot-status s-${o.status}`}>{o.statusLabel}</span></td>
            </tr>
          ))}
        </tbody>
      </table>
      {openF && (
        <FilterPop
          parts={openF.k === "service"
            ? [
                { k: "service.carrier", title: "Carrier", choices: [...new Set(couriers.map((c) => c.group || "Other services"))] },
                { k: "service.name", title: "Shipping service" },
                { k: "service.code", title: "Shipping service code" },
              ]
            : [{ k: openF.k, title: openF.k === "_order" ? "Order" : openF.k === "_status" ? "Status" : COLS.find((c) => c.id === openF.k)?.label ?? "" }]}
          at={openF}
          filters={filters}
          sort={sort}
          onHide={openF.k.startsWith("_") ? undefined : () => { onHide?.(openF.k as ColId); setOpenF(null); }}
          onClose={() => setOpenF(null)}
          onApply={(n, s) => {
            saveFilters(n);
            saveSort(s);
            setOpenF(null);
          }}
        />
      )}
      {(Object.keys(filters).length > 0 || sort) && (
        <p className="hint" style={{ margin: "8px 0 0" }}>
          Showing {shown.length} of {orders.length} on this page, {Object.keys(filters).length ? `filtered by ${Object.keys(filters).map(partName).join(", ")}` : "all shown"}{sort ? `, sorted by ${partName(sort.k)} ${sort.dir === 1 ? "A–Z" : "Z–A"}` : ""}.{" "}
          <button type="button" className="linklike" onClick={() => { saveFilters({}); saveSort(null); }}>Clear filters and sorting</button>
        </p>
      )}
    </div>
  );
}

function cell(c: ColId, o: OrderView, couriers: ServiceOpt[]) {
  switch (c) {
    case "photo":
      return (
        <div className="ot-photos">
          {o.items.map((i, n) => (i.image ? <img key={n} src={i.image} alt={i.title} title={`${i.qty} x ${i.title || i.sku}`} /> : <div key={n} className="ot-nophoto" title={i.productId ? "This product has no photo yet" : "This SKU is not in your Products, and the marketplace has not sent a photo"}>No photo</div>))}
        </div>
      );
    case "channel": {
      const st = CHANNEL_STYLE[o.channelKey];
      return (
        <div className="ot-channel" title={`${o.channel} account: ${o.trading}`}>
          <div className="row" style={{ gap: 6, flexWrap: "nowrap" }}>
            <span className="ot-logo" style={{ color: st?.color ?? "#344054" }}>{st?.text ?? o.channel}</span>
            <span title={o.country}>{flag(o.country)}</span>
          </div>
          <div className="ot-ref" title={`${o.channel} · ${o.trading}`}>{o.ref}</div>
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
            <ServiceOptions services={couriers} />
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

export function ColumnChooser({ prefs, onChange, onClose, onReset }: { prefs: Prefs; onChange: (p: Prefs) => void; onClose: () => void; onReset: () => void }) {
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

// ---------- Column filters ----------

type Filter = { op: "has" | "not" | "is" | "isnt" | "empty" | "filled"; val: string };
const FILTER_KEY = "orders.table.filters";
const SORT_KEY = "orders.table.sort";
const OPS: Record<Filter["op"], string> = { has: "Contains", not: "Doesn't contain", is: "Is", isnt: "Is not", empty: "Is empty", filled: "Is not empty" };
const PART_NAMES: Record<string, string> = { _order: "Order", _status: "Status", "service.carrier": "Carrier", "service.name": "Shipping service", "service.code": "Service code" };
const partName = (k: string) => PART_NAMES[k] ?? COLS.find((c) => c.id === k)?.label ?? k;

/** The text a column shows for an order, used by its filter. */
function colText(k: string, o: OrderView): string {
  switch (k) {
    case "_order": return `${o.no} ${o.ref}`;
    case "_status": return o.statusLabel;
    case "channel": return `${o.channel} ${o.trading} ${o.ref} ${o.country}`;
    case "value": return o.value != null ? o.value.toFixed(2) : "";
    case "tags": return o.tags.join(", ");
    case "date": return `${o.dateDay} ${o.dateText} ${o.despatched ?? ""}`;
    case "batch": return o.batch ? String(o.batch) : "";
    case "customer": return `${o.customer} ${o.email} ${o.postcode} ${o.countryName}`;
    case "products": return o.items.map((i) => `${i.qty} ${i.title} ${i.sku}`).join(" ");
    case "package": return `${o.packageFormat} ${o.weightG}`;
    case "service": return o.service;
    case "service.carrier": return o.carrierName ?? "";
    case "service.name": return o.service;
    case "service.code": return o.serviceCode ?? "";
    case "tracking": return `${o.tracking} ${o.carrier}`;
    case "enhancements": return o.enhancements;
    case "store_service": return o.storeService;
    case "group": return o.group;
    case "photo": return "";
    default: return "";
  }
}

function matches(text: string, f: Filter) {
  const t = text.toLowerCase().trim();
  const v = f.val.toLowerCase().trim();
  if (f.op === "empty") return !t;
  if (f.op === "filled") return !!t;
  if (f.op === "is") return t === v || t.split(/\s+/).includes(v);
  if (f.op === "isnt") return !(t === v || t.split(/\s+/).includes(v));
  if (f.op === "not") return !t.includes(v);
  return t.includes(v);
}

type Part = { k: string; title: string; choices?: string[] };

/** The ▾ on a heading: one or more parts (e.g. Carrier, Service, Code), each with a filter and A–Z / Z–A sort. */
function FilterPop({ parts, at, filters, sort, onApply, onClose, onHide }: {
  parts: Part[];
  at: { x: number; y: number };
  filters: Record<string, Filter>;
  sort: { k: string; dir: 1 | -1 } | null;
  onApply: (f: Record<string, Filter>, s: { k: string; dir: 1 | -1 } | null) => void;
  onClose: () => void;
  onHide?: () => void;
}) {
  const [vals, setVals] = useState<Record<string, Filter>>(() => Object.fromEntries(parts.map((p) => [p.k, filters[p.k] ?? { op: p.choices ? "is" : "has", val: "" }])));
  const [srt, setSrt] = useState(sort && parts.some((p) => p.k === sort.k) ? sort : null);
  const set = (k: string, patch: Partial<Filter>) => setVals({ ...vals, [k]: { ...vals[k], ...patch } });
  return (
    <>
      <div className="ot-backdrop" onClick={onClose} />
      <form
        className="ot-fpop"
        style={{ left: Math.max(8, at.x), top: at.y }}
        onSubmit={(e) => {
          e.preventDefault();
          const n = { ...filters };
          for (const p of parts) {
            const f = vals[p.k];
            const need = f.op !== "empty" && f.op !== "filled";
            if (need && !f.val.trim()) delete n[p.k];
            else n[p.k] = { op: f.op, val: f.val.trim() };
          }
          onApply(n, srt ?? (sort && parts.some((p) => p.k === sort.k) ? null : sort));
        }}
      >
        {parts.map((p) => {
          const f = vals[p.k];
          const need = f.op !== "empty" && f.op !== "filled";
          return (
            <div key={p.k} className="ot-fpart">
              <div className="spread">
                <strong>{p.title}</strong>
                <span className="ot-sort">
                  Sort:
                  <label><input type="radio" name={`s-${p.k}`} checked={srt?.k === p.k && srt.dir === 1} onChange={() => setSrt({ k: p.k, dir: 1 })} /> A–Z</label>
                  <label><input type="radio" name={`s-${p.k}`} checked={srt?.k === p.k && srt.dir === -1} onChange={() => setSrt({ k: p.k, dir: -1 })} /> Z–A</label>
                </span>
              </div>
              <div className="row" style={{ gap: 8, flexWrap: "nowrap" }}>
                <select value={f.op} onChange={(e) => set(p.k, { op: e.target.value as Filter["op"] })} style={{ width: 170 }}>
                  {(p.choices ? (["is", "isnt", "empty", "filled"] as const) : (["has", "not", "is", "empty", "filled"] as const)).map((k) => <option key={k} value={k}>{OPS[k]}</option>)}
                </select>
                {need && (p.choices ? (
                  <select value={f.val} onChange={(e) => set(p.k, { val: e.target.value })}>
                    <option value="">Please select</option>
                    {p.choices.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                ) : (
                  <input value={f.val} onChange={(e) => set(p.k, { val: e.target.value })} placeholder="Type to filter" />
                ))}
              </div>
            </div>
          );
        })}
        <div className="spread" style={{ paddingTop: 4 }}>
          {onHide ? <button type="button" className="secondary" title="Hide this column" onClick={onHide}>⊘ Hide column</button> : <span />}
          <div className="row" style={{ gap: 6 }}>
            <button
              type="button"
              className="secondary"
              onClick={() => {
                const n = { ...filters };
                for (const p of parts) delete n[p.k];
                onApply(n, sort && parts.some((p) => p.k === sort.k) ? null : sort);
              }}
            >⊗ Reset</button>
            <button type="submit">✓ Apply</button>
          </div>
        </div>
        <span className="hint">Filters and sorts the orders on this page. Tick the ones you want, then use Shipping service ▾ to change them all.</span>
      </form>
    </>
  );
}
