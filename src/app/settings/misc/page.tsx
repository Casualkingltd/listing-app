import { getSettings, ukNow } from "@/lib/settings";
import { emailConfigured } from "@/lib/email";
import { saveSettingsAction } from "@/app/workflow-actions";
import { SubmitButton } from "@/components/SubmitButton";
import { SettingsShell } from "@/components/SettingsShell";
import { CONDITIONS, HANDLING_DAYS, PARCEL_TYPES } from "@/lib/basics";

export const dynamic = "force-dynamic";

export default async function MiscPage({ searchParams }: { searchParams: Promise<{ saved?: string }> }) {
  const { saved } = await searchParams;
  const s = getSettings();
  const now = ukNow();
  const check = (k: "po_auto_send" | "shipping_auto" | "vary_titles" | "stock_auto" | "stock_alert_email", label: string, on = s[k] === "1") => (
    <label className="row" style={{ flexDirection: "row", fontWeight: 400 }}>
      <input type="hidden" name={`has_${k}`} value="1" />
      <input type="checkbox" name={k} defaultChecked={on} style={{ width: "auto" }} /> {label}
    </label>
  );
  return (
    <SettingsShell title="Defaults and cut-offs" saved={!!saved}>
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

        <div className="card stack" id="product-defaults">
          <h2 style={{ marginTop: 0 }}>Product defaults</h2>
          <p className="hint" style={{ margin: 0 }}>
            Every new product on Add product starts with these, so you only type what is different. You can still change any of them on each product,
            or press <strong>Save as my defaults</strong> on Add product to keep what you typed there.
          </p>
          <div className="grid2">
            <label>
              Condition
              <select name="pd_condition" defaultValue={s.pd_condition}>
                <option value="">Account default</option>
                {CONDITIONS.map((c) => <option key={c}>{c}</option>)}
              </select>
            </label>
            <label>
              Handling time
              <select name="pd_handling_days" defaultValue={s.pd_handling_days}>
                <option value="">Account default</option>
                {HANDLING_DAYS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </label>
            <label>Material<input name="pd_material" defaultValue={s.pd_material} placeholder="e.g. 100% cotton" /></label>
            <label>
              Country of origin
              <input name="customs_origin" defaultValue={s.customs_origin} placeholder="e.g. Turkey" />
              <span className="hint">Also used on customs forms (Settings → Customs).</span>
            </label>
            <label>Target customer<input name="pd_target" defaultValue={s.pd_target} placeholder="e.g. Boys aged 5 to 13" /></label>
            <label>Washing and care<textarea name="pd_care" rows={3} defaultValue={s.pd_care} placeholder="e.g. Machine wash at 30°C. Do not tumble dry." /></label>
            <label>
              Parcel type
              <select name="pd_parcel_type" defaultValue={s.pd_parcel_type}>
                <option value="">My own size, Evri price</option>
                {PARCEL_TYPES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
              </select>
              <span className="hint">Royal Mail types use Royal Mail Tracked 48 postage in the profit.</span>
            </label>
            <label>
              Parcel size (L × W × H)
              <div className="dims">
                <input name="pd_size_l" inputMode="decimal" placeholder="L" defaultValue={s.pd_size_l} />
                <span>×</span>
                <input name="pd_size_w" inputMode="decimal" placeholder="W" defaultValue={s.pd_size_w} />
                <span>×</span>
                <input name="pd_size_h" inputMode="decimal" placeholder="H" defaultValue={s.pd_size_h} />
                <select name="pd_size_unit" defaultValue={s.pd_size_unit || "cm"}>{["cm", "mm", "in"].map((u) => <option key={u}>{u}</option>)}</select>
              </div>
            </label>
            <label>
              Item weight
              <div className="wt">
                <input name="pd_weight" inputMode="decimal" placeholder="e.g. 350" defaultValue={s.pd_weight} />
                <select name="pd_weight_unit" defaultValue={s.pd_weight_unit || "g"}>{["g", "kg", "oz", "lb"].map((u) => <option key={u}>{u}</option>)}</select>
              </div>
            </label>
            <label>
              Quantity for new listings
              <input name="pd_quantity" inputMode="numeric" defaultValue={s.pd_quantity || "10"} placeholder="10" />
              <span className="hint">New products and variations picked up from a supplier get this as their minimum (Stock control below). Changing it does not change minimums already set.</span>
            </label>
          </div>
        </div>

        <div className="card stack" id="stock-control">
          <h2 style={{ marginTop: 0 }}>Stock control</h2>
          <p className="hint" style={{ margin: 0 }}>
            On the Stock page each SKU is set to <strong>I have stock</strong> (channels show your exact count) or <strong>Pick up from supplier</strong> (channels never
            show less than its minimum, and every sale goes on the supplier&apos;s next purchase order). The settings here are for picked-up SKUs.
          </p>
          {check("stock_auto", "Show more when a SKU sells fast: once a day, from the sales of the last few days, never below its minimum")}
          <div className="grid2">
            <label>Days of sales to keep listed<input name="stock_cover_days" inputMode="numeric" defaultValue={s.stock_cover_days || "7"} /></label>
            <label>Minimum for SKUs without their own<input name="stock_min" inputMode="numeric" defaultValue={s.stock_min} placeholder={`${s.pd_quantity || "10"} (quantity for new listings)`} /></label>
            <label>Highest level<input name="stock_max" inputMode="numeric" defaultValue={s.stock_max || "50"} /></label>
          </div>
          <span className="hint">Sales of the last 14 days are used. Example with 7 days, lowest 10 and highest 50: sold 14 (1 a day) keeps 10, sold 60 (about 4 a day) keeps 30, sold 200 keeps 50. SKUs ticked do not raise, that you hold yourself, or whose supplier is out of stock, are left as they are.</span>
          {check("stock_alert_email", "Email me stock alerts (oversold, supplier out of stock, level changes) at the business email")}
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
