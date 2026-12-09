import { getSettings } from "@/lib/settings";
import { saveSettingsAction } from "@/app/workflow-actions";
import { SubmitButton } from "@/components/SubmitButton";
import { SettingsShell } from "@/components/SettingsShell";

export const dynamic = "force-dynamic";

export default async function CompanyPage({ searchParams }: { searchParams: Promise<{ saved?: string }> }) {
  const { saved } = await searchParams;
  const s = getSettings();
  return (
    <SettingsShell title="Company address" intro="Your trading and return addresses. Shown on purchase orders, despatch notes and sent to couriers as the sender." saved={!!saved}>
      <form action={saveSettingsAction} className="card stack">
        <input type="hidden" name="back" value="/settings/company" />
        <div className="grid2">
          <label>Business name<input name="business_name" defaultValue={s.business_name} /></label>
          <label>Email<input type="email" name="business_email" defaultValue={s.business_email} /><span className="hint">Suppliers reply to this.</span></label>
          <label>Phone<input name="business_phone" defaultValue={s.business_phone} /></label>
          <label>VAT number<input name="vat_number" defaultValue={s.vat_number} placeholder="e.g. GB123456789" /></label>
        </div>
        <div className="grid2">
          <label>Trading address<textarea name="business_address" rows={4} defaultValue={s.business_address} /><span className="hint">Also where suppliers deliver.</span></label>
          <label>Return address<textarea name="return_address" rows={4} defaultValue={s.return_address} placeholder="Leave empty to use the trading address" /></label>
        </div>
        <div><SubmitButton pending="Saving...">Save</SubmitButton></div>
      </form>
    </SettingsShell>
  );
}
