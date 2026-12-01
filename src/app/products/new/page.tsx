import { listSuppliers } from "@/lib/products";
import { NewProductForm } from "./NewProductForm";
import { accountOptions } from "@/lib/pickers";
import { pickerProps } from "@/lib/prompts";
import { getAccountSettings } from "@/lib/accountSettings";

export const dynamic = "force-dynamic";

export default function NewProductPage() {
  const suppliers = listSuppliers().map((s) => ({ id: s.id, name: s.name, short_code: s.short_code }));
  const accounts = accountOptions();
  const policies = accounts.map((a) => {
    const s = getAccountSettings(a.id);
    return { id: a.id, label: `${a.channelLabel}: ${a.name}`, postage: s.postage_policy ?? "", returns: s.returns_policy ?? "", days: s.handling_days ?? "" };
  });
  return (
    <>
      <h1>Add product</h1>
      <NewProductForm suppliers={suppliers} accounts={accounts} prompts={pickerProps(null)} policies={policies} />
    </>
  );
}
