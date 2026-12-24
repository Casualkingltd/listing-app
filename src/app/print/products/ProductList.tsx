"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { PrintLine, PrintProduct, PrintSupplier } from "@/lib/productPrint";

type Col = "no" | "photo" | "title" | "options" | "code" | "sku" | "cost" | "fresh" | "notes" | "stock" | "row" | "sell";
/** What can be shown, in the order it is printed. Width in px; the product name takes what is left. */
const COLS: { key: Col; label: string; head?: string; width?: number; on?: boolean; ours?: boolean }[] = [
  { key: "no", label: "Line number", head: "No.", width: 38, on: true },
  { key: "photo", label: "Picture", width: 88, on: true },
  { key: "title", label: "Title", head: "Product", on: true },
  { key: "options", label: "Sizes and colours", on: true },
  { key: "code", label: "Supplier code", width: 92, on: true },
  { key: "sku", label: "Our SKU", head: "SKU", width: 112, on: true },
  { key: "cost", label: "Price now (what you pay)", head: "Price now", width: 90, on: true },
  { key: "fresh", label: "New price (empty, to write in)", head: "New price", width: 96, on: true },
  { key: "notes", label: "Notes (empty, to write in)", head: "Notes", width: 120 },
  { key: "sell", label: "Selling price", width: 76, ours: true },
  { key: "stock", label: "Stock", width: 56, ours: true },
  { key: "row", label: "Stockroom row", head: "Row", width: 70, ours: true },
];
const SORTS = { title: "Title", sku: "Our SKU", code: "Supplier code" } as const;
type Sort = keyof typeof SORTS;

type View = { show: Col[]; each: boolean; newpage: boolean; sort: Sort };
const START: View = { show: COLS.filter((c) => c.on).map((c) => c.key), each: false, newpage: true, sort: "title" };
const SAVED = "listflow-product-print";

const nat = (a: string, b: string) => Number(!a) - Number(!b) || a.localeCompare(b, "en-GB", { numeric: true, sensitivity: "base" });
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
/** "£4.50", or "£4.50 to £6.00" when the sizes differ. */
function money(all: (number | null)[]) {
  const known = all.filter((x): x is number => x != null);
  if (!known.length) return "";
  const [lo, hi] = [Math.min(...known), Math.max(...known)].map((x) => `£${x.toFixed(2)}`);
  return lo === hi ? lo : `${lo} to ${hi}`;
}

export function ProductList({ suppliers, from, date }: { suppliers: PrintSupplier[]; from: string; date: string }) {
  const [view, setView] = useState<View>(START);
  const [waiting, setWaiting] = useState(false);
  const page = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      const v = JSON.parse(localStorage.getItem(SAVED) ?? "null") as View | null;
      if (v) setView({ show: COLS.filter((c) => !c.ours && v.show.includes(c.key)).map((c) => c.key), each: !!v.each, newpage: !!v.newpage, sort: Object.hasOwn(SORTS, v.sort) ? v.sort : "title" });
    } catch {}
  }, []);
  const change = (part: Partial<View>) => {
    const next = { ...view, ...part };
    setView(next);
    // The columns that are not for suppliers are never remembered, so they cannot be printed by mistake next time.
    try {
      localStorage.setItem(SAVED, JSON.stringify({ ...next, show: next.show.filter((k) => !COLS.find((c) => c.key === k)!.ours) }));
    } catch {}
  };
  const has = (k: Col) => view.show.includes(k);
  const tick = (k: Col) => change({ show: has(k) ? view.show.filter((x) => x !== k) : [...view.show, k] });

  const print = async () => {
    setWaiting(true);
    await Promise.all([...page.current!.querySelectorAll("img")].map((i) => i.complete || new Promise((done) => { i.onload = i.onerror = done; })));
    setWaiting(false);
    window.print();
  };

  // Title and sizes share one column.
  const named = has("title") || has("options");
  const cols = COLS.filter((c) => (c.key === "title" ? named : c.key !== "options" && has(c.key)));
  const wide = cols.reduce((a, c) => a + (c.width ?? 0), 0) > 530;
  const total = suppliers.reduce((a, s) => a + s.products.length, 0);
  const ours = COLS.filter((c) => c.ours && has(c.key));
  const header = (
    <div className="pl-head">
      <h1>Product list</h1>
      <p>{[from, date].filter(Boolean).join(" · ")}</p>
    </div>
  );

  const box = (c: (typeof COLS)[number]) => (
    <label key={c.key}><input type="checkbox" checked={has(c.key)} onChange={() => tick(c.key)} /> {c.label}</label>
  );

  /** The rows of one product: one for all its sizes and colours, or one for each. */
  const rows = (p: PrintProduct, no: number) => {
    const lines: PrintLine[] = view.each ? p.lines : [{ ...p.lines[0], sku: p.sku, code: p.code, row: p.row, photo: p.photo ?? p.lines.find((l) => l.photo)?.photo ?? null }];
    return lines.map((l, i) => {
      const all = view.each ? [l] : p.lines;
      const first = i === 0;
      const cell: Record<Col, ReactNode> = {
        no: first ? no : "",
        photo: l.photo && (first || l.photo !== lines[i - 1].photo) ? <img src={`/files/${encodeURIComponent(l.photo)}?small=1`} alt="" /> : null,
        title: (
          <>
            {first && has("title") && <div>{p.title || p.sku}</div>}
            {view.each ? l.label && <div className="pl-size">{l.label}</div> : has("options") && p.options && <div className="pl-options">{p.options}</div>}
          </>
        ),
        options: null,
        code: l.code,
        sku: l.sku,
        cost: money(all.map((x) => x.cost)),
        fresh: null,
        notes: null,
        sell: money(all.map((x) => x.sell)),
        stock: all.reduce((a, x) => a + x.stock, 0),
        row: l.row,
      };
      return <tr key={i}>{cols.map((c) => <td key={c.key} className={`pl-${c.key}`}>{cell[c.key]}</td>)}</tr>;
    });
  };

  return (
    <div ref={page} className={`print-page product-list${view.newpage ? " pl-newpage" : ""}`}>
      <div className="card no-print pl-choose">
        <div className="spread">
          <strong>{count(total, "product")} from {count(suppliers.length, "supplier")}. Tick what to show:</strong>
          <button type="button" disabled={waiting || !total || !cols.length} onClick={print}>{waiting ? "Loading pictures..." : "Print"}</button>
        </div>
        <div className="pl-ticks">{COLS.filter((c) => !c.ours).map(box)}</div>
        <div className="pl-ticks"><span className="muted">Not for suppliers:</span>{COLS.filter((c) => c.ours).map(box)}</div>
        <div className="pl-ticks pl-more">
          <label>Order by <select value={view.sort} onChange={(e) => change({ sort: e.target.value as Sort })}>{Object.entries(SORTS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label><input type="checkbox" checked={view.each} onChange={() => change({ each: !view.each })} /> Every size and colour on its own line</label>
          {suppliers.length > 1 && <label><input type="checkbox" checked={view.newpage} onChange={() => change({ newpage: !view.newpage })} /> Each supplier on a new page</label>}
        </div>
      </div>
      {ours.length > 0 && <p className="warn no-print">This list shows your {ours.map((c) => c.label.toLowerCase()).join(", ")}. Untick before giving it to a supplier.</p>}
      {wide && <style>{`@media print { @page { size: A4 landscape; } }`}</style>}

      {!total && <p>No products to print. Go back to Products and tick some.</p>}
      {total > 0 && !view.newpage && header}
      {cols.length > 0 && suppliers.map((s) => (
        <section key={s.key} className="pl-supplier">
          {view.newpage && header}
          <table>
            <colgroup>{cols.map((c) => <col key={c.key} style={c.width ? { width: c.width } : undefined} />)}</colgroup>
            {/* The supplier's name is in the table head, so it is printed again on every page of the list. */}
            <thead>
              <tr><th colSpan={cols.length} className="pl-name"><span>{s.name}</span> {count(s.products.length, "product")}</th></tr>
              <tr>{cols.map((c) => <th key={c.key}>{c.head ?? c.label}</th>)}</tr>
            </thead>
            {[...s.products].sort((a, b) => nat(a[view.sort], b[view.sort]) || nat(a.sku, b.sku)).map((p, i) => <tbody key={p.id}>{rows(p, i + 1)}</tbody>)}
          </table>
        </section>
      ))}
    </div>
  );
}
