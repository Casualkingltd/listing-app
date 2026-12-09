import { CourierMark } from "@/components/Brand";
import Link from "next/link";
import { COURIERS, courierInfo, listShippingAccounts, shippingCreds } from "@/lib/shippingAccounts";
import { listCouriers } from "@/lib/couriers";
import { saveShippingAccountAction, shippingAccountOpAction } from "@/app/workflow-actions";
import { ConfirmButton } from "@/components/ConfirmButton";
import { ShippingSettingsNav } from "@/components/ShippingSettingsNav";
import { AccountForm } from "./AccountForm";

export const dynamic = "force-dynamic";

export default async function ShippingAccountsPage({ searchParams }: { searchParams: Promise<{ saved?: string; done?: string; test?: string }> }) {
  const { saved, done, test } = await searchParams;
  const accounts = listShippingAccounts();
  const services = listCouriers();
  return (
    <>
      <ShippingSettingsNav current="/settings/shipping-accounts" />
      <p className="muted" style={{ marginTop: 0 }}>Your accounts with each courier. Add as many as you need, including several with the same courier. The default one is used for every order that no shipping rule sends elsewhere.</p>
      {test && <p className={test.startsWith("Test failed") ? "warn" : "ok"}>{test}</p>}
      {(saved || done) && <p className="ok">{done === "delete" ? "Removed." : done === "forget" ? "Login removed." : done === "default" ? "Default courier changed." : "Saved."}</p>}
      <div className="stack">
        {accounts.map((a) => {
          const info = courierInfo(a.courier);
          const creds = shippingCreds(a);
          const linked = services.filter((s) => s.shipping_account_id === a.id);
          const live = a.mode === "api" && info.api === "live";
          return (
            <div key={a.id} id={`acct-${a.id}`} className={`card stack ship-acct ${a.is_default ? "is-default" : ""}`}>
              <div className="spread">
                <div>
                  <CourierMark courier={a.courier} /> <strong style={{ fontSize: 17 }}>{a.name}</strong>{info.label !== a.name && !a.name.toLowerCase().startsWith(info.label.toLowerCase().split(" ")[0]) && <span className="muted"> · {info.label}</span>}{" "}
                  {a.is_default ? <span className="badge approved">Default</span> : null} {!a.active && <span className="badge">Not in use</span>}
                  <div className="hint">
                    {a.account_number ? `Account ${a.account_number} · ` : ""}
                    {live ? (a.courier === "evri" ? "Connected: Get postage label books the parcel with Evri and prints its label; the tracking number goes to the marketplace when you mark it despatched" : "Connected: orders, labels and tracking go through the API") : a.mode === "api" ? "Login saved. Orders go out as a shipping file until the direct connection is built" : "Shipping file: upload it on the courier's website"}
                    {linked.length ? ` · Services: ${linked.map((s) => s.name).join(", ")}` : ""}
                  </div>
                </div>
                <div className="row" style={{ gap: 6 }}>
                  {a.mode === "api" && a.courier === "evri" && (
                    <form action={shippingAccountOpAction}><input type="hidden" name="id" value={a.id} /><input type="hidden" name="op" value="test" /><button className="secondary">Test connection</button></form>
                  )}
                  {!a.is_default && (
                    <form action={shippingAccountOpAction}><input type="hidden" name="id" value={a.id} /><input type="hidden" name="op" value="default" /><button className="secondary">Make default</button></form>
                  )}
                  {a.credentials && (
                    <form action={shippingAccountOpAction}><input type="hidden" name="id" value={a.id} /><input type="hidden" name="op" value="forget" /><ConfirmButton message="Remove the saved login for this account?">Remove login</ConfirmButton></form>
                  )}
                  <form action={shippingAccountOpAction}><input type="hidden" name="id" value={a.id} /><input type="hidden" name="op" value="delete" /><ConfirmButton className="danger-outline" message={`Remove the shipping account “${a.name}”? Its services stay, unlinked.`}>Remove</ConfirmButton></form>
                </div>
              </div>
              <details open={saved === String(a.id)}>
                <summary style={{ cursor: "pointer" }}>Change</summary>
                <div style={{ marginTop: 10 }}>
                  <AccountForm couriers={COURIERS} action={saveShippingAccountAction} initial={{ id: a.id, courier: a.courier, name: a.name, account_number: a.account_number, notes: a.notes, active: a.active, is_default: a.is_default }} savedFields={Object.keys(creds)} />
                </div>
              </details>
            </div>
          );
        })}
      </div>
      <h2>Add a shipping account</h2>
      <div className="card">
        <AccountForm couriers={COURIERS} action={saveShippingAccountAction} />
      </div>
      <p className="hint">
        Link each shipping service (and its upload file) to an account in <Link href="/settings/shipping/services">Services</Link>, and send orders to the right one with <Link href="/settings/shipping/rules">Rules</Link>.
      </p>
    </>
  );
}
