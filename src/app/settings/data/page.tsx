import { SettingsShell } from "@/components/SettingsShell";
import { ConfirmButton } from "@/components/ConfirmButton";
import { eraseBuyerOrdersAction, eraseCustomerDataAction, saveEraseMonthsAction, savePrivacyEmailAction } from "@/app/workflow-actions";
import { requireUser } from "@/lib/users";
import { audit, shown } from "@/lib/audit";
import { canSeeBuyers, findBuyerOrders, NO_ACCESS, openTemuOrders } from "@/lib/buyerData";
import { orderNo } from "@/lib/orderNo";
import { getSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";

export default async function MyDataPage({ searchParams }: { searchParams: Promise<{ erased?: string; open?: string; auto?: string; buyer?: string; privacy?: string }> }) {
  const { erased, open, auto, buyer, privacy } = await searchParams;
  const me = await requireUser();
  const s = getSettings();
  const months = s.erase_months;
  const found = buyer && canSeeBuyers(me) ? findBuyerOrders(buyer) : null;
  // What was typed is not logged: it is the buyer's own name, email or phone.
  if (found) await audit("buyer_search", me, `${found.length} found`, { request: `Find one buyer: search text of ${buyer!.trim().length} characters (not kept)`, result: shown(found) });
  const stuck = openTemuOrders();
  const choices = [...new Set(["3", "6", "12", "24", "36", ...(months ? [months] : [])])].sort((a, b) => Number(a) - Number(b));
  return (
    <SettingsShell title="My data" intro="Download your orders, answer a buyer who asks about their details, or erase buyers' details.">
      {erased != null && <p className="ok">Erased the buyer&apos;s details from {erased} order{erased === "1" ? "" : "s"}.{open ? ` ${open} not erased: still open (send or cancel first), or already erased.` : ""}</p>}
      <div className="card stack">
        <h2 style={{ margin: 0 }}>Download orders</h2>
        <p className="hint" style={{ margin: 0 }}>A spreadsheet (CSV) with one row for each item ordered.</p>
        {canSeeBuyers(me) ? <div><a className="button" href="/settings/data/orders">Download all orders</a></div> : <p className="warn" style={{ margin: 0 }}>{NO_ACCESS}</p>}
      </div>
      {canSeeBuyers(me) && (
        <div className="card stack" id="buyer">
          <h2 style={{ margin: 0 }}>One buyer&apos;s request</h2>
          <p className="hint" style={{ margin: 0 }}>When a buyer asks what you keep about them, or asks you to correct or erase it. You have one month to answer.</p>
          <form className="row">
            <input name="buyer" defaultValue={buyer} placeholder="Name, email, phone, postcode or order number" style={{ flex: 1, minWidth: 260 }} aria-label="Find a buyer" />
            <button type="submit" className="secondary">Find</button>
          </form>
          {found && !found.length && <p style={{ margin: 0 }}>Nothing found. Their details may already be erased.</p>}
          {found && found.length > 0 && (
            <form className="stack" action="/settings/data/buyer">
              <p className="hint" style={{ margin: 0 }}>Tick only the orders that are this person&apos;s. To correct something, open the order.</p>
              <div className="table-scroll">
                <table>
                  <thead><tr><th></th><th>Order</th><th>Date</th><th>Buyer</th><th>Postcode</th><th>Email</th><th>Account</th><th>Status</th></tr></thead>
                  <tbody>
                    {found.map((o) => (
                      <tr key={o.id}>
                        <td><input type="checkbox" name="ids" value={o.id} aria-label={`Pick ${orderNo(o.id)}`} /></td>
                        <td><a href={`/orders/${o.id}`}>{orderNo(o.id)}</a><br /><span className="muted">{o.order_ref}</span></td>
                        <td>{o.order_date.slice(0, 10)}</td><td>{o.buyer_name}</td><td>{o.postcode}</td><td>{o.email}</td><td>{o.account}</td><td>{o.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="row">
                <button type="submit">Download ticked</button>
                {!!me.is_admin && <ConfirmButton className="danger" formAction={eraseBuyerOrdersAction} message="Erase this buyer's name, address, phone and email from the ticked orders? This cannot be undone.">Erase ticked</ConfirmButton>}
              </div>
            </form>
          )}
        </div>
      )}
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
        <label>
          Temu orders: erase after
          <select name="temu_erase_days" defaultValue={s.temu_erase_days}>
            <option value="">Off (same as above)</option>
            {["14", "21"].map((d) => <option key={d} value={d}>{d} days after despatch</option>)}
          </select>
          <span className="hint">Temu wants buyers&apos; details gone within 30 days of finishing an order. The server&apos;s automatic backups keep a copy for up to 7 more days, so 21 days keeps you inside that. If you need an address again later, it is in Temu Seller Center.</span>
        </label>
        {stuck > 0 && <p className="warn" style={{ margin: 0 }}>{stuck} Temu order{stuck === 1 ? " is" : "s are"} over 30 days old and still open, so nothing is erased from {stuck === 1 ? "it" : "them"}. Mark as despatched or cancel on the Orders page.</p>}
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
      {!!me.is_admin && <form action={savePrivacyEmailAction} className="card stack" id="privacy">
        <h2 style={{ margin: 0 }}>Privacy page</h2>
        <p className="hint" style={{ margin: 0 }}><a href="/privacy" target="_blank" rel="noreferrer">Your privacy page</a> is open to everyone. It shows {s.business_name ? <>your business name, <b>{s.business_name}</b></> : "no business name yet"} (change it under <a href="/settings/company">Company address</a>), and the email address below.</p>
        {privacy && <p className="ok" style={{ margin: 0 }}>Saved.</p>}
        <label>Email for privacy questions (public)<input type="email" name="privacy_email" defaultValue={s.privacy_email} /></label>
        <div><button type="submit">Save</button></div>
      </form>}
    </SettingsShell>
  );
}
