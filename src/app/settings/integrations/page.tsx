import Link from "next/link";
import { listAccounts } from "@/lib/products";
import { marketplaceLabel } from "@/lib/channels";
import { courierInfo, listShippingAccounts } from "@/lib/shippingAccounts";
import { SettingsShell } from "@/components/SettingsShell";

export const dynamic = "force-dynamic";

export default async function IntegrationsPage() {
  const stores = listAccounts();
  const ship = listShippingAccounts();
  return (
    <SettingsShell title="Integrations" intro="Your online stores bring orders in and take stock updates; your courier accounts make labels and send tracking back.">
      <div className="spread"><h2>Online stores</h2><Link className="button secondary" href="/accounts">Add or manage stores</Link></div>
      <div className="card">
        {stores.length === 0 ? <p className="muted">No stores yet.</p> : (
          <table>
            <thead><tr><th>Store</th><th>Account</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {stores.map((a) => (
                <tr key={a.id}>
                  <td>{marketplaceLabel(a.channel)}</td>
                  <td><strong>{a.name}</strong></td>
                  <td>{a.connected ? <span className="badge approved">Connected</span> : <span className="badge">Not connected</span>}{!a.active && <span className="hint"> · switched off</span>}</td>
                  <td><Link href={`/accounts/${a.id}`}>Connect and settings</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <div className="spread"><h2>Couriers</h2><Link className="button secondary" href="/settings/shipping-accounts">Add or manage couriers</Link></div>
      <div className="card">
        <table>
          <thead><tr><th>Courier</th><th>Account</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {ship.map((a) => {
              const info = courierInfo(a.courier);
              return (
                <tr key={a.id}>
                  <td>{info.label}{a.is_default ? <> <span className="badge approved">Default</span></> : null}</td>
                  <td><strong>{a.name}</strong>{a.account_number && <span className="hint"> · {a.account_number}</span>}</td>
                  <td>{a.mode === "api" && info.api === "live" ? <span className="badge approved">Connected</span> : a.mode === "api" ? <span className="badge">Login saved</span> : <span className="badge">Shipping file</span>}</td>
                  <td><Link href={`/settings/shipping-accounts#acct-${a.id}`}>Settings</Link></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </SettingsShell>
  );
}
