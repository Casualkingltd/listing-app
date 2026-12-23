import { SettingsShell } from "@/components/SettingsShell";
import { ConfirmButton } from "@/components/ConfirmButton";
import { eraseCustomerDataAction, saveEraseMonthsAction } from "@/app/workflow-actions";
import { requireUser } from "@/lib/users";
import { canSeeBuyers, NO_ACCESS } from "@/lib/buyerData";
import { getSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";

export default async function MyDataPage({ searchParams }: { searchParams: Promise<{ erased?: string; auto?: string }> }) {
  const { erased, auto } = await searchParams;
  const me = await requireUser();
  const months = getSettings().erase_months;
  const choices = [...new Set(["3", "6", "12", "24", "36", ...(months ? [months] : [])])].sort((a, b) => Number(a) - Number(b));
  return (
    <SettingsShell title="My data" intro="Download your orders, or erase buyers' details from old orders.">
      {erased != null && <p className="ok">Erased the buyer&apos;s details from {erased} order{erased === "1" ? "" : "s"}.</p>}
      <div className="card stack">
        <h2 style={{ margin: 0 }}>Download orders</h2>
        <p className="hint" style={{ margin: 0 }}>A spreadsheet (CSV) with one row for each item ordered.</p>
        {canSeeBuyers(me) ? <div><a className="button" href="/settings/data/orders">Download all orders</a></div> : <p className="warn" style={{ margin: 0 }}>{NO_ACCESS}</p>}
      </div>
      {!me.is_admin && <p className="muted">Only an admin can erase buyers&apos; details.</p>}
      {!!me.is_admin && <form action={saveEraseMonthsAction} className="card stack">
        <h2 style={{ margin: 0 }}>Erase automatically</h2>
        <p className="hint" style={{ margin: 0 }}>Every day, removes the buyer&apos;s name, address, phone, email and saved label from orders that were despatched, cancelled or deleted, once they are this old. The order, items and totals stay. This cannot be undone. Keep them long enough for returns and disputes.</p>
        {auto && <p className="ok" style={{ margin: 0 }}>Saved.</p>}
        <label>
          Erase after
          <select name="erase_months" defaultValue={months}>
            <option value="">Off</option>
            {choices.map((m) => <option key={m} value={m}>{m} months</option>)}
          </select>
        </label>
        <div><button type="submit">Save</button></div>
      </form>}
      {!!me.is_admin && <form action={eraseCustomerDataAction} className="card stack">
        <h2 style={{ margin: 0 }}>Erase buyers&apos; details</h2>
        <p className="hint" style={{ margin: 0 }}>Removes the name, address, phone and email from orders that were despatched, cancelled or deleted, and deletes their saved labels. The order, items and totals stay for your profit reports. This cannot be undone.</p>
        <div className="grid2">
          <label>
            Orders older than (months)
            <input name="months" inputMode="numeric" defaultValue="24" />
          </label>
          <label>
            Or one order number only
            <input name="order" placeholder="Leave empty for all old orders" />
          </label>
        </div>
        <div><ConfirmButton className="danger" message="Erase the buyers' names, addresses, phones and emails from these orders? This cannot be undone.">Erase</ConfirmButton></div>
      </form>}
    </SettingsShell>
  );
}
