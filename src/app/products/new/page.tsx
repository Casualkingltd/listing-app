import { listSuppliers } from "@/lib/products";
import { NewProductForm } from "./NewProductForm";
import { accountOptions } from "@/lib/pickers";

export const dynamic = "force-dynamic";

export default function NewProductPage() {
  const suppliers = listSuppliers().map((s) => ({ id: s.id, name: s.name }));
  return (
    <>
      <h1>Add product</h1>
      <NewProductForm suppliers={suppliers} accounts={accountOptions()} />
    </>
  );
}
