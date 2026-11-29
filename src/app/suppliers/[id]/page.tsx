import { notFound } from "next/navigation";
import { getSupplier } from "@/lib/products";
import { deleteSupplier } from "@/app/actions";
import { SupplierForm } from "../SupplierForm";

export const dynamic = "force-dynamic";

export default async function SupplierPage({ params }: { params: Promise<{ id: string }> }) {
  const s = getSupplier(Number((await params).id));
  if (!s) notFound();
  return (
    <>
      <h1>{s.name}</h1>
      <SupplierForm s={s} />
      <form action={deleteSupplier}>
        <input type="hidden" name="id" value={s.id} />
        <button className="danger" type="submit">Delete supplier</button>
        <span className="hint" style={{ marginLeft: 10 }}>Products keep their details but lose the supplier link.</span>
      </form>
    </>
  );
}
