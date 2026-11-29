import { listSuppliers } from "@/lib/products";
import { NewProductForm } from "./NewProductForm";
import { accountOptions } from "@/lib/pickers";
import { pickerProps } from "@/lib/prompts";

export const dynamic = "force-dynamic";

export default function NewProductPage() {
  const suppliers = listSuppliers().map((s) => ({ id: s.id, name: s.name, short_code: s.short_code }));
  return (
    <>
      <h1>Add product</h1>
      <NewProductForm suppliers={suppliers} accounts={accountOptions()} prompts={pickerProps(null)} />
    </>
  );
}
