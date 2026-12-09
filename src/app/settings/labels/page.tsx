import { getSettings } from "@/lib/settings";
import { saveSettingsAction } from "@/app/workflow-actions";
import { SubmitButton } from "@/components/SubmitButton";
import Link from "next/link";

export const dynamic = "force-dynamic";

export default async function LabelsPage({ searchParams }: { searchParams: Promise<{ saved?: string }> }) {
  const { saved } = await searchParams;
  const s = getSettings();
  const size = s.label_size || "6x4";
  const radio = (name: string, value: string, cur: string, label: string, hint: string) => (
    <label className="radio-card">
      <input type="radio" name={name} value={value} defaultChecked={cur === value} />
      <span><strong>{label}</strong><br /><span className="hint">{hint}</span></span>
    </label>
  );
  return (
    <>
      <h1 style={{ margin: "0 0 8px" }}><Link href="/settings">Settings</Link> <span className="muted">/</span> Label format</h1>
      <p className="muted" style={{ marginTop: 0 }}>The size despatch notes print at from ListFlow. Couriers&apos; own labels follow the size set in their system (Click &amp; Drop: Settings → Label format; Evri labels come as 6 × 4).</p>
      {saved && <p className="ok">Saved.</p>}
      <form action={saveSettingsAction} className="stack">
        <input type="hidden" name="back" value="/settings/labels" />
        <div className="card stack">
          <h2 style={{ marginTop: 0 }}>Label size</h2>
          <div className="grid2">
            {radio("label_size", "6x4", size, "6 × 4 inch thermal", "One label per sheet on a thermal label printer (Zebra, Rollo, DYMO 4XL...)")}
            {radio("label_size", "A4", size, "A4 paper", "Normal printer, one order per A4 page")}
          </div>
        </div>
        <div><SubmitButton pending="Saving...">Save</SubmitButton></div>
      </form>
    </>
  );
}
