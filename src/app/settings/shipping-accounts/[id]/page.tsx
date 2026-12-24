import Link from "next/link";
import { notFound } from "next/navigation";
import { courierColumns, FIELDS, listCouriers, listRules } from "@/lib/couriers";
import { courierInfo, getShippingAccount } from "@/lib/shippingAccounts";
import { listAccounts } from "@/lib/products";
import { marketplaceLabel } from "@/lib/channels";
import { courierFlagAction, deleteCourierAction, deleteRuleAction, saveCourierAction, saveCourierColumnsAction, saveRuleAction } from "@/app/workflow-actions";
import { SubmitButton } from "@/components/SubmitButton";
import { PostageForm } from "@/components/PostageForm";
import { CourierMark } from "@/components/Brand";

export const dynamic = "force-dynamic";

const TABS = [
  ["services", "Shipping services"],
  ["rules", "Shipping rules"],
  ["columns", "Label columns"],
  ["costs", "Postage costs"],
] as const;

/** One courier account: its shipping services, the rules that pick them, and postage costs. */
export default async function CourierPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string; edit?: string; msg?: string; saved?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  const a = getShippingAccount(Number(id));
  if (!a) notFound();
  const tab = TABS.some(([k]) => k === sp.tab) ? sp.tab! : "services";
  const info = courierInfo(a.courier);
  const all = listCouriers();
  const mine = all.filter((c) => c.shipping_account_id === a.id).sort((x, y) => (y.favourite ?? 0) - (x.favourite ?? 0) || x.sort - y.sort || x.name.localeCompare(y.name));
  const mineIds = new Set(mine.map((c) => c.id));
  const rules = listRules().filter((r) => mineIds.has(r.courier_id));
  const accounts = listAccounts();
  const base = `/settings/shipping-accounts/${a.id}`;
  const back = `${base}?tab=${tab}`;
  const hidden = (b = back) => <input type="hidden" name="back" value={b} />;
  const cname = (cid: number) => all.find((c) => c.id === cid)?.name ?? "?";
  return (
    <>
      <h1 style={{ margin: "0 0 8px" }}>
        <Link href="/settings">Settings</Link> <span className="muted">/</span> <Link href="/settings/shipping-accounts">Shipping integration</Link> <span className="muted">/</span> {a.name}
      </h1>
      <div className="row" style={{ gap: 10, margin: "0 0 12px" }}>
        <CourierMark courier={a.courier} size={17} />
        <span className="muted">{info.label}{a.account_number ? ` · account ${a.account_number}` : ""}{a.is_default ? " · default courier" : ""}</span>
        <Link href={`/settings/shipping-accounts?edit=${a.id}#acct-${a.id}`} className="linklike">Login and account details</Link>
      </div>
      <nav className="subtabs">
        {TABS.map(([k, l]) => <Link key={k} href={`${base}?tab=${k}`} className={k === tab ? "on" : ""}>{l}{k === "services" ? ` (${mine.length})` : k === "rules" ? ` (${rules.length})` : ""}</Link>)}
      </nav>
      {(sp.msg || sp.saved) && <p className="ok">{sp.msg ?? "Saved."}</p>}

      {tab === "services" && (
        <>
          <div className="table-scroll">
            <table className="chan-table svc-table">
              <thead><tr><th style={{ width: 120 }}>Service code</th><th style={{ width: 130 }}>Carrier</th><th>Service name</th><th>Aliases</th><th style={{ width: 90 }}>Favourite</th><th style={{ width: 70 }}>Hide</th><th style={{ width: 150 }}></th></tr></thead>
              <tbody>
                {mine.length === 0 && <tr><td colSpan={7} className="muted">No shipping services for this courier yet. Add one below.</td></tr>}
                {mine.map((c) => [
                  <tr key={c.id} className={c.active ? "" : "svc-hidden"}>
                    <td><strong>{c.service_code || <span className="muted">-</span>}</strong></td>
                    <td><div className="chan-cell"><CourierMark courier={a.courier} size={13} /><span className="muted" style={{ fontSize: 12 }}>{info.label}</span></div></td>
                    <td>
                      {c.name} {c.is_default ? <span className="badge approved">Default</span> : null}
                      <div className="muted" style={{ fontSize: 13 }}>{c.default_service ? `On the upload file as “${c.default_service}”` : a.name}</div>
                    </td>
                    <td>{c.aliases || <span className="muted">-</span>}</td>
                    <td>
                      <form action={courierFlagAction}><input type="hidden" name="id" value={c.id} /><input type="hidden" name="field" value="favourite" />{hidden()}
                        <button className={`star ${c.favourite ? "on" : ""}`} title={c.favourite ? "Favourite: shown first" : "Make favourite"}>{c.favourite ? "★" : "☆"}</button>
                      </form>
                    </td>
                    <td>
                      <form action={courierFlagAction}><input type="hidden" name="id" value={c.id} /><input type="hidden" name="field" value="hide" />{hidden()}
                        <button className={`tick ${c.active ? "" : "on"}`} title={c.active ? "Hide: not offered on orders" : "Hidden: tick off to use again"}>{c.active ? "" : "✓"}</button>
                      </form>
                    </td>
                    <td>
                      <div className="row" style={{ gap: 6 }}>
                        {!c.is_default && (
                          <form action={courierFlagAction}><input type="hidden" name="id" value={c.id} /><input type="hidden" name="field" value="default" />{hidden()}<button className="secondary" title="Used when no shipping rule matches">Default</button></form>
                        )}
                        <Link className="button secondary" href={sp.edit === String(c.id) ? `${base}?tab=services` : `${base}?tab=services&edit=${c.id}#svc-${c.id}`}>{sp.edit === String(c.id) ? "Close" : "Edit"}</Link>
                      </div>
                    </td>
                  </tr>,
                  sp.edit === String(c.id) ? (
                    <tr key={`e${c.id}`} id={`svc-${c.id}`}>
                      <td colSpan={7} style={{ background: "#fbfcfd" }}>
                        <form action={saveCourierAction} className="stack">
                          <input type="hidden" name="id" value={c.id} />
                          <input type="hidden" name="shipping_account_id" value={a.id} />
                          <input type="hidden" name="sort" value={c.sort} />
                          {c.active ? <input type="hidden" name="active" value="on" /> : null}
                          {hidden(`${base}?tab=services`)}
                          <div className="grid2">
                            <label>Service code<input name="service_code" defaultValue={c.service_code ?? ""} placeholder="e.g. BPL1, TPN24" /></label>
                            <label>Service name<input name="name" defaultValue={c.name} required /></label>
                            <label>Aliases<input name="aliases" defaultValue={c.aliases ?? ""} placeholder="Other names marketplaces use, comma separated" /></label>
                            <label>Service on the upload file<input name="default_service" defaultValue={c.default_service ?? ""} /></label>
                          </div>
                          <input type="hidden" name="columns" value={c.columns} />
                          <div className="row">
                            <SubmitButton pending="Saving...">Save</SubmitButton>
                            <button className="danger-outline" formAction={deleteCourierAction}>Delete service</button>
                          </div>
                        </form>
                      </td>
                    </tr>
                  ) : null,
                ])}
              </tbody>
            </table>
          </div>
          {all.some((c) => !c.shipping_account_id) && (
            <div className="card hint" style={{ marginTop: 12 }}>
              Services not linked to any courier yet:{" "}
              {all.filter((c) => !c.shipping_account_id).map((c) => (
                <form key={c.id} action={courierFlagAction} style={{ display: "inline" }}>
                  <input type="hidden" name="id" value={c.id} /><input type="hidden" name="field" value="link" /><input type="hidden" name="account" value={a.id} />{hidden()}
                  <button className="linklike" title={`Move “${c.name}” to ${a.name}`}>{c.name} (add here)</button>{" "}
                </form>
              ))}
            </div>
          )}
          <h2>Add a shipping service to {a.name}</h2>
          <form action={saveCourierAction} className="card stack">
            <input type="hidden" name="shipping_account_id" value={a.id} />
            <input type="hidden" name="sort" value={all.length} />
            {hidden(`${base}?tab=services`)}
            <div className="grid2">
              <label>Service code<input name="service_code" placeholder="e.g. BPL1" /></label>
              <label>Service name<input name="name" required placeholder={a.courier === "evri" ? "e.g. Evri 48 Standard" : "e.g. Royal Mail Tracked 48"} /></label>
              <label>Aliases<input name="aliases" placeholder="Other names, comma separated" /></label>
              <label>Service on the upload file<input name="default_service" /></label>
            </div>
            <p className="hint" style={{ margin: 0 }}>It uses {a.name}&apos;s label columns (see the Label columns tab).</p>
            <div><SubmitButton pending="Adding...">Add service</SubmitButton></div>
          </form>
        </>
      )}

      {tab === "rules" && (
        <div className="card stack">
          <p className="hint" style={{ margin: 0 }}>Rules send new orders to {a.name}&apos;s services by themselves. The first matching rule (across all couriers) decides; orders no rule matches use the default service.</p>
          {rules.length > 0 && (
            <table>
              <thead><tr><th>Order</th><th>Service</th><th>If account is</th><th>Weight (g)</th><th>Order value (£)</th><th>Postcode starts</th><th></th></tr></thead>
              <tbody>
                {rules.map((r) => {
                  const acc = accounts.find((x) => x.id === r.account_id);
                  return (
                    <tr key={r.id}>
                      <td>{r.sort}</td>
                      <td><strong>{cname(r.courier_id)}</strong></td>
                      <td>{acc ? `${marketplaceLabel(acc.channel)}: ${acc.name}` : "Any"}</td>
                      <td>{r.min_weight_g ?? 0} to {r.max_weight_g ?? "any"}</td>
                      <td>{r.min_value ?? 0} to {r.max_value ?? "any"}</td>
                      <td>{r.postcode_prefix ?? "Any"}</td>
                      <td><form action={deleteRuleAction}><input type="hidden" name="id" value={r.id} />{hidden()}<button className="secondary">Remove</button></form></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          {mine.length === 0 ? (
            <p className="muted">Add a shipping service first, then rules can send orders to it.</p>
          ) : (
            <form action={saveRuleAction} className="stack">
              {hidden()}
              <div className="grid2">
                <label>Use service<select name="courier_id">{mine.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
                <label>If account is<select name="account_id" defaultValue=""><option value="">Any account</option>{accounts.map((x) => <option key={x.id} value={x.id}>{marketplaceLabel(x.channel)}: {x.name}</option>)}</select></label>
                <label>Weight from (g)<input name="min_weight_g" inputMode="numeric" /></label>
                <label>Weight up to (g)<input name="max_weight_g" inputMode="numeric" /></label>
                <label>Order value from (£)<input name="min_value" inputMode="decimal" /></label>
                <label>Order value up to (£)<input name="max_value" inputMode="decimal" /></label>
                <label>Postcode starts with<input name="postcode_prefix" placeholder="e.g. BT, HS, ZE" /></label>
                <label>Order (lower runs first)<input name="sort" inputMode="numeric" defaultValue={listRules().length + 1} /></label>
              </div>
              <div><SubmitButton className="secondary" pending="Adding...">Add rule</SubmitButton></div>
            </form>
          )}
        </div>
      )}

      {tab === "columns" && (
        <form action={saveCourierColumnsAction} className="card stack">
          <input type="hidden" name="account_id" value={a.id} />
          {hidden()}
          <h2 style={{ margin: 0 }}>{a.name}: label and upload file columns</h2>
          <p className="hint" style={{ margin: 0 }}>
            The columns of the file you upload to {info.label}&apos;s website, in the order and with the names its template uses. One line each: <code>Header = field</code>. Fixed text goes in quotes, e.g. <code>Parcels = &quot;1&quot;</code>. Every shipping service of {a.name} uses these columns.
          </p>
          <textarea name="columns" rows={16} defaultValue={courierColumns(a)} style={{ fontFamily: "monospace", fontSize: 13 }} />
          <details>
            <summary style={{ cursor: "pointer" }}>Fields you can use</summary>
            <table style={{ marginTop: 8 }}><tbody>{Object.entries(FIELDS).map(([k, l]) => <tr key={k}><td><code>{k}</code></td><td>{l}</td></tr>)}</tbody></table>
          </details>
          <div><SubmitButton pending="Saving...">Save columns</SubmitButton></div>
        </form>
      )}

      {tab === "costs" && (a.courier === "evri" || a.courier === "royalmail" ? (
        <PostageForm back={`${base}?tab=costs`} />
      ) : (
        <div className="card">
          <p style={{ marginTop: 0 }}>Profit on every channel is worked out with Evri and Royal Mail prices for now, so postage costs are set on your Evri or Royal Mail courier page.</p>
          <p className="hint" style={{ marginBottom: 0 }}>Tell me if you want {info.label} prices used for orders sent with it, and I&apos;ll add them here.</p>
        </div>
      ))}
    </>
  );
}
