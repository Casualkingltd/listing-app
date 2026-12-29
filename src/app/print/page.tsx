import { inHand } from "@/lib/stockControl";
import { orderNo } from "@/lib/orderNo";

const units = (n: number) => `${n} unit${n === 1 ? "" : "s"}`;
import Link from "next/link";
import { db } from "@/lib/db";
import { itemsFor, listOrders } from "@/lib/shipping";
import { allShortfalls, getPO, listPOs } from "@/lib/purchasing";
import { getSettings } from "@/lib/settings";
import { audit, orderList, shown } from "@/lib/audit";
import { buyerAccess, NO_ACCESS } from "@/lib/buyerData";
import { readCut, ukText } from "@/lib/cutoff";
import { PrintButton } from "./PrintButton";
import { PackingList, type PackParams } from "./PackingList";
import { OrdersPrint } from "./OrdersPrint";
import type { OrderParams } from "@/lib/orderPrint";

export const dynamic = "force-dynamic";

type Line = { sku: string; title: string; row: string; supplier: string; qty: number; extra?: string; photo?: string | null };
const GROUPS = { sku: "SKU", supplier: "Supplier", item: "Item", row: "Stockroom row" } as const;
type Group = keyof typeof GROUPS;

function keyOf(l: Line, g: Group) {
  return g === "sku" ? l.sku : g === "supplier" ? l.supplier || "No supplier" : g === "item" ? l.title || l.sku : l.row || "No row";
}

/** Natural sort so "Row 2" comes before "Row 10". */
const nat = (a: string, b: string) => a.localeCompare(b, "en-GB", { numeric: true, sensitivity: "base" });

function Grouped({ lines, group, qtyLabel }: { lines: Line[]; group: Group; qtyLabel: string }) {
  const groups = new Map<string, Line[]>();
  for (const l of lines) {
    const k = keyOf(l, group);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(l);
  }
  // A photo column only when at least one line has a photo (purchase orders and the collection run).
  const photos = lines.some((l) => l.photo);
  const keys = [...groups.keys()].sort((a, b) => Number(a.startsWith("No ")) - Number(b.startsWith("No ")) || nat(a, b));
  return (
    <>
      {keys.map((k) => {
        const ls = groups.get(k)!.sort((a, b) => nat(a.row, b.row) || nat(a.sku, b.sku));
        return (
          <section key={k} className="print-group">
            <h2>{GROUPS[group]}: {k} <span className="muted">({units(ls.reduce((a, l) => a + l.qty, 0))})</span></h2>
            <table style={{ tableLayout: "fixed" }}>
              <thead><tr><th style={{ width: 30 }}>✓</th>{photos && <th style={{ width: 96 }}>Photo</th>}<th>{qtyLabel}</th><th>SKU</th><th>Item</th><th>Row</th><th>Supplier</th><th>Notes</th></tr></thead>
              <tbody>
                {ls.map((l, i) => (
                  <tr key={i}><td>☐</td>{photos && <td className="print-photo">{l.photo && <img src={`/files/${encodeURIComponent(l.photo)}`} alt="" />}</td>}<td><strong>{l.qty}</strong></td><td>{l.sku}</td><td>{l.title}</td><td>{l.row}</td><td>{l.supplier}</td><td>{l.extra}</td></tr>
                ))}
              </tbody>
            </table>
          </section>
        );
      })}
    </>
  );
}

export default async function PrintPage({ searchParams }: { searchParams: Promise<{ type?: string; group?: string; batch?: string; po?: string; ids?: string; cut?: string } & PackParams & OrderParams> }) {
  const sp = await searchParams;
  const type = sp.type ?? "picklist";
  if (type === "packlist") return <PackingList sp={sp} />;
  if (type === "orders") return <OrdersPrint sp={sp} />;
  const group = (sp.group && sp.group in GROUPS ? sp.group : "row") as Group;
  const s = getSettings();
  const packer = type === "packing" ? await buyerAccess("Despatch notes") : null;
  if (type === "packing" && !packer) return <p className="warn">{NO_ACCESS}</p>;
  let title = "";
  let body: React.ReactNode = null;

  if (type === "picklist" || type === "packing") {
    const batch = Number(sp.batch) || undefined;
    const pick = (sp.ids ?? "").split(",").map(Number).filter((n) => n > 0);
    const orders = pick.length
      ? listOrders({ limit: 20000 }).filter((o) => pick.includes(o.id))
      : batch ? listOrders({ batch }) : listOrders({ status: "new" });
    const live = orders.filter((o) => o.status !== "cancelled" && o.status !== "deleted");
    const items = itemsFor(live.map((o) => o.id));
    if (packer) await audit("notes", packer, orderList(live.map((o) => orderNo(o.id))), { request: pick.length ? `Despatch notes for ${pick.length} ticked order(s)` : batch ? `Despatch notes for shipping file ${batch}` : "Despatch notes for all new orders", result: shown(live) });
    if (type === "packing" && live.length)
      db().prepare(`UPDATE orders SET note_printed_at = datetime('now') WHERE id IN (${live.map(() => "?").join(",")})`).run(...live.map((o) => o.id));
    if (type === "picklist") {
      title = `Pick list${batch ? `, shipping file ${batch}` : ", orders to ship"}`;
      const merged = new Map<string, Line>();
      for (const i of items) {
        const k = i.sku ?? i.title ?? "?";
        const m = merged.get(k);
        if (m) {
          m.qty += i.qty;
          m.extra += `, ${orderNo(i.order_id)}`;
        } else
          merged.set(k, { sku: i.sku ?? "", title: i.product_title || i.title || "", row: i.stock_location ?? "", supplier: i.supplier_name ?? "", qty: i.qty, extra: orderNo(i.order_id) });
      }
      body = <Grouped lines={[...merged.values()]} group={group} qtyLabel="Pick" />;
    } else {
      title = `${pick.length ? "Despatch notes" : "Packing slips"}${batch ? `, shipping file ${batch}` : ""}`;
      body = live.map((o) => (
        <section key={o.id} className="slip">
          <div className="spread">
            <div>
              <strong>{o.buyer_name}</strong><br />
              {[o.address1, o.address2, o.address3, o.city, o.county, o.postcode].filter(Boolean).join(", ")}
            </div>
            <div style={{ textAlign: "right" }}>Order {orderNo(o.id)}<br />{o.order_ref}<br />{o.order_date.slice(0, 10)}<br />{o.account_name}</div>
          </div>
          <table style={{ marginTop: 8 }}>
            <thead><tr><th>Qty</th><th>SKU</th><th>Item</th><th>Row</th></tr></thead>
            <tbody>
              {items.filter((i) => i.order_id === o.id).map((i, n) => (
                <tr key={n}><td>{i.qty}</td><td>{i.sku}</td><td>{i.product_title || i.title}</td><td>{i.stock_location}</td></tr>
              ))}
            </tbody>
          </table>
          {s.business_name && <p className="muted">Thank you for your order. {s.business_name}{s.vat_number ? ` · VAT no. ${s.vat_number}` : ""}</p>}
          {(s.returns_note || s.return_address) && (
            <p className="muted" style={{ whiteSpace: "pre-line" }}>
              {s.returns_note || `Returns accepted within ${s.returns_days || 30} days.`}
              {(s.return_address || s.business_address) && `\nReturn to: ${(s.return_address || s.business_address).replace(/\n+/g, ", ")}`}
            </p>
          )}
          {s.label_size === "6x4" && <style>{`@media print { @page { size: 4in 6in; margin: 0.15in; } }`}</style>}
        </section>
      ));
    }
  } else if (type === "shortfall") {
    title = "What to order";
    const cut = readCut(sp.cut);
    if (cut.mode !== "none") title += `, orders up to ${ukText(cut.at)}`;
    const lines: Line[] = allShortfalls(cut).flatMap(({ supplier, lines }) =>
      lines.map((l) => ({ sku: l.sku, title: l.title ?? "", row: l.stock_location ?? "", supplier: supplier.name, qty: l.need, extra: l.supplier_sku ?? "" })),
    );
    body = <Grouped lines={lines} group={group} qtyLabel="Order" />;
  } else if (type === "stock") {
    title = "Stock list";
    const rows = db()
      .prepare(`SELECT p.sku, p.title, p.stock_location, p.stock_qty, p.keep_qty, p.supplier_oos, p.manual_qty, s.name AS supplier FROM products p LEFT JOIN suppliers s ON s.id = p.supplier_id
        WHERE NOT EXISTS (SELECT 1 FROM products c WHERE c.parent_id = p.id)`)
      .all() as { sku: string; title: string | null; stock_location: string | null; stock_qty: number; keep_qty: number | null; supplier_oos: number; manual_qty: number | null; supplier: string | null }[];
    body = <Grouped lines={rows.map((r) => ({ sku: r.sku, title: r.title ?? "", row: r.stock_location ?? "", supplier: r.supplier ?? "", qty: inHand(r), extra: "Count: ____" }))} group={group} qtyLabel="In hand" />;
  } else if (type === "collection") {
    // One section per supplier: everything to pick up, so nothing is missed on the collection run.
    title = "Collection run";
    const pos = listPOs(500).filter((p) => p.status === "open" && p.fulfilment !== "delivery");
    const lines: Line[] = [];
    for (const p of pos) {
      const full = getPO(p.id)!;
      for (const l of full.lines) {
        const left = l.qty - l.received_qty;
        if (left > 0) lines.push({ sku: l.sku, title: l.title ?? "", row: l.stock_location ?? "", supplier: p.supplier_name, qty: left, extra: `${p.po_number}${l.supplier_sku ? " · " + l.supplier_sku : ""}${p.paid_at ? " · paid online" : ""}`, photo: l.photo });
      }
    }
    body = lines.length ? <Grouped lines={lines} group={group === "row" ? "supplier" : group} qtyLabel="Collect" /> : <p>Nothing to collect.</p>;
  } else if (type === "po") {
    const po = getPO(Number(sp.po));
    title = po ? `Purchase order ${po.po_number}` : "Purchase order";
    body = po && (
      <>
        <div className="spread" style={{ alignItems: "flex-start" }}>
          <div><strong>{s.business_name}</strong><br /><span style={{ whiteSpace: "pre-line" }}>{s.business_address}</span><br />{s.business_email} {s.business_phone}</div>
          <div style={{ textAlign: "right" }}>To: <strong>{po.supplier_name}</strong><br />{po.supplier_email}<br />Date: {po.created_at.slice(0, 10)}<br /><strong>{po.fulfilment === "delivery" ? "For delivery" : "For collection"}</strong>{s.vat_number && <><br />Our VAT no. {s.vat_number}</>}</div>
        </div>
        <Grouped lines={po.lines.map((l) => ({ sku: l.sku, title: l.title ?? "", row: l.stock_location ?? "", supplier: po.supplier_name, qty: l.qty, extra: l.supplier_sku ?? "", photo: l.photo }))} group={group === "row" ? "supplier" : group} qtyLabel="Qty" />
      </>
    );
  }

  const base = new URLSearchParams(Object.entries(sp).filter(([, v]) => v) as [string, string][]);
  const groupLink = (g: Group) => {
    const p = new URLSearchParams(base);
    p.set("group", g);
    return `/print?${p}`;
  };
  return (
    <div className="print-page">
      <div className="spread no-print" style={{ marginBottom: 12 }}>
        <div className="row">
          Group by:
          {(Object.keys(GROUPS) as Group[]).map((g) => (
            <Link key={g} href={groupLink(g)} className={`button ${g === group ? "" : "secondary"}`}>{GROUPS[g]}</Link>
          ))}
        </div>
        <PrintButton />
      </div>
      <h1>{title}</h1>
      <p className="muted">Printed {new Date().toLocaleString("en-GB", { timeZone: "Europe/London" })}</p>
      {body}
    </div>
  );
}
