import { listSuppliers } from "@/lib/products";
import { NewProductForm } from "./NewProductForm";
import { accountOptions } from "@/lib/pickers";
import { pickerProps } from "@/lib/prompts";
import { categoryPickerProps, lastProductCategory } from "@/lib/categories";
import { chartsForPicker } from "@/lib/sizeCharts";
import { roomForPicker } from "@/lib/photoRoom";
import { activeAccounts, feesFor, postageCosts } from "@/lib/profit";
import { getAccountSettings } from "@/lib/accountSettings";
import { marketplaceLabel } from "@/lib/channels";
import { productDefaults } from "@/lib/settings";

export const dynamic = "force-dynamic";

export default function NewProductPage() {
  const suppliers = listSuppliers().map((s) => ({ id: s.id, name: s.name, short_code: s.short_code }));
  const accounts = accountOptions();
  return (
    <>
      <h1>Add product</h1>
      <NewProductForm suppliers={suppliers} accounts={accounts} prompts={pickerProps(null)} categories={categoryPickerProps(lastProductCategory())} charts={chartsForPicker()} room={roomForPicker()}
        defaults={productDefaults()}
        reqAccounts={accounts.map((a) => {
          const s = getAccountSettings(a.id);
          return { id: a.id, channel: a.channel, label: marketplaceLabel(a.channel), hasCondition: !!s.condition, hasHandling: !!s.handling_days };
        })}
        summary={{
          postage: postageCosts(),
          accounts: activeAccounts().filter((a) => a.active).map((a) => {
            const s = getAccountSettings(a.id);
            return { id: a.id, label: `${marketplaceLabel(a.channel)}: ${a.name}`, fees: feesFor(a), markup: { pct: Number(s.price_markup_pct) || 0, add: Number(s.price_add) || 0, ending: s.price_ending || "", addVat: s.vat_inclusive === "No" ? Number(s.vat_rate) || 0 : 0 } };
          }),
        }} />
    </>
  );
}
