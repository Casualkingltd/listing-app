import { getSettings, ukNow } from "@/lib/settings";
import { emailConfigured } from "@/lib/email";
import { saveSettingsAction } from "@/app/workflow-actions";
import { SubmitButton } from "@/components/SubmitButton";
import { SettingsShell } from "@/components/SettingsShell";

export const dynamic = "force-dynamic";

export default async function MiscPage({ searchParams }: { searchParams: Promise<{ saved?: string }> }) {
  const { saved } = await searchParams;
  const s = getSettings();
  const now = ukNow();
  const check = (k: "po_auto_send" | "shipping_auto" | "vary_titles", label: string, on = s[k] === "1") => (
    <label className="row" style={{ flexDirection: "row", fontWeight: 400 }}>
      <input type="hidden" name={`has_${k}`} value="1" />
      <input type="checkbox" name={k} defaultChecked={on} style={{ width: "auto" }} /> {label}
    </label>
  );
  return (
    <SettingsShell title="Miscellaneous" saved={!!saved}>
      <form action={saveSettingsAction} className="stack">
        <input type="hidden" name="back" value="/settings/misc" />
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
              <span className="hint">Used on Amazon accounts that have no brand of their own (Channels → Default settings), with no EAN needed.</span>
            </label>
            <label>
              EAN on other channels when a product has none
              <input name="ean_default" defaultValue={s.ean_default || "Does not apply"} />
              <span className="hint">eBay, Etsy, TikTok and the rest. You can type a real EAN for any product or size on its page.</span>
            </label>
          </div>
          {check("vary_titles", "Give every account a slightly different title", s.vary_titles !== "0")}
          <p className="hint" style={{ margin: 0 }}>
            When a product goes to two or more accounts on the same marketplace (e.g. two eBay shops), the first keeps the listing title and the AI rewords it a little for each of the others: same product, facts and search words, within that marketplace&apos;s title limit. A title you type for one account on the product always wins.
          </p>
          {!s.amazon_brand && <p className="warn" style={{ margin: 0 }}>Add your Amazon brand so Amazon listings use your GTIN exemption.</p>}
        </div>

        <div className="card stack">
          <h2 style={{ marginTop: 0 }}>Shipping file defaults</h2>
          <div className="grid2">
            <label>Shipping service<input name="default_service" defaultValue={s.default_service} placeholder="e.g. Evri 48" /></label>
            <label>Package size<input name="default_package" defaultValue={s.default_package} placeholder="e.g. Small parcel" /></label>
            <label>Weight per item if not set (g)<input name="default_weight_g" inputMode="numeric" defaultValue={s.default_weight_g} /></label>
          </div>
        </div>
        <div className="row">
          <SubmitButton pending="Saving...">Save</SubmitButton>
          <a className="button secondary" href="/settings/photos">Photo settings</a>
        </div>
      </form>
    </SettingsShell>
  );
}
