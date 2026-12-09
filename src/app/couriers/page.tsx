import Link from "next/link";
import { FIELDS, listCouriers, listRules } from "@/lib/couriers";
import { courierInfo, listShippingAccounts } from "@/lib/shippingAccounts";
import { listAccounts } from "@/lib/products";
import { marketplaceLabel } from "@/lib/channels";
import { deleteCourierAction, deleteRuleAction, saveCourierAction, saveRuleAction } from "@/app/workflow-actions";
import { SubmitButton } from "@/components/SubmitButton";

export const dynamic = "force-dynamic";

export default async function CouriersPage({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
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
      <p style={{ margin: "0 0 6px" }}><Link href="/settings">← Settings</Link></p>
      <h1 style={{ marginTop: 0 }}>Shipping services</h1>
      {msg && <p className="muted">{msg}</p>}
      <p className="muted">
        Your courier accounts are in <Link href="/settings/shipping-accounts">Shipping accounts</Link>. Each service below belongs to one of them and has its own upload file.
        The <strong>default</strong> service is used when no shipping rule matches{couriers.find((c) => c.is_default) ? `: now ${couriers.find((c) => c.is_default)!.name}` : ""}.
      </p>
      <p className="muted">
        Each courier gets its own upload file in the layout its website expects. The layouts below are starting points: download the courier&apos;s bulk-upload template once, then change the
        column names on the left to match it exactly. On the right of each = goes one of these fields: {Object.keys(FIELDS).join(", ")}. Fixed text goes in quotes, e.g. Parcels = &quot;1&quot;.
      </p>

      <h2 id="rules">Shipping rules: which service for which order</h2>
      <div className="card stack">
        <p className="hint">The first rule that matches an order decides its service. If none match, the default service is used. You can also change the courier on any order before the shipping file is made.</p>
        {rules.length > 0 && (
          <table>
            <thead><tr><th>Order</th><th>Courier</th><th>If account is</th><th>Weight (g)</th><th>Order value (£)</th><th>Postcode starts</th><th></th></tr></thead>
            <tbody>
              {rules.map((r) => {
                const a = accounts.find((x) => x.id === r.account_id);
                return (
                  <tr key={r.id}>
                    <td>{r.sort}</td>
                    <td><strong>{cname(r.courier_id)}</strong></td>
                    <td>{a ? `${marketplaceLabel(a.channel)}: ${a.name}` : "Any"}</td>
                    <td>{r.min_weight_g ?? 0} to {r.max_weight_g ?? "any"}</td>
                    <td>{r.min_value ?? 0} to {r.max_value ?? "any"}</td>
                    <td>{r.postcode_prefix ?? "Any"}</td>
                    <td><form action={deleteRuleAction}><input type="hidden" name="id" value={r.id} /><button className="secondary">Remove</button></form></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        <form action={saveRuleAction} className="stack">
          <div className="grid2">
            <label>Use courier<select name="courier_id">{couriers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
            <label>If account is<select name="account_id" defaultValue=""><option value="">Any account</option>{accounts.map((a) => <option key={a.id} value={a.id}>{marketplaceLabel(a.channel)}: {a.name}</option>)}</select></label>
            <label>Weight from (g)<input name="min_weight_g" inputMode="numeric" /></label>
            <label>Weight up to (g)<input name="max_weight_g" inputMode="numeric" /></label>
            <label>Order value from (£)<input name="min_value" inputMode="decimal" /></label>
            <label>Order value up to (£)<input name="max_value" inputMode="decimal" /></label>
            <label>Postcode starts with<input name="postcode_prefix" placeholder="e.g. BT, HS, ZE" /></label>
            <label>Order (lower runs first)<input name="sort" inputMode="numeric" defaultValue={rules.length + 1} /></label>
          </div>
          <div><SubmitButton className="secondary" pending="Adding...">Add rule</SubmitButton></div>
        </form>
      </div>

      <h2>Services and file layouts</h2>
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
          <label>Columns (Header = field)<textarea name="columns" rows={8} defaultValue={c.columns} style={{ fontFamily: "monospace", fontSize: 13 }} /></label>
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
