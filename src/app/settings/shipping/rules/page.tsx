import Link from "next/link";
import { ShippingSettingsNav } from "@/components/ShippingSettingsNav";
import { FIELDS, listCouriers, listRules } from "@/lib/couriers";
import { courierInfo, listShippingAccounts } from "@/lib/shippingAccounts";
import { listAccounts } from "@/lib/products";
import { marketplaceLabel } from "@/lib/channels";
import { deleteCourierAction, deleteRuleAction, saveCourierAction, saveRuleAction } from "@/app/workflow-actions";
import { SubmitButton } from "@/components/SubmitButton";

export const dynamic = "force-dynamic";

export default async function RulesPage({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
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
      <ShippingSettingsNav current="/settings/shipping/rules" />
      {msg && <p className="muted">{msg}</p>}
      <p className="muted" style={{ marginTop: 0 }}>Rules pick the service for each new order by itself. Orders no rule matches use the default service{couriers.find((c) => c.is_default) ? ` (${couriers.find((c) => c.is_default)!.name})` : ""}.</p>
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

    </>
  );
}
