import type { Supplier } from "@/lib/db";
import { emailConfigured } from "@/lib/email";
import { listSuppliers } from "@/lib/products";
import { sendsByEmail } from "@/lib/purchasing";
import { saveCutoffsAction } from "@/app/workflow-actions";
import { SubmitButton } from "@/components/SubmitButton";
import { AutoSend } from "./AutoSend";

/** What will happen by itself for this supplier, and what is still missing for it. */
function sendNote(x: Supplier): { text: string; missing?: boolean } {
  if (!x.auto_send) return { text: "Nothing goes until you press send." };
  const instant = x.order_mode === "instant";
  if (!instant && !x.cutoff_time) return { text: "Set a time. Until then nothing goes by itself.", missing: true };
  const when = instant ? "when customer orders come in" : `at ${x.cutoff_time} every day`;
  if (!sendsByEmail(x.send_via))
    return { text: `Made ${when}, then waits in To send. ${x.send_via === "webstore" ? "You pay on their website." : "You press send in WhatsApp."}` };
  if (!x.email?.trim()) return { text: `No email address, so it is made ${when} but waits in To send.`, missing: true };
  return { text: `Emailed ${when}.` };
}

/** Auto or Manual, and the time, for every supplier. */
export function AutoTab() {
  const suppliers = listSuppliers();
  if (!suppliers.length) return <p className="card muted">No suppliers yet. <a href="/suppliers?add=1">Add a supplier</a>.</p>;
  return (
    <form action={saveCutoffsAction}>
      <p style={{ marginTop: 0 }}>
        <strong>Manual</strong>: you make and send every purchase order yourself. <strong>Auto</strong>: ListFlow does it at the time you set.
        {!emailConfigured() && <span className="error"> Email is not set up yet, so nothing can be emailed.</span>}
      </p>
      <table className="po-cut">
        <thead><tr><th>Supplier</th><th>Sending</th><th>When, on Auto</th><th>Time (UK)</th></tr></thead>
        <tbody>
          {suppliers.map((x) => (
            <tr key={x.id}>
              <td><input type="hidden" name="sid" value={x.id} /><a href={`/suppliers/${x.id}`}>{x.name}</a></td>
              <td className="po-send">
                <AutoSend id={x.id} name={x.name} on={!!x.auto_send} />
                <div className={sendNote(x).missing ? "error" : "hint"}>{sendNote(x).text}</div>
              </td>
              <td>
                <select name={`mode_${x.id}`} defaultValue={x.order_mode} aria-label={`When to send to ${x.name}`}>
                  <option value="cutoff">Once a day, at the time</option>
                  <option value="instant">Straight away, no cut-off time</option>
                </select>
              </td>
              <td><input type="time" name={`cut_${x.id}`} defaultValue={x.cutoff_time ?? ""} aria-label={`Time for ${x.name}`} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="row" style={{ marginTop: 12 }}>
        <SubmitButton pending="Saving...">Save times</SubmitButton>
        <span className="hint">Auto and Manual save as soon as you press them. Auto pressed after today&apos;s time starts tomorrow.</span>
      </div>
    </form>
  );
}
