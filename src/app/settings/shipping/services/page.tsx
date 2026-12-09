import Link from "next/link";
import { ShippingSettingsNav } from "@/components/ShippingSettingsNav";
import { FIELDS, listCouriers, listRules } from "@/lib/couriers";
import { courierInfo, listShippingAccounts } from "@/lib/shippingAccounts";
import { listAccounts } from "@/lib/products";
import { marketplaceLabel } from "@/lib/channels";
import { deleteCourierAction, deleteRuleAction, saveCourierAction, saveRuleAction } from "@/app/workflow-actions";
import { SubmitButton } from "@/components/SubmitButton";

export const dynamic = "force-dynamic";

export default async function ServicesPage({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  const { msg } = await searchParams;
  const couriers = listCouriers();
  const rules = listRules();
  const ship = listShippingAccounts();
  const acctLabel = (id: number | null | undefined) => {
    const a = ship.find((x) => x.id === id);
    return a ? `${courierInfo(a.courier).label} · ${a.name}` : "";
  };
  const accounts = listAccounts();
  const cname = (id: number) => couriers.find((c) => c.id === id)?.name ?? "?";
  return (
    <>
      <ShippingSettingsNav current="/settings/shipping/services" />
      {msg && <p className="muted">{msg}</p>}
      <p className="muted">
        A service is one way you send parcels (e.g. Evri 48, Royal Mail Tracked 24). Your courier logins are in <Link href="/settings/shipping-accounts">Couriers &amp; accounts</Link>. Link each service to one of those accounts.
        The <strong>default</strong> service is used when no shipping rule matches{couriers.find((c) => c.is_default) ? `: now ${couriers.find((c) => c.is_default)!.name}` : ""}.
      </p>
      <details className="card" style={{ marginBottom: 14 }}>
        <summary style={{ cursor: "pointer", fontWeight: 600 }}>How upload file layouts work</summary>
        <p className="hint">
        Each courier gets its own upload file in the layout its website expects. The layouts below are starting points: download the courier&apos;s bulk-upload template once, then change the
        column names on the left to match it exactly. On the right of each = goes one of these fields: {Object.keys(FIELDS).join(", ")}. Fixed text goes in quotes, e.g. Parcels = &quot;1&quot;.
        </p>
      </details>

      <h2 style={{ marginTop: 0 }}>Services and file layouts</h2>
      {couriers.map((c) => (
        <form key={c.id} action={saveCourierAction} className="card stack">
          <input type="hidden" name="id" value={c.id} />
          <div className="grid2">
            <label>Name<input name="name" defaultValue={c.name} required /></label>
            <label>Default service<input name="default_service" defaultValue={c.default_service ?? ""} /></label>
            <label>Position in list<input name="sort" inputMode="numeric" defaultValue={c.sort} /></label>
            <label>
              Shipping account
              <select name="shipping_account_id" defaultValue={c.shipping_account_id ?? ""}>
                <option value="">Not linked</option>
                {ship.map((a) => <option key={a.id} value={a.id}>{acctLabel(a.id)}</option>)}
              </select>
            </label>
            <label className="row" style={{ flexDirection: "row", fontWeight: 400, alignSelf: "end" }}>
              <input type="checkbox" name="active" defaultChecked={!!c.active} style={{ width: "auto" }} /> In use
            </label>
            <label className="row" style={{ flexDirection: "row", fontWeight: 400, alignSelf: "end" }}>
              <input type="checkbox" name="is_default" defaultChecked={!!c.is_default} style={{ width: "auto" }} /> Default service {c.is_default ? <span className="badge approved">Default</span> : null}
            </label>
          </div>
          <details>
            <summary style={{ cursor: "pointer" }}>Upload file columns</summary>
            <textarea name="columns" rows={10} defaultValue={c.columns} style={{ fontFamily: "monospace", fontSize: 13, marginTop: 8 }} />
          </details>
          <div className="row">
            <SubmitButton className="secondary" pending="Saving...">Save</SubmitButton>
            <button className="secondary" formAction={deleteCourierAction}>Delete</button>
          </div>
        </form>
      ))}
      <h2>Add a service</h2>
      <form action={saveCourierAction} className="card stack">
        <div className="grid2">
          <label>Name<input name="name" placeholder="e.g. Yodel" required /></label>
          <label>Default service<input name="default_service" /></label>
          <label>Position in list<input name="sort" inputMode="numeric" defaultValue={couriers.length} /></label>
          <label>
            Shipping account
            <select name="shipping_account_id" defaultValue="">
              <option value="">Not linked</option>
              {ship.map((a) => <option key={a.id} value={a.id}>{acctLabel(a.id)}</option>)}
            </select>
          </label>
        </div>
        <label>
          Columns (Header = field)
          <textarea name="columns" rows={8} style={{ fontFamily: "monospace", fontSize: 13 }} defaultValue={"Reference = order_ref\nName = name\nAddress 1 = address1\nAddress 2 = address2\nTown = town\nPostcode = postcode\nCountry = country\nEmail = email\nPhone = phone\nWeight (kg) = weight_kg\nContents = description\nValue = value"} />
        </label>
        <div><SubmitButton pending="Adding...">Add service</SubmitButton></div>
      </form>
    </>
  );
}
