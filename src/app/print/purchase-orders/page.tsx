import { getPO, listPOs, productPhotos, shortfall } from "@/lib/purchasing";
import { listSuppliers } from "@/lib/products";
import { getSettings, ukNow, ukToUtc } from "@/lib/settings";
import { Options } from "./Options";
import { PO_WHICH, type PoWhich } from "./which";

export const dynamic = "force-dynamic";

type Item = { sku: string; code: string | null; title: string | null; row: string | null; qty: number; photo?: string | null };
type Sheet = { key: string; name: string; note: string; items: Item[] };

const n = (x: number, one: string) => `${x} ${one}${x === 1 ? "" : "s"}`;
/** "Style2" before "Style10". */
const bySku = (a: Item, b: Item) => a.sku.localeCompare(b.sku, "en-GB", { numeric: true, sensitivity: "base" });
const units = (items: Item[]) => items.reduce((a, i) => a + i.qty, 0);
/** A saved UTC time as a UK date, e.g. 24/12/2026. */
const ukDate = (utc: string) => new Date(`${utc.replace(" ", "T").slice(0, 19)}Z`).toLocaleDateString("en-GB", { timeZone: "Europe/London" });

/** The chosen suppliers' purchase orders, one straight after another on the same page. */
export default async function PrintPurchaseOrders({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  // First visit: everything is ticked. After that the form says exactly what is ticked, which can be nothing.
  const set = sp.set === "1";
  const which: PoWhich = typeof sp.which === "string" && Object.hasOwn(PO_WHICH, sp.which) ? (sp.which as PoWhich) : "open";
  const extra = sp.extra === "1";
  const photos = !set || sp.photos === "1";
  const newpage = sp.newpage === "1";
  const suppliers = listSuppliers();
  const ticked = new Set([sp.s ?? []].flat().map(Number));
  const chosen = suppliers.filter((s) => !set || ticked.has(s.id));

  const today = ukToUtc(ukNow().date, "00:00")!.slice(0, 19);
  const pos = listPOs(100000)
    .filter((p) => (which === "today" ? p.status !== "cancelled" && p.created_at.replace(" ", "T") >= today : p.status === "open" && (which === "open" || !p.done_at)))
    .reverse(); // oldest first
  const loose = new Map(extra ? suppliers.map((s) => [s.id, shortfall(s.id)]) : []);
  const counts = suppliers.map((s) => {
    const mine = pos.filter((p) => p.supplier_id === s.id);
    return { id: s.id, name: s.name, orders: mine.length, units: mine.reduce((a, p) => a + p.units, 0) + (loose.get(s.id) ?? []).reduce((a, l) => a + l.need, 0) };
  });

  const groups = chosen
    .map((s) => {
      const sheets: Sheet[] = pos
        .filter((p) => p.supplier_id === s.id)
        .map((p) => ({
          key: p.po_number,
          name: p.po_number,
          note: `${ukDate(p.created_at)} · ${p.fulfilment === "delivery" ? "For delivery" : "For collection"}`,
          items: getPO(p.id)!.lines.map((l) => ({ sku: l.sku, code: l.supplier_sku, title: l.title, row: l.stock_location, qty: l.qty, photo: l.photo })),
        }));
      const more = loose.get(s.id) ?? [];
      if (more.length) {
        const pics = productPhotos(more.map((l) => l.product_id));
        sheets.push({ key: "more", name: "Not on a purchase order yet", note: "", items: more.map((l) => ({ sku: l.sku, code: l.supplier_sku, title: l.title, row: l.stock_location, qty: l.need, photo: pics.get(l.product_id) })) });
      }
      return { ...s, sheets };
    })
    .filter((g) => g.sheets.length);
  const none = set ? chosen.filter((s) => !groups.some((g) => g.id === s.id)) : [];
  const all = groups.flatMap((g) => g.sheets);

  const s = getSettings();
  const from = [s.business_name, s.business_address?.replace(/\s*\n+\s*/g, ", "), s.business_email, s.business_phone, s.vat_number && `VAT no. ${s.vat_number}`].filter(Boolean).join(" · ");
  return (
    <div className={`print-page po-run${newpage ? " po-newpage" : ""}`}>
      <Options suppliers={counts} chosen={chosen.map((x) => x.id)} which={which} extra={extra} photos={photos} newpage={newpage} />
      {none.length > 0 && <p className="warn no-print">Nothing to print for {none.map((x) => x.name).join(", ")}.</p>}
      <h1>Purchase orders</h1>
      <p className="muted">
        {n(groups.length, "supplier")}, {n(all.reduce((a, x) => a + units(x.items), 0), "unit")} · Printed {new Date().toLocaleString("en-GB", { timeZone: "Europe/London", dateStyle: "medium", timeStyle: "short" })}
      </p>
      {!newpage && from && <p className="po-from">{from}</p>}
      {groups.length === 0 && <p>{chosen.length ? "No purchase orders to print." : "Tick at least one supplier."}</p>}
      {groups.map((g) => (
        <section key={g.id} className="po-sup">
          {newpage && from && <p className="po-from">{from}</p>}
          {g.sheets.map((x) => {
            const pics = photos && x.items.some((i) => i.photo);
            return (
              <table key={x.key}>
                <colgroup><col style={{ width: 34 }} />{pics && <col style={{ width: 76 }} />}<col style={{ width: 56 }} /><col style={{ width: "17%" }} /><col style={{ width: "20%" }} /><col /><col style={{ width: "12%" }} /></colgroup>
                {/* The supplier's name is in the table head, so it is printed again when the list runs onto another page. */}
                <thead>
                  <tr><th colSpan={pics ? 7 : 6} className="po-name"><span>{g.name}</span> {x.name}{x.note && ` · ${x.note}`} · {n(units(x.items), "unit")}</th></tr>
                  <tr><th>✓</th>{pics && <th>Photo</th>}<th>Qty</th><th>Supplier code</th><th>SKU</th><th>Item</th><th>Row</th></tr>
                </thead>
                <tbody>
                  {[...x.items].sort(bySku).map((i, k) => (
                    <tr key={k}><td>☐</td>{pics && <td className="po-pic">{i.photo && <img src={`/files/${encodeURIComponent(i.photo)}`} alt="" />}</td>}<td className="po-qty">{i.qty}</td><td>{i.code}</td><td>{i.sku}</td><td>{i.title}</td><td>{i.row}</td></tr>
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
