import { listAccounts } from "@/lib/products";
import { listUsers } from "@/lib/users";
import { MARKETPLACES, marketplaceLabel } from "@/lib/channels";
import { listCustomChannels } from "@/lib/prompts";
import { deleteAccount, saveAccount } from "@/app/actions";
import { SubmitButton } from "@/components/SubmitButton";
import { backlogCounts } from "@/lib/backlog";
import { fieldApplies, fieldFor, getAccountSettings, TABLE_KEYS } from "@/lib/accountSettings";
import { CONDITIONS } from "@/lib/basics";
import { getSettings } from "@/lib/settings";
import { saveAllDefaultsAction } from "@/app/workflow-actions";

export const dynamic = "force-dynamic";

export default async function AccountsPage({ searchParams }: { searchParams: Promise<{ error?: string; saved?: string }> }) {
  const { error, saved } = await searchParams;
  const amazonBrand = getSettings().amazon_brand;
  const accounts = listAccounts();
  const waiting = backlogCounts();
  const users = listUsers();
  const markets = [...MARKETPLACES.map((m) => ({ key: m.key as string, label: m.label as string })), ...listCustomChannels().map((c) => ({ key: c.key, label: c.label }))];
  return (
    <>
      <p style={{ margin: "0 0 6px" }}><a href="/settings/integrations">← Channels and integration</a></p>
      <h1>Add and edit channels</h1>
      {error && <p className="error">{error}</p>}
      <p className="muted">Add every marketplace account you sell on, for example 3 eBay, 3 Amazon and 3 Etsy accounts. When you list a product you choose which of these it goes to. If an account is suspended, untick Live: every listing stays saved here, and when the account is back (or a new one is added) its waiting listings can go up in one go.</p>
      {accounts.length > 0 && (
        <table style={{ marginBottom: 20 }}>
          <thead><tr><th>Marketplace</th><th>Account name</th><th>Owner</th><th>Connection</th><th>Live</th><th></th></tr></thead>
          <tbody>
            {accounts.map((a) => (
              <tr key={a.id}>
                <td colSpan={6} style={{ padding: 0 }}>
                  <form action={saveAccount} className="row" style={{ padding: "8px 10px" }}>
                    <input type="hidden" name="id" value={a.id} />
                    <select name="channel" defaultValue={a.channel} style={{ width: 140 }}>
                      {markets.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
                    </select>
                    <input name="name" defaultValue={a.name} style={{ width: 200 }} />
                    <select name="owner_user_id" defaultValue={a.owner_user_id ?? ""} style={{ width: 150 }}>
                      <option value="">No owner</option>
                      {users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                    </select>
                    <span className={`badge ${a.connected ? "listed" : ""}`} style={{ width: 120, textAlign: "center" }}>
                      {a.connected ? (a.sync_error ? "Connected, problem" : "Connected") : "Not connected yet"}
                    </span>
                    <label className="row" style={{ flexDirection: "row", fontWeight: 400 }}>
                      <input type="checkbox" name="active" defaultChecked={!!a.active} style={{ width: "auto" }} /> Live
                    </label>
                    {!a.active && <span className="badge error">Suspended / paused</span>}
                    {(waiting.get(a.id) ?? 0) > 0 && (
                      <a className="badge" href={`/accounts/${a.id}#backlog`} title="Approved listings not on this account yet">{waiting.get(a.id)} listings waiting</a>
                    )}
                    <SubmitButton className="secondary" pending="Saving">Save</SubmitButton>
                    <a className="button secondary" href={`/accounts/${a.id}`}>{a.connected ? "Settings" : "Connect and settings"}</a>
                    <button className="secondary" formAction={deleteAccount} title={`Remove ${marketplaceLabel(a.channel)} account`}>Remove</button>
                  </form>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {accounts.length > 0 && (
        <form action={saveAllDefaultsAction} className="card stack" id="defaults">
          <h2 style={{ marginTop: 0 }}>Default settings for each account</h2>
          <p className="hint" style={{ margin: 0 }}>Set once, used for every listing on that account until you change it. Price adjustment is a % markup and/or a £ amount added. A few more (title start and end, description header, price ending) are under each account&apos;s Settings. A condition or handling time picked on Add product beats these.</p>
          {saved === "defaults" && <p className="ok" style={{ margin: 0 }}>Saved.</p>}
          {[...new Set(accounts.map((a) => a.channel))].map((ch) => {
            const accs = accounts.filter((a) => a.channel === ch);
            const sets = new Map(accs.map((a) => [a.id, getAccountSettings(a.id)]));
            return (
              <details key={ch} className="defaults-group" open={accs.length > 0 && ch === [...new Set(accounts.map((x) => x.channel))][0]}>
                <summary><strong>{marketplaceLabel(ch)}</strong> <span className="muted">({accs.map((a) => a.name).join(", ")})</span></summary>
                <div className="table-scroll">
                <table className="defaults-table">
                  <thead>
                    <tr>
                      <th style={{ width: 200 }}>{marketplaceLabel(ch)}</th>
                      {accs.map((a) => (
                        <th key={a.id}><input type="hidden" name="account_id" value={a.id} />{a.name}{!a.active && <span className="hint"> (not live)</span>}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {TABLE_KEYS.filter((k) => fieldApplies(k, ch)).map((k) => {
                      const f = fieldFor(k);
                      return (
                        <tr key={k}>
                          <td><strong>{f.label}</strong>{"hint" in f && <div className="hint">{f.hint}</div>}</td>
                          {accs.map((a) => {
                            const v = sets.get(a.id)?.[k] ?? "";
                            const name = `${k}_${a.id}`;
                            if (k === "condition")
                              return <td key={a.id}><select name={name} defaultValue={v}><option value="">Not set</option>{CONDITIONS.map((c) => <option key={c}>{c}</option>)}{v && !CONDITIONS.includes(v) && <option>{v}</option>}</select></td>;
                            if ("options" in f)
                              return <td key={a.id}><select name={name} defaultValue={v}>{f.options.map((o) => <option key={o} value={o}>{o || "Not set"}</option>)}</select></td>;
                            if ("type" in f && f.type === "textarea")
                              return <td key={a.id}><textarea name={name} rows={3} defaultValue={v} placeholder="e.g. Thanks for shopping with us. Dispatched same day before 2pm." /></td>;
                            const ph = k === "brand" ? (ch === "amazon" ? amazonBrand || "GTIN exemption brand" : "e.g. Unbranded") : k === "postage_policy" ? "e.g. Free postage" : k === "returns_policy" ? "e.g. 30 days free returns" : k === "item_location" ? "Town, postcode" : k === "sku_prefix" ? "e.g. A2-" : "";
                            return <td key={a.id}><input name={name} type={"type" in f && f.type === "number" ? "number" : "text"} step="any" defaultValue={v} placeholder={ph} /></td>;
                          })}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                </div>
              </details>
            );
          })}
          <p className="hint" style={{ margin: 0 }}>eBay: type the policy names exactly as they are in your eBay account (Business policies). Amazon: the brand should be the one your GTIN exemption is for{amazonBrand ? `; empty uses ${amazonBrand} from Settings` : ""}.</p>
          <div><SubmitButton pending="Saving...">Save default settings</SubmitButton></div>
        </form>
      )}

      <h2>Add an account</h2>
      <form action={saveAccount} className="card stack">
        <div className="grid2">
          <label>
            Marketplace
            <select name="channel" required defaultValue="ebay">
              {markets.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
            </select>
          </label>
          <label>Account name<input name="name" placeholder="e.g. eBay - Arif's shop" required /></label>
          <label>
            Owner
            <select name="owner_user_id" defaultValue="">
              <option value="">No owner</option>
              {users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
          </label>
        </div>
        <p className="hint">After adding it, open Connect and settings to sign in to eBay, Etsy or Amazon. Once connected, the app lists to it, keeps its stock in step and brings its orders in by itself. Other marketplaces use Export.</p>
        <div><SubmitButton pending="Adding...">Add account</SubmitButton></div>
      </form>
    </>
  );
}
