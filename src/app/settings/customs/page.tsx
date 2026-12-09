import { getSettings } from "@/lib/settings";
import { saveSettingsAction } from "@/app/workflow-actions";
import { SubmitButton } from "@/components/SubmitButton";
import { SettingsShell } from "@/components/SettingsShell";

export const dynamic = "force-dynamic";

export default async function CustomsPage({ searchParams }: { searchParams: Promise<{ saved?: string }> }) {
  const { saved } = await searchParams;
  const s = getSettings();
  return (
    <SettingsShell title="Customs" intro="Used for parcels leaving the UK (including the Channel Islands and the EU)." saved={!!saved}>
      <form action={saveSettingsAction} className="card stack">
        <input type="hidden" name="back" value="/settings/customs" />
        <div className="grid2">
          <label>
            What is in the parcels
            <select name="customs_contents" defaultValue={s.customs_contents || "Sale of goods"}>
              {["Sale of goods", "Gift", "Commercial sample", "Documents", "Returned goods", "Other"].map((o) => <option key={o}>{o}</option>)}
            </select>
          </label>
          <label>Country of origin<input name="customs_origin" defaultValue={s.customs_origin} placeholder="e.g. Turkey" /><span className="hint">Used when a product has none in Product basics.</span></label>
          <label>Tariff (HS) code<input name="customs_hs" defaultValue={s.customs_hs} placeholder="e.g. 6110 20 for knitted cotton jumpers" /></label>
          <label>EORI number<input name="eori" defaultValue={s.eori} placeholder="e.g. GB123456789000" /></label>
          <label>IOSS number<input name="ioss" defaultValue={s.ioss} placeholder="For EU sales up to €150, if you have one" /></label>
        </div>
        <div><SubmitButton pending="Saving...">Save</SubmitButton></div>
      </form>
    </SettingsShell>
  );
}
