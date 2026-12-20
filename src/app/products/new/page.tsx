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
import { listRoomPhotos } from "@/lib/photoRoom";
import { getJob, studioReady, studioSettings } from "@/lib/studio";

export const dynamic = "force-dynamic";

export default async function NewProductPage({ searchParams }: { searchParams: Promise<{ room?: string; studio?: string }> }) {
  const sp = await searchParams;
  // Opened from the Image studio: its pictures (main first) are already picked, and its details become the notes.
  const preRoom = sp.room ? listRoomPhotos(Number(sp.room)).map((p) => ({ id: p.id, file: p.file })) : [];
  const job = sp.studio ? getJob(Number(sp.studio)) : null;
  const st = studioSettings();
  const studio = { ready: studioReady(), kinds: st.kinds, on: st.auto && !preRoom.length, fromStudio: !!job, notes: job?.details ?? "" };
  const suppliers = listSuppliers().map((s) => ({ id: s.id, name: s.name, short_code: s.short_code }));
  const accounts = accountOptions();
  return (
    <>
      <h1>Add product</h1>
      <NewProductForm suppliers={suppliers} accounts={accounts} prompts={pickerProps(null)} categories={categoryPickerProps(lastProductCategory())} charts={chartsForPicker()} room={roomForPicker()} preRoom={preRoom} studio={studio}
        defaults={productDefaults()}
        reqAccounts={accounts.map((a) => {
          const s = getAccountSettings(a.id);
          return { id: a.id, channel: a.channel, label: marketplaceLabel(a.channel), hasCondition: !!s.condition, hasHandling: !!s.handling_days };
        })}
        summary={{
          postage: postageCosts(),
          accounts: activeAccounts().filter((a) => a.active).map((a) => {
            const s = getAccountSettings(a.id);
            return { id: a.id, channel: a.channel, label: `${marketplaceLabel(a.channel)}: ${a.name}`, fees: feesFor(a), markup: { pct: Number(s.price_markup_pct) || 0, add: Number(s.price_add) || 0, ending: s.price_ending || "", addVat: s.vat_inclusive === "No" ? Number(s.vat_rate) || 0 : 0 } };
          }),
        }} />
    </>
  );
}
