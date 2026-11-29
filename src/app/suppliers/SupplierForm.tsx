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
        <label>Contact person<input name="contact_name" defaultValue={s?.contact_name ?? ""} /></label>
        <label>Email for purchase orders<input type="email" name="email" defaultValue={s?.email ?? ""} /></label>
        <label>Phone<input name="phone" defaultValue={s?.phone ?? ""} /></label>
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
