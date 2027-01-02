import Link from "next/link";
import { listSuppliers } from "@/lib/products";
import type { awaitingCheck } from "@/lib/purchasing";
import { setItemSuppliersAction } from "@/app/workflow-actions";
import { SubmitButton } from "@/components/SubmitButton";

type Item = ReturnType<typeof awaitingCheck>["look"][number];

/** Waiting items that are on no supplier's list, each with a supplier to choose. */
export function NeedSupplier({ items, cut }: { items: Item[]; cut: string }) {
  const suppliers = listSuppliers();
  // Filled in from the group the order was moved to, or a supplier's code at the start of the SKU (KW-HV310). The seller still presses Save.
  const guess = (x: Item) => {
    const group = x.group?.match(/^s:(\d+)$/);
    if (group) return Number(group[1]);
    const parts = x.sku.toUpperCase().split("-").slice(0, -1).slice(0, 2);
    return suppliers.find((s) => s.short_code && parts.includes(s.short_code.toUpperCase()))?.id;
  };
  const units = items.reduce((n, x) => n + x.qty, 0);
  return (
    <form action={setItemSuppliersAction} className="card need-sup">
      {cut && <input type="hidden" name="cut" value={cut} />}
      <div className="spread">
        <h2 style={{ margin: 0 }}>Choose a supplier <span className="muted po-count">{units} unit{units === 1 ? "" : "s"}</span></h2>
        {items.some((x) => x.choose) && <SubmitButton pending="Saving...">Save suppliers</SubmitButton>}
      </div>
      <p className="hint" style={{ margin: "4px 0 12px" }}>ListFlow does not know who you buy these from. Choose once and it remembers. A supplier not in the list? <Link href="/suppliers?add=1">Add a supplier</Link></p>
      <table>
        <thead><tr><th>Item</th><th className="num">To order</th><th>Supplier</th></tr></thead>
        <tbody>
          {items.map((x, i) => (
            <tr key={x.choose ?? i}>
              <td>{x.title || x.sku || "No name from the shop"}<div className="hint">{[x.title && x.sku, x.why].filter(Boolean).join(" · ")}</div></td>
              <td className="num"><strong>{x.qty}</strong></td>
              <td>
                {x.choose ? (
                  <>
                    <input type="hidden" name="what" value={x.choose} />
                    <select name="sup" defaultValue={guess(x) ?? ""} aria-label={`Supplier of ${x.title || x.sku}`}>
                      <option value="">Choose a supplier</option>
                      {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                    </select>
                  </>
                ) : x.why === "Supplier out of stock" ? <><Link href={`/purchasing/switch?item=${encodeURIComponent(x.item!)}`}>Buy from another supplier</Link><div className="hint">or <Link href="/stock">change it on the Stock page</Link></div></> : <Link href="/purchasing/new">Add it to a purchase order by hand</Link>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </form>
  );
}
