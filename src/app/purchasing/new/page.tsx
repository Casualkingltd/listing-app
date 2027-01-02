import Link from "next/link";
import { listSuppliers } from "@/lib/products";
import { orderableItems } from "@/lib/purchasing";
import { NewPO } from "./NewPO";

export const dynamic = "force-dynamic";

export default function NewPOPage() {
  return (
    <>
      <p style={{ margin: "0 0 6px" }}><Link href="/purchasing">← Purchase orders</Link></p>
      <h1>New purchase order</h1>
      <NewPO
        suppliers={listSuppliers().map((s) => ({ id: s.id, name: s.name, code: s.short_code ?? "" }))}
        items={orderableItems().map((x) => ({ sku: x.sku, title: x.title ?? "", supplier: x.supplier_id }))}
      />
    </>
  );
}
