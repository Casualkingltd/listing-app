import { listAccounts } from "@/lib/products";
import { listUsers } from "@/lib/users";
import { MARKETPLACES, marketplaceLabel } from "@/lib/channels";
import { listCustomChannels } from "@/lib/prompts";
import { deleteAccount, saveAccount } from "@/app/actions";
import { SubmitButton } from "@/components/SubmitButton";
import { backlogCounts } from "@/lib/backlog";

export const dynamic = "force-dynamic";

export default async function AccountsPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  const accounts = listAccounts();
  const waiting = backlogCounts();
  const users = listUsers();
  const markets = [...MARKETPLACES.map((m) => ({ key: m.key as string, label: m.label as string })), ...listCustomChannels().map((c) => ({ key: c.key, label: c.label }))];
  return (
    <>
      <h1>Selling accounts</h1>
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
