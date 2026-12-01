import type { Supplier } from "@/lib/db";
import { saveSupplier } from "@/app/actions";
import { SubmitButton } from "@/components/SubmitButton";
import { listTemplates } from "@/lib/purchasing";

export function SupplierForm({ s }: { s?: Supplier }) {
  const templates = listTemplates();
  return (
    <form action={saveSupplier} className="card stack">
      {s && <input type="hidden" name="id" value={s.id} />}
      <div className="grid2">
        <label>Supplier name<input name="name" defaultValue={s?.name} required /></label>
        <label className="required">
          Shop code for SKUs
          <input name="short_code" defaultValue={s?.short_code ?? ""} placeholder="e.g. SW for Socks World" maxLength={8} style={{ textTransform: "uppercase" }} />
          <span className="hint">Every SKU for this supplier starts with it, e.g. SOCKS WORLDS → SW, so SW-Hoodie-BLK-S. Left empty, the name&apos;s initials are used. Existing products keep their SKUs.</span>
        </label>
        <label>Contact person<input name="contact_name" defaultValue={s?.contact_name ?? ""} /></label>
        <label>Email for purchase orders<input type="email" name="email" defaultValue={s?.email ?? ""} /></label>
        <label>Phone<input name="phone" defaultValue={s?.phone ?? ""} /></label>
        <label>
          WhatsApp number
          <input name="whatsapp" defaultValue={s?.whatsapp ?? ""} placeholder="e.g. 07700 900123" />
          <span className="hint">Used for the Send on WhatsApp buttons.</span>
        </label>
        <label>
          How to send orders
          <select name="send_via" defaultValue={s?.send_via ?? "email"}>
            <option value="email">Email</option>
            <option value="whatsapp">WhatsApp</option>
            <option value="both">Email and WhatsApp</option>
            <option value="webstore">I order and pay on their website</option>
          </select>
          <span className="hint">Email goes automatically. WhatsApp and website orders wait in the Ready to send list for you to press send.</span>
        </label>
        <label>
          Their website (for ordering)
          <input type="url" name="webstore_url" defaultValue={s?.webstore_url ?? ""} placeholder="https://..." />
          <span className="hint">The app does not store your login. It opens the site with the order list ready.</span>
        </label>
        <label>
          Collection or delivery
          <select name="fulfilment" defaultValue={s?.fulfilment ?? "collection"}>
            <option value="collection">I collect (default)</option>
            <option value="delivery">They deliver</option>
          </select>
          <span className="hint">You can change it on any single order.</span>
        </label>
        <label>
          Daily order cut-off time
          <input type="time" name="cutoff_time" defaultValue={s?.cutoff_time ?? ""} />
          <span className="hint">The daily purchase order goes to this supplier at this time (UK time).</span>
        </label>
        <label>
          When to send orders
          <select name="order_mode" defaultValue={s?.order_mode ?? "cutoff"}>
            <option value="cutoff">Once a day at the cut-off time</option>
            <option value="instant">Straight away, as soon as orders come in (local supplier)</option>
          </select>
        </label>
        <label>
          Default message
          <select name="template_id" defaultValue={s?.template_id ?? ""}>
            <option value="">{templates[0]?.name ?? "Standard"} (default)</option>
            {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
          <span className="hint"><a href="/suppliers/messages">Edit messages</a></span>
        </label>
      </div>
      <label>Address<textarea name="address" rows={3} defaultValue={s?.address ?? ""} /></label>
      <label>Notes<textarea name="notes" rows={3} defaultValue={s?.notes ?? ""} /></label>
      <div><SubmitButton pending="Saving...">{s ? "Save supplier" : "Add supplier"}</SubmitButton></div>
    </form>
  );
}
