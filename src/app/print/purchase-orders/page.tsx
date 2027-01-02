import Link from "next/link";
import { cookies } from "next/headers";
import { getPO, listPOs, productPhotos, shortfall } from "@/lib/purchasing";
import { listSuppliers } from "@/lib/products";
import type { Supplier } from "@/lib/db";
import { getSettings, ukNow, ukToUtc } from "@/lib/settings";
import { addressKey, byAddress } from "@/lib/postcode";
import { Options } from "./Options";
import { NEW_PAGE, PO_SHOW, PO_SHOW_COOKIE, PO_WHICH, type PoShow, type PoSort, type PoWhich } from "./which";

export const dynamic = "force-dynamic";

/** last: the stockroom row, or on a collection run the purchase order the item is on. */
type Item = { sku: string; code: string | null; title: string | null; last: string | null; qty: number; photo?: string | null };
type Sheet = { key: string; name: string; items: Item[] };

const n = (x: number, one: string) => `${x} ${one}${x === 1 ? "" : "s"}`;
/** "Style2" before "Style10". */
const bySku = (a: Item, b: Item) => a.sku.localeCompare(b.sku, "en-GB", { numeric: true, sensitivity: "base" });
const units = (items: Item[]) => items.reduce((a, i) => a + i.qty, 0);
/** A saved UTC time as a UK date, e.g. 24/12/2026. */
const ukDate = (utc: string) => new Date(`${utc.replace(" ", "T").slice(0, 19)}Z`).toLocaleDateString("en-GB", { timeZone: "Europe/London" });

/** The phone number, and the WhatsApp number when it is a different one. */
function numbers(s: Supplier) {
  const phone = s.phone?.trim();
  const wa = s.whatsapp?.trim();
  const same = (x: string) => x.replace(/\D/g, "").replace(/^(0044|44|0)/, "");
  return [phone, wa && (!phone || same(wa) !== same(phone)) && `WhatsApp ${wa}`].filter(Boolean).join(" · ");
}

/** The chosen suppliers' purchase orders, or the collection run, one supplier straight after another on the same page. */
export default async function PrintPurchaseOrders({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const run = sp.list === "run";
  // First visit: every supplier is ticked. After that the form says exactly what is ticked, which can be nothing.
  const set = sp.set === "1";
  const which: PoWhich = typeof sp.which === "string" && Object.hasOwn(PO_WHICH, sp.which) ? (sp.which as PoWhich) : "open";
  const extra = !run && sp.extra === "1";
  const saved = (await cookies()).get(PO_SHOW_COOKIE)?.value.split(".");
  const wanted = set ? [sp.show ?? [], sp[NEW_PAGE] ?? [], sp.sort ?? []].flat() : saved ?? Object.keys(PO_SHOW);
  const show = (Object.keys(PO_SHOW) as PoShow[]).filter((k) => wanted.includes(k));
  const newpage = wanted.includes(NEW_PAGE);
  const sort: PoSort = wanted.includes("byname") ? "byname" : "byaddress";
  const suppliers = listSuppliers(); // by name
  if (sort === "byaddress") {
    const keys = new Map(suppliers.map((s) => [s.id, addressKey(s.address)]));
    suppliers.sort((a, b) => byAddress(keys.get(a.id)!, keys.get(b.id)!));
  }
  const ticked = new Set([sp.s ?? []].flat().map(Number));
  const chosen = suppliers.filter((s) => !set || ticked.has(s.id));

  const today = ukToUtc(ukNow().date, "00:00")!.slice(0, 19);
  const pos = listPOs(100000)
    .filter((p) => {
      if (run && (p.status !== "open" || p.fulfilment === "delivery")) return false;
      if (which === "today") return p.status !== "cancelled" && p.created_at.replace(" ", "T") >= today;
      return p.status === "open" && (which === "open" || !!p.done_at === (which === "ordered"));
    })
    .reverse() // oldest first
    .map((p) => ({
      ...p,
      items: getPO(p.id)!.lines
        .map((l) => ({ sku: l.sku, code: l.supplier_sku, title: l.title, last: run ? `${p.po_number}${p.paid_at ? ", paid online" : ""}` : l.stock_location, qty: run ? l.qty - l.received_qty : l.qty, photo: l.photo }))
        .filter((i) => i.qty > 0),
    }))
    .filter((p) => p.items.length);
  const loose = new Map(extra ? suppliers.map((s) => [s.id, shortfall(s.id)]) : []);
  const counts = suppliers.map((s) => {
    const mine = pos.filter((p) => p.supplier_id === s.id);
    return { id: s.id, name: s.name, orders: mine.length, units: mine.reduce((a, p) => a + units(p.items), 0) + (loose.get(s.id) ?? []).reduce((a, l) => a + l.need, 0) };
  });

  const groups = chosen
    .map((s) => {
      const mine = pos.filter((p) => p.supplier_id === s.id);
      const sheets: Sheet[] = run
        ? mine.length ? [{ key: "run", name: "", items: mine.flatMap((p) => p.items) }] : []
        : mine.map((p) => ({ key: p.po_number, name: `${p.po_number} · ${ukDate(p.created_at)} · ${p.fulfilment === "delivery" ? "For delivery" : "For collection"}`, items: p.items }));
      const more = loose.get(s.id) ?? [];
      if (more.length) {
        const pics = productPhotos(more.map((l) => l.product_id));
        sheets.push({ key: "more", name: "Not on a purchase order yet", items: more.map((l) => ({ sku: l.sku, code: l.supplier_sku, title: l.title, last: l.stock_location, qty: l.need, photo: pics.get(l.product_id) })) });
      }
      const contact: Record<"person" | "phone" | "address", string> = {
        person: s.contact_name?.trim() ?? "",
        phone: numbers(s),
        address: s.address?.trim().replace(/\s*,?\s*\n+\s*/g, ", ") ?? "",
      };
      return { ...s, sheets, contact };
    })
    .filter((g) => g.sheets.length);
  const none = set ? chosen.filter((s) => !groups.some((g) => g.id === s.id)) : [];
  const details = (["person", "phone", "address"] as const).filter((k) => show.includes(k));
  const missing = groups.map((g) => ({ g, what: (["person", "phone", "address"] as const).filter((k) => !g.contact[k] && (details.includes(k) || (k === "address" && sort === "byaddress"))).map((k) => PO_SHOW[k].toLowerCase()) })).filter((m) => m.what.length);
  const all = groups.flatMap((g) => g.sheets);

  const s = getSettings();
  const from = run ? "" : [s.business_name, s.business_address?.replace(/\s*\n+\s*/g, ", "), s.business_email, s.business_phone, s.vat_number && `VAT no. ${s.vat_number}`].filter(Boolean).join(" · ");
  return (
    <div className={`print-page po-run${newpage ? " po-newpage" : ""}`}>
      <nav className="tabs no-print" aria-label="What to print">
        <Link href="/print/purchase-orders" className={`tab-link${run ? "" : " active"}`}>Purchase orders</Link>
        <Link href="/print/purchase-orders?list=run" className={`tab-link${run ? " active" : ""}`}>Collection run</Link>
      </nav>
      <Options key={run ? "run" : "po"} run={run} suppliers={counts} chosen={chosen.map((x) => x.id)} which={which} extra={extra} show={show} sort={sort} newpage={newpage} />
      {none.length > 0 && <p className="warn no-print">Nothing to {run ? "collect from" : "print for"} {none.map((x) => x.name).join(", ")}.</p>}
      {missing.length > 0 && (
        <details className="warn no-print" style={{ marginBottom: 14 }}>
          <summary>{n(missing.length, "supplier")} with contact details not filled in{sort === "byaddress" && missing.some((m) => !m.g.contact.address) && ". Suppliers without an address are at the end of the queue"}</summary>
          <ul className="plain">{missing.map(({ g, what }) => <li key={g.id}><Link href={`/suppliers/${g.id}`}>{g.name}</Link>: no {what.join(", no ")}</li>)}</ul>
        </details>
      )}
      <h1>{run ? "Collection run" : "Purchase orders"}</h1>
      <p className="muted">
        {n(groups.length, "supplier")}, {n(all.reduce((a, x) => a + units(x.items), 0), "unit")} · Printed {new Date().toLocaleString("en-GB", { timeZone: "Europe/London", dateStyle: "medium", timeStyle: "short" })}
      </p>
      {!newpage && from && <p className="po-from">{from}</p>}
      {groups.length === 0 && <p>{!chosen.length ? "Tick at least one supplier." : run ? "Nothing to collect." : "No purchase orders to print."}</p>}
      {groups.map((g, stop) => (
        <section key={g.id} className="po-sup">
          {newpage && from && <p className="po-from">{from}</p>}
          {g.sheets.map((x, first) => {
            const pics = show.includes("photos") && x.items.some((i) => i.photo);
            const lines = first === 0 ? details.filter((k) => g.contact[k] || k === "address") : [];
            return (
              <table key={x.key} className={x.items.length <= 5 ? "po-short" : undefined}>
                <colgroup><col style={{ width: 34 }} />{pics && <col style={{ width: 76 }} />}<col style={{ width: 56 }} /><col style={{ width: "17%" }} /><col style={{ width: "20%" }} /><col /><col style={{ width: run ? "19%" : "12%" }} /></colgroup>
                {/* The supplier's name is in the table head, so it is printed again when the list runs onto another page. */}
                <thead>
                  <tr>
                    <th colSpan={pics ? 7 : 6} className="po-name">
                      <span>{stop + 1}. {g.name}</span> {x.name && `${x.name} · `}{n(units(x.items), "unit")}
                      {lines.length > 0 && <div className="po-contact">{lines.map((k) => <div key={k}>{PO_SHOW[k]}: <b>{g.contact[k] || "not saved"}</b></div>)}</div>}
                    </th>
                  </tr>
                  <tr><th>✓</th>{pics && <th>Photo</th>}<th>Qty</th><th>Supplier code</th><th>SKU</th><th>Item</th><th>{run ? "Purchase order" : "Row"}</th></tr>
                </thead>
                <tbody>
                  {[...x.items].sort(bySku).map((i, k) => (
                    <tr key={k}><td>☐</td>{pics && <td className="po-pic">{i.photo && <img src={`/files/${encodeURIComponent(i.photo)}`} alt="" />}</td>}<td className="po-qty">{i.qty}</td><td>{i.code}</td><td>{i.sku}</td><td>{i.title}</td><td>{i.last}</td></tr>
                  ))}
                </tbody>
              </table>
            );
          })}
        </section>
      ))}
    </div>
  );
}
