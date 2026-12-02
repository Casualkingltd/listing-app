import { listSuppliers } from "@/lib/products";
import { NewProductForm } from "./NewProductForm";
import { accountOptions } from "@/lib/pickers";
import { pickerProps } from "@/lib/prompts";
import { roomForPicker } from "@/lib/photoRoom";

export const dynamic = "force-dynamic";

export default function NewProductPage() {
  const suppliers = listSuppliers().map((s) => ({ id: s.id, name: s.name, short_code: s.short_code }));
  const accounts = accountOptions();
  return (
    <>
      <h1>Add product</h1>
      <NewProductForm suppliers={suppliers} accounts={accounts} prompts={pickerProps(null)} room={roomForPicker()} />
    </>
  );
}
