import { CourierMark } from "@/components/Brand";
import Link from "next/link";
import { COURIERS, courierInfo, listShippingAccounts, shippingCreds } from "@/lib/shippingAccounts";
import { listCouriers } from "@/lib/couriers";
import { saveShippingAccountAction, shippingAccountOpAction } from "@/app/workflow-actions";
import { ConfirmButton } from "@/components/ConfirmButton";
import { AccountForm } from "./AccountForm";

export const dynamic = "force-dynamic";

export default async function ShippingAccountsPage({ searchParams }: { searchParams: Promise<{ saved?: string; done?: string; test?: string; edit?: string }> }) {
  const { saved, done, test, edit } = await searchParams;
  const accounts = listShippingAccounts();
  const services = listCouriers();
  return (
    <>
      <h1 style={{ margin: "0 0 8px" }}><Link href="/settings">Settings</Link> <span className="muted">/</span> Shipping integration</h1>
      <p className="muted" style={{ marginTop: 0 }}>Your couriers. Click one to set up its shipping services, shipping rules and postage costs. Add as many as you need, including several accounts with the same courier.</p>
      {test && <p className={test.startsWith("Test failed") ? "warn" : "ok"}>{test}</p>}
      {(saved || done) && <p className="ok">{done === "delete" ? "Removed." : done === "forget" ? "Login removed." : done === "default" ? "Default courier changed." : "Saved."}</p>}
      <div className="spread" style={{ marginBottom: 10 }}>
        <span />
        <a className="button" href="#add">＋ Add a new courier</a>
      </div>
      <div className="table-scroll">
        <table className="chan-table">
          <thead><tr><th style={{ width: "22%" }}>Courier</th><th>Account number</th><th>Connection</th><th>Shipping services</th><th>Status</th><th style={{ width: 320 }}></th></tr></thead>
          <tbody>
            {accounts.map((a) => {
              const info = courierInfo(a.courier);
              const creds = shippingCreds(a);
              const linked = services.filter((s) => s.shipping_account_id === a.id);
              const live = a.mode === "api" && info.api === "live";
              const editing = edit === String(a.id) || saved === String(a.id);
              return [
                <tr key={a.id} id={`acct-${a.id}`}>
                  <td>
                    <div className="chan-cell">
                      <CourierMark courier={a.courier} size={17} />
                      <Link href={`/settings/shipping-accounts/${a.id}`}>{a.name}</Link>
                      {a.is_default ? <span className="badge approved">Default</span> : null}
                    </div>
                  </td>
                  <td>{a.account_number || <span className="muted">-</span>}</td>
                  <td>{live ? "Direct (API)" : a.mode === "api" ? "Login saved" : "Shipping file"}<div className="hint">{live ? "Labels and tracking in ListFlow" : "Upload the file on the courier's website"}</div></td>
                  <td><Link href={`/settings/shipping-accounts/${a.id}`}>{linked.length ? `${linked.length} service${linked.length === 1 ? "" : "s"}` : "Add services"}</Link><div className="hint">{linked.slice(0, 3).map((x) => x.name).join(", ")}{linked.length > 3 ? "…" : ""}</div></td>
                  <td>
                    {!a.active ? (
                      <span className="conn paused">Not in use</span>
                    ) : live ? (
                      <span className="conn on">Connected</span>
                    ) : a.mode === "api" ? (
                      <span className="conn paused">Login saved</span>
                    ) : (
                      <span className="conn off">Not connected</span>
                    )}
                  </td>
                  <td>
                    <div className="row" style={{ gap: 6 }}>
                      {a.mode === "api" && a.courier === "evri" && (
                        <form action={shippingAccountOpAction}><input type="hidden" name="id" value={a.id} /><input type="hidden" name="op" value="test" /><button className="secondary">Test</button></form>
                      )}
                      {!a.is_default && (
                        <form action={shippingAccountOpAction}><input type="hidden" name="id" value={a.id} /><input type="hidden" name="op" value="default" /><button className="secondary">Make default</button></form>
                      )}
                      <Link className="button" href={`/settings/shipping-accounts/${a.id}`}>Open</Link>
                      <Link className="button secondary" href={editing ? "?" : `?edit=${a.id}#acct-${a.id}`}>{editing ? "Close" : "Login"}</Link>
                    </div>
                  </td>
                </tr>,
                editing ? (
                  <tr key={`e${a.id}`}>
                    <td colSpan={6} style={{ background: "#fbfcfd" }}>
                      <AccountForm couriers={COURIERS} action={saveShippingAccountAction} initial={{ id: a.id, courier: a.courier, name: a.name, account_number: a.account_number, notes: a.notes, active: a.active, is_default: a.is_default }} savedFields={Object.keys(creds)} />
                      <div className="row" style={{ gap: 6, marginTop: 10 }}>
                        {a.credentials && (
                          <form action={shippingAccountOpAction}><input type="hidden" name="id" value={a.id} /><input type="hidden" name="op" value="forget" /><ConfirmButton message="Remove the saved login for this account?">Remove login</ConfirmButton></form>
                        )}
                        <form action={shippingAccountOpAction}><input type="hidden" name="id" value={a.id} /><input type="hidden" name="op" value="delete" /><ConfirmButton className="danger-outline" message={`Remove the shipping account “${a.name}”? Its services stay, unlinked.`}>Remove this courier account</ConfirmButton></form>
                      </div>
                    </td>
                  </tr>
                ) : null,
              ];
            })}
          </tbody>
        </table>
      </div>
      <h2 id="add">Add a new courier</h2>
      <div className="card">
        <AccountForm couriers={COURIERS} action={saveShippingAccountAction} />
      </div>
    </>
  );
}
