import { SettingsShell } from "@/components/SettingsShell";
import { ConfirmButton } from "@/components/ConfirmButton";
import { eraseCustomerDataAction } from "@/app/workflow-actions";

export const dynamic = "force-dynamic";

export default async function MyDataPage({ searchParams }: { searchParams: Promise<{ erased?: string }> }) {
  const { erased } = await searchParams;
  return (
    <SettingsShell title="My data" intro="Download your orders, or erase buyers' details from old orders.">
      {erased != null && <p className="ok">Erased the buyer&apos;s details from {erased} order{erased === "1" ? "" : "s"}.</p>}
      <div className="card stack">
        <h2 style={{ margin: 0 }}>Download orders</h2>
        <p className="hint" style={{ margin: 0 }}>A spreadsheet (CSV) with one row for each item ordered.</p>
        <div><a className="button" href="/settings/data/orders">Download all orders</a></div>
      </div>
      <form action={eraseCustomerDataAction} className="card stack">
        <h2 style={{ margin: 0 }}>Erase buyers&apos; details</h2>
        <p className="hint" style={{ margin: 0 }}>Removes the name, address, phone and email from orders that were despatched or cancelled. The order, items and totals stay for your profit reports. This cannot be undone.</p>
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
      </form>
    </SettingsShell>
  );
}
