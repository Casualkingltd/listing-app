import { getSettings } from "@/lib/settings";
import { saveSettingsAction } from "@/app/workflow-actions";
import { SubmitButton } from "@/components/SubmitButton";
import { SettingsShell } from "@/components/SettingsShell";

export const dynamic = "force-dynamic";

export default async function ReturnsPage({ searchParams }: { searchParams: Promise<{ saved?: string }> }) {
  const { saved } = await searchParams;
  const s = getSettings();
  return (
    <SettingsShell title="Returns" intro="Printed at the bottom of every despatch note, so buyers know how to send items back." saved={!!saved}>
      <form action={saveSettingsAction} className="card stack">
        <input type="hidden" name="back" value="/settings/returns" />
        <div className="grid2">
          <label>Return address<textarea name="return_address" rows={4} defaultValue={s.return_address} placeholder={s.business_address || "Leave empty to use your trading address"} /></label>
          <label>
            Returns note
            <textarea name="returns_note" rows={4} defaultValue={s.returns_note} placeholder="e.g. Not right? Return it unworn within 30 days with this note inside for a full refund." />
          </label>
          <label>Days to return<input name="returns_days" inputMode="numeric" defaultValue={s.returns_days || "30"} /></label>
        </div>
        <p className="hint" style={{ margin: 0 }}>Each marketplace&apos;s own returns policy is set per account in Selling accounts → Default settings.</p>
        <div><SubmitButton pending="Saving...">Save</SubmitButton></div>
      </form>
    </SettingsShell>
  );
}
