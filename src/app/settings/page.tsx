import { getSettings, ukNow } from "@/lib/settings";
import { emailConfigured } from "@/lib/email";
import { saveSettingsAction } from "@/app/workflow-actions";
import { SubmitButton } from "@/components/SubmitButton";

export const dynamic = "force-dynamic";

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ saved?: string }> }) {
  const { saved } = await searchParams;
  const s = getSettings();
  const now = ukNow();
  const check = (k: "po_auto_send" | "shipping_auto", label: string) => (
    <label className="row" style={{ flexDirection: "row", fontWeight: 400 }}>
      <input type="checkbox" name={k} defaultChecked={s[k] === "1"} style={{ width: "auto" }} /> {label}
    </label>
  );
  return (
    <>
      <div className="spread"><h1>Settings</h1><a className="button secondary" href="/settings/photos">Photo settings</a></div>
      {saved && <p className="muted">Saved.</p>}
      <form action={saveSettingsAction} className="stack">
        <div className="card stack">
          <h2 style={{ marginTop: 0 }}>Your business</h2>
          <p className="hint">Shown on purchase orders and packing slips.</p>
          <div className="grid2">
            <label>Business name<input name="business_name" defaultValue={s.business_name} /></label>
            <label>Email for supplier replies<input type="email" name="business_email" defaultValue={s.business_email} /></label>
            <label>Phone<input name="business_phone" defaultValue={s.business_phone} /></label>
            <label>VAT number<input name="vat_number" defaultValue={s.vat_number} placeholder="e.g. GB123456789" /><span className="hint">Shown on purchase orders, packing slips and supplier messages.</span></label>
          </div>
          <label>Delivery address for suppliers<textarea name="business_address" rows={3} defaultValue={s.business_address} /></label>
        </div>

        <div className="card stack">
          <h2 style={{ marginTop: 0 }}>Daily workflow</h2>
          <p className="hint">UK time now: {now.time}. Each supplier&apos;s order cut-off is set on the Suppliers page.</p>
          {check("po_auto_send", "Create and email each supplier's purchase order automatically at its cut-off time")}
          {!emailConfigured() && <p className="warn">Email is not set up yet, so purchase orders will be created but not sent. Add the SMTP settings in your hosting variables.</p>}
          {check("shipping_auto", "Create the shipping file automatically at the dispatch cut-off")}
          <div className="grid2">
            <label>Dispatch cut-off time<input type="time" name="dispatch_cutoff" defaultValue={s.dispatch_cutoff} /></label>
          </div>
        </div>

        <div className="card stack" id="listing-defaults">
          <h2 style={{ marginTop: 0 }}>Listing defaults</h2>
          <div className="grid2">
            <label>
              Brand for Amazon (GTIN exemption)
              <input name="amazon_brand" defaultValue={s.amazon_brand} placeholder="The brand name Amazon approved" />
              <span className="hint">Used on Amazon accounts that have no brand of their own (Selling accounts → Default settings), with no EAN needed.</span>
            </label>
            <label>
              EAN on other channels when a product has none
              <input name="ean_default" defaultValue={s.ean_default || "Does not apply"} />
              <span className="hint">eBay, Etsy, TikTok and the rest. You can type a real EAN for any product or size on its page.</span>
            </label>
          </div>
          {!s.amazon_brand && <p className="warn" style={{ margin: 0 }}>Add your Amazon brand so Amazon listings use your GTIN exemption.</p>}
        </div>

        <div className="card stack">
          <h2 style={{ marginTop: 0 }}>Shipping file defaults</h2>
          <div className="grid2">
            <label>Shipping service<input name="default_service" defaultValue={s.default_service} placeholder="e.g. Royal Mail Tracked 48" /></label>
            <label>Package size<input name="default_package" defaultValue={s.default_package} placeholder="e.g. Small parcel" /></label>
            <label>Weight per item if not set (g)<input name="default_weight_g" inputMode="numeric" defaultValue={s.default_weight_g} /></label>
          </div>
        </div>
        <div><SubmitButton pending="Saving...">Save settings</SubmitButton></div>
      </form>
    </>
  );
}
