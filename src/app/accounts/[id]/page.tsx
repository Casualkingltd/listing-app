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
import { ConfirmButton } from "@/components/ConfirmButton";
import { FEE_DEFAULTS, feesFor } from "@/lib/profit";
import { backlogFor } from "@/lib/backlog";
import { markUploadedAction, prepareBacklogAction, publishBacklogAction, saveFeesAction, setAutoBacklogAction } from "@/app/profit-actions";
import { shapeOf } from "@/lib/channels";

export const dynamic = "force-dynamic";

const KEY_NAMES: Record<string, string> = {
  ebay: "the eBay keys (Settings → Channels and integration → eBay keys)",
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
            {a.channel === "ebay" ? (
              <>The eBay keys are not set up yet. Enter them on <a href="/settings/integrations/ebay">eBay keys</a> and a Connect button will show here.</>
            ) : (
              <>The app keys for {marketplaceLabel(a.channel)} are not set up yet. Add {KEY_NAMES[a.channel]} in your hosting settings, restart the app, and a Connect button will show here.</>
            )}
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

      <h2 id="backlog">Listings waiting for this account</h2>
      {(() => {
        const items = backlogFor(a.id);
        const failed = items.filter((i) => i.status === "error");
        const auto = (getAccountSettings(a.id) as Record<string, string>).auto_backlog === "1";
        return (
          <div className="card stack">
            <p className="hint" style={{ margin: 0 }}>
              Every listing you make is kept. This is every product you have approved for any marketplace that is not live on this account yet,
              for example because the account is new or was suspended. Products without a {marketplaceLabel(a.channel)} listing get one written by AI first; unapproved drafts are approved on the way. {a.active ? "" : "This account is marked as not in use (suspended), so nothing is sent to it until you tick In use again on Selling accounts."}
            </p>
            <p style={{ margin: 0 }}>
              <b>{items.length}</b> product(s) waiting
              {items.some((i) => i.listing !== "approved") ? ` (${items.filter((i) => i.listing === "missing").length} need a ${marketplaceLabel(a.channel)} listing written, ${items.filter((i) => i.listing === "draft").length} drafts to approve)` : ""}
              {failed.length ? <span className="error">, {failed.length} of them failed last time</span> : null}.
            </p>
            {items.length > 0 && (
              <div className="mini-list">
                {items.slice(0, 12).map((i) => (
                  <a key={i.id} href={`/products/${i.id}`} className="badge" title={i.error ?? ""} style={{ marginRight: 4 }}>
                    {i.sku}{i.status === "error" ? " ⚠" : ""}
                  </a>
                ))}
                {items.length > 12 && <span className="muted"> and {items.length - 12} more</span>}
              </div>
            )}
            {direct ? (
              <div className="row">
                <form action={publishBacklogAction}>
                  <input type="hidden" name="id" value={a.id} />
                  <SubmitButton pending="Publishing...">Publish the next 25 now</SubmitButton>
                </form>
                {failed.length > 0 && (
                  <form action={publishBacklogAction}>
                    <input type="hidden" name="id" value={a.id} />
                    <input type="hidden" name="retry" value="1" />
                    <SubmitButton pending="Trying..." className="secondary">Try the failed ones again</SubmitButton>
                  </form>
                )}
                <form action={setAutoBacklogAction} className="row">
                  <input type="hidden" name="id" value={a.id} />
                  <input type="hidden" name="auto_backlog" value={auto ? "0" : "1"} />
                  <button className="secondary">{auto ? "Turn off automatic publishing" : "Publish automatically when connected"}</button>
                </form>
              </div>
            ) : (
              <>
                <p className="hint" style={{ margin: 0 }}>
                  {marketplaceLabel(a.channel)} has no direct connection. Get the listings ready here, then download the file from <a href="/export">Export</a> (choose this account) and upload it to {marketplaceLabel(a.channel)}.
                </p>
                {items.some((i) => i.listing !== "approved") && (
                  <form action={prepareBacklogAction}>
                    <input type="hidden" name="id" value={a.id} />
                    <SubmitButton pending="Writing listings...">Get the next 25 ready for export</SubmitButton>
                  </form>
                )}
                <div className="row">
                  <a className="button secondary" href={`/export/${a.channel}?account=${a.id}`}>Download export file for this account</a>
                  <form action={markUploadedAction}>
                    <input type="hidden" name="id" value={a.id} />
                    <ConfirmButton className="secondary" message="Mark every ready listing as live on this account? Do this after uploading the file.">I&apos;ve uploaded it: mark as live</ConfirmButton>
                  </form>
                </div>
              </>
            )}
            {direct && <p className="hint" style={{ margin: 0 }}>{auto ? "Automatic publishing is on: while this account is connected and in use, about 5 listings go up each minute until none are left." : "Turn on automatic publishing and the moment this account is connected and in use, the whole backlog goes up by itself."}</p>}
          </div>
        );
      })()}

      <h2 id="fees">Fees for profit</h2>
      {(() => {
        const f = feesFor(a);
        const def = FEE_DEFAULTS[a.channel] ?? FEE_DEFAULTS[shapeOf(a.channel)] ?? FEE_DEFAULTS.other;
        const saved = getAccountSettings(a.id) as Record<string, string>;
        const field = (k: "fee_pct" | "fee_fixed" | "payment_pct" | "ads_pct" | "postage_charge", label: string, hint: string) => (
          <label>
            {label}
            <input name={k} inputMode="decimal" defaultValue={saved[k] ?? ""} placeholder={String(def[k])} />
            <span className="hint">{hint}</span>
          </label>
        );
        return (
          <form action={saveFeesAction} className="card stack">
            <input type="hidden" name="id" value={a.id} />
            <p className="hint" style={{ margin: 0 }}>{def.note} Grey numbers are typical values used until you type your own. Profit uses: {f.fee_pct}% + {f.payment_pct}% + {f.ads_pct}% of the sale, plus £{f.fee_fixed.toFixed(2)} per order{f.vat ? `, and VAT at ${f.vat}% (from the VAT rate below)` : ""}.</p>
            <div className="grid2">
              {field("fee_pct", "Selling fee (%)", "Commission / final value / referral fee, on the price incl. postage")}
              {field("fee_fixed", "Fixed fee per order (£)", "e.g. eBay 30p per order, Etsy listing and payment fees")}
              {field("payment_pct", "Payment processing (%)", "If charged separately, e.g. Etsy 4%")}
              {field("ads_pct", "Advertising (%)", "Promoted listings, sponsored ads or affiliate commission")}
              {field("postage_charge", "Postage you charge the buyer (£)", "0 if you offer free postage")}
            </div>
            <div><SubmitButton pending="Saving...">Save fees</SubmitButton></div>
          </form>
        );
      })()}

      <h2 id="settings">Default settings</h2>
      <p className="muted">Settings for this channel only, used for every product listed on this account. Condition and handling time are set on each product under Add product, because they are the same on every channel.</p>
      <form action={saveAccountSettingsAction} className="card stack">
        <input type="hidden" name="id" value={a.id} />
        <AccountSettingsFields values={getAccountSettings(a.id)} channel={a.channel} />
        <div><SubmitButton pending="Saving...">Save default settings</SubmitButton></div>
      </form>
    </>
  );
}
