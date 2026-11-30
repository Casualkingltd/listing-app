import { notFound } from "next/navigation";
import { db, type Account } from "@/lib/db";
import { marketplaceLabel } from "@/lib/channels";
import { getAccountSettings } from "@/lib/accountSettings";
import { saveAccountSettingsAction } from "@/app/workflow-actions";
import { amazonConnectAction, disconnectAction, syncNowAction } from "@/app/connector-actions";
import { appKeysReady, isConnectable, syncLog } from "@/lib/connectors";
import { AMAZON_MARKETS, amazonConfigured, amazonOAuthReady } from "@/lib/connectors/amazon";
import { AccountSettingsFields } from "@/components/AccountSettingsFields";
import { SubmitButton } from "@/components/SubmitButton";

export const dynamic = "force-dynamic";

const KEY_NAMES: Record<string, string> = {
  ebay: "EBAY_CLIENT_ID, EBAY_CLIENT_SECRET and EBAY_RUNAME",
  etsy: "ETSY_API_KEY and ETSY_SHARED_SECRET",
  amazon: "AMAZON_LWA_CLIENT_ID, AMAZON_LWA_CLIENT_SECRET and AMAZON_APP_ID",
  tiktok: "TIKTOK_APP_KEY, TIKTOK_APP_SECRET and TIKTOK_SERVICE_ID",
};

export default async function AccountSettingsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ saved?: string; error?: string; msg?: string; connected?: string }>;
}) {
  const id = Number((await params).id);
  const { saved, error, msg, connected } = await searchParams;
  const a = db().prepare(`SELECT * FROM accounts WHERE id = ?`).get(id) as Account | undefined;
  if (!a) notFound();
  const direct = isConnectable(a.channel);
  const keys = direct && (appKeysReady(a.channel) || a.channel === "amazon");
  const sharedAmazonKeys = amazonConfigured();
  const listed = (db().prepare(`SELECT COUNT(*) n FROM listing_targets WHERE account_id = ? AND status = 'listed'`).get(id) as { n: number }).n;
  const logRows = syncLog(id, 20);
  return (
    <>
      <h1>{marketplaceLabel(a.channel)}: {a.name}</h1>
      {saved && <p className="muted">Saved.</p>}
      {connected && <p className="ok">Connected. Orders, stock and tracking now sync automatically.</p>}
      {msg && <p className="ok">{msg}</p>}
      {error && <p className="error">{error}</p>}

      <h2>Connection</h2>
      <div className="card stack" id="connection">
        {!direct && <p className="muted">There is no direct connection for {marketplaceLabel(a.channel)} yet. Use Export to download a file for it, and import its orders on the Orders page.</p>}
        {direct && !keys && (
          <p className="muted">
            The app keys for {marketplaceLabel(a.channel)} are not set up yet. Add {KEY_NAMES[a.channel]} in your hosting settings, restart the app, and a Connect button will show here.
          </p>
        )}
        {direct && keys && (
          <>
            <p>
              Status: <span className={`badge ${a.connected ? "listed" : ""}`}>{a.connected ? "Connected" : "Not connected"}</span>
              {a.last_sync && <span className="muted"> · last synced {a.last_sync} UTC</span>}
              <span className="muted"> · {listed} product(s) listed through the app</span>
            </p>
            {a.sync_error && <p className="error">Last problem: {a.sync_error}</p>}
            {a.channel !== "amazon" && (
              <div className="row">
                <a className="button" href={`/connect/${a.channel}/start?account=${a.id}`}>{a.connected ? "Connect again" : `Connect to ${marketplaceLabel(a.channel)}`}</a>
                <span className="hint">Sign in with the {marketplaceLabel(a.channel)} login for this account ({a.name}).</span>
              </div>
            )}
            {a.channel === "amazon" && amazonOAuthReady() && (
              <div className="row">
                <a className="button" href={`/connect/amazon/start?account=${a.id}`}>{a.connected ? "Connect again" : "Connect to Amazon"}</a>
                <span className="hint">Sign in to Seller Central with the login for this account ({a.name}) and press Confirm.</span>
              </div>
            )}
            {a.channel === "amazon" && (
              <details open={!amazonOAuthReady()}>
              <summary className="hint" style={{ cursor: "pointer" }}>{amazonOAuthReady() ? "Or paste a refresh token instead" : "Connect with a refresh token"}</summary>
              <form action={amazonConnectAction} className="stack" style={{ marginTop: 10 }}>
                <input type="hidden" name="id" value={a.id} />
                <p className="hint">In Seller Central for this account: Apps and Services, Develop Apps, press Authorise next to your app and copy the refresh token. Your Seller ID is under Settings, Account Info, Your Merchant Token. The token is stored encrypted and never shown again.</p>
                <div className="grid2">
                  <label className="required">Seller ID (Merchant Token)<input name="seller_id" autoComplete="off" required /></label>
                  <label className="required">Refresh token<input name="refresh_token" type="password" autoComplete="off" required placeholder="Atzr|..." /></label>
                  <label>
                    Marketplace
                    <select name="marketplace" defaultValue="UK">
                      {AMAZON_MARKETS.map((m) => <option key={m.code} value={m.code}>{m.label}</option>)}
                    </select>
                  </label>
                </div>
                <details open={!sharedAmazonKeys}>
                  <summary className="hint" style={{ cursor: "pointer" }}>{sharedAmazonKeys ? "This account has its own developer app (optional)" : "App keys (LWA client ID and secret)"}</summary>
                  <div className="grid2" style={{ marginTop: 8 }}>
                    <label className={sharedAmazonKeys ? "" : "required"}>LWA client ID<input name="lwa_id" autoComplete="off" placeholder="amzn1.application-oa2-client..." required={!sharedAmazonKeys} /></label>
                    <label className={sharedAmazonKeys ? "" : "required"}>LWA client secret<input name="lwa_secret" type="password" autoComplete="off" required={!sharedAmazonKeys} /></label>
                  </div>
                  <p className="hint">{sharedAmazonKeys ? "Only if this Amazon account registered its own app. Otherwise the keys in Railway are used." : "From Developer Central: View, next to LWA credentials. Or put them in Railway once as AMAZON_LWA_CLIENT_ID and AMAZON_LWA_CLIENT_SECRET for all accounts."}</p>
                </details>
                <div><SubmitButton pending="Checking...">{a.connected ? "Replace and test" : "Connect and test"}</SubmitButton></div>
              </form>
              </details>
            )}
            {!!a.connected && (
              <div className="row">
                <form action={syncNowAction}>
                  <input type="hidden" name="id" value={a.id} />
                  <SubmitButton pending="Syncing...">Sync now</SubmitButton>
                </form>
                <form action={disconnectAction}>
                  <input type="hidden" name="id" value={a.id} />
                  <SubmitButton className="secondary" pending="...">Disconnect</SubmitButton>
                </form>
                <span className="hint">The app syncs by itself: stock every minute when it changes, orders and tracking every 5 minutes.</span>
              </div>
            )}
          </>
        )}
      </div>

      {logRows.length > 0 && (
        <>
          <h2>Recent activity</h2>
          <table>
            <thead><tr><th>When (UTC)</th><th>What</th><th>Details</th></tr></thead>
            <tbody>
              {logRows.map((r) => (
                <tr key={r.id}>
                  <td>{r.created_at}</td>
                  <td>{r.kind}</td>
                  <td className={r.ok ? "" : "error"}>{r.message}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      <h2>Default settings</h2>
      <p className="muted">These defaults apply to every product listed on this account. Leave a box empty to not use it. You can change any of them for a single product from that product&apos;s page.</p>
      <form action={saveAccountSettingsAction} className="card stack">
        <input type="hidden" name="id" value={a.id} />
        <AccountSettingsFields values={getAccountSettings(a.id)} />
        <div><SubmitButton pending="Saving...">Save default settings</SubmitButton></div>
      </form>
    </>
  );
}
