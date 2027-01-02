import type { Supplier } from "@/lib/db";
import { saveSupplier } from "@/app/actions";
import { SubmitButton } from "@/components/SubmitButton";
import { listTemplates } from "@/lib/purchasing";
import { db } from "@/lib/db";
import { initials } from "@/lib/skus";
import { NameAndCode } from "./NameAndCode";

export function SupplierForm({ s }: { s?: Supplier }) {
  const templates = listTemplates();
  // Codes other suppliers use (saved code, or their initials), so a new one does not repeat them.
  const taken = (db().prepare(`SELECT id, name, short_code FROM suppliers`).all() as { id: number; name: string; short_code: string | null }[])
    .filter((x) => x.id !== s?.id)
    .map((x) => (x.short_code?.trim() || initials(x.name)).toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8));
  return (
    <form action={saveSupplier} className="card stack">
      {s && <input type="hidden" name="id" value={s.id} />}
      <div className="grid2">
        <NameAndCode name={s?.name} code={s?.short_code ?? ""} isNew={!s} taken={taken} />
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
          <span className="hint">With Auto on, email goes by itself. WhatsApp and website orders wait under To send on Purchase orders for you to press send.</span>
        </label>
        <label>
          Their website (for ordering)
          <input type="url" name="webstore_url" defaultValue={s?.webstore_url ?? ""} placeholder="https://..." />
          <span className="hint">Sign in to it once in your own browser and let the browser remember the password. ListFlow never needs it.</span>
        </label>
        <label>
          Filling the basket on their website
          <select name="basket_mode" defaultValue={s?.basket_mode ?? "list"}>
            <option value="list">Open the website and copy the order list</option>
            <option value="shopify">Shopify shop: fill the basket in one click</option>
            <option value="quick">Quick order page: upload or paste a list (CSV)</option>
            <option value="custom">Their own basket link</option>
          </select>
          <span className="hint">
            Shopify: put the shop&apos;s variant ID in each product&apos;s Supplier&apos;s code. Quick order: put that page&apos;s address below.
            Own link: use {"{items}"} for code:qty,code:qty or {"{code}"} and {"{qty}"} for one item.
          </span>
        </label>
        <label>
          Quick order page or basket link
          <input name="basket_url" defaultValue={s?.basket_url ?? ""} placeholder="e.g. https://trade.example.com/quick-order" />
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
          Auto or manual, and daily cut-off time
          <span className="hint" style={{ marginTop: 6 }}>Set for all suppliers in one place on <a href="/purchasing?tab=auto">Purchase orders → Auto sending</a>.</span>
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
      <div><SubmitButton pending="Saving...">{s ? "Save supplier" : "Save new supplier"}</SubmitButton></div>
    </form>
  );
}
