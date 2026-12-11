import { headers } from "next/headers";
import Link from "next/link";
import { SettingsShell } from "@/components/SettingsShell";
import { SubmitButton } from "@/components/SubmitButton";
import { ensureVerifyToken, ebayKeys } from "@/lib/ebayKeys";
import { saveEbayKeysAction, testEbayKeysAction } from "./actions";

export const dynamic = "force-dynamic";

const mask = (s: string) => (s ? `${s.slice(0, 6)}…${s.slice(-4)}` : "");

function Copy({ label, value }: { label: string; value: string }) {
  return (
    <div className="eb-copy">
      <span className="muted">{label}</span>
      <input readOnly value={value} />
    </div>
  );
}

export default async function EbayKeysPage({ searchParams }: { searchParams: Promise<{ saved?: string; ok?: string; err?: string }> }) {
  const sp = await searchParams;
  const h = await headers();
  const base = (process.env.APP_URL || `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host")}`).replace(/\/$/, "");
  const token = ensureVerifyToken();
  const k = ebayKeys();
  const env = new Set(k.fromEnv);
  const ready = !!(k.client_id && k.client_secret && k.runame);
  return (
    <SettingsShell title="eBay keys" intro="Your eBay developer keys (Production). One set of keys works for all your eBay stores. Each store then signs in once with its own eBay login.">
      {sp.ok && <p className="ok">{sp.saved ? "Saved. " : ""}{sp.ok}</p>}
      {sp.err && <p className="warn">{sp.saved ? "Saved, but eBay did not accept the keys: " : "eBay did not accept the keys: "}{sp.err}</p>}
      <p>
        Status:{" "}
        {ready ? <span className="badge listed">Keys entered</span> : <span className="badge">Not set up yet</span>}{" "}
        {ready && <Link href="/settings/integrations">Next: connect each eBay store →</Link>}
      </p>

      <h2>Step 1. On developer.ebay.com: Alerts &amp; Notifications</h2>
      <div className="card stack">
        <p className="hint" style={{ margin: 0 }}>
          Sign in at <a href="https://developer.ebay.com/my/push" target="_blank" rel="noreferrer">developer.ebay.com → Alerts &amp; Notifications</a>.
          Pick your Production keyset, choose <strong>Marketplace Account Deletion</strong>, enter an email for alerts, then paste these two and press Save. eBay checks the address straight away.
        </p>
        <Copy label="Marketplace account deletion notification endpoint" value={`${base}/ebay-deletion`} />
        <Copy label="Verification token" value={token} />
      </div>

      <h2>Step 2. Copy your Production keys</h2>
      <div className="card stack">
        <p className="hint" style={{ margin: 0 }}>
          On <a href="https://developer.ebay.com/my/keys" target="_blank" rel="noreferrer">Application Keys</a>, the <strong>Production</strong> box shows App ID (Client ID), Dev ID and Cert ID (Client Secret).
          Type them below, not into any chat or email. The Cert ID is stored encrypted and never shown again.
        </p>
      </div>

      <h2>Step 3. Make your RuName (sign-in address)</h2>
      <div className="card stack">
        <p className="hint" style={{ margin: 0 }}>
          On Application Keys, click <strong>User Tokens</strong> next to the Production App ID. Under &quot;Get a Token from eBay via Your Application&quot;, press <strong>Add eBay Redirect URL</strong>, then fill in:
        </p>
        <Copy label="Display title" value="ListFlow" />
        <Copy label="Your privacy policy URL" value={`${base}/privacy`} />
        <Copy label="Your auth accepted URL" value={`${base}/connect/ebay/callback`} />
        <Copy label="Your auth declined URL" value={`${base}/settings/integrations`} />
        <p className="hint" style={{ margin: 0 }}>
          Choose <strong>OAuth</strong> (not Auth&apos;n&apos;Auth) and Save. The RuName is the long name at the top of that box, e.g. <code>Your_Name-YourName-ListFl-abcdefg</code>. Copy it into the form below.
        </p>
      </div>

      <h2 id="keys">Step 4. Enter the keys here</h2>
      <form action={saveEbayKeysAction} className="card stack">
        <div className="grid2">
          <label>
            App ID (Client ID)
            <input name="client_id" defaultValue={env.has("client_id") ? "" : k.client_id} placeholder={env.has("client_id") ? "Set in Railway Variables" : "e.g. StyleFir-ListFlow-PRD-…"} disabled={env.has("client_id")} autoComplete="off" />
          </label>
          <label>
            Dev ID
            <input name="dev_id" defaultValue={env.has("dev_id") ? "" : k.dev_id} placeholder={env.has("dev_id") ? "Set in Railway Variables" : "optional"} disabled={env.has("dev_id")} autoComplete="off" />
          </label>
          <label>
            Cert ID (Client Secret)
            <input type="password" name="client_secret" placeholder={env.has("client_secret") ? "Set in Railway Variables" : k.client_secret ? `Saved (${mask(k.client_secret).replace(/^.{6}/, "••••••")}). Leave blank to keep it.` : "PRD-…"} disabled={env.has("client_secret")} autoComplete="new-password" />
          </label>
          <label>
            RuName
            <input name="runame" defaultValue={env.has("runame") ? "" : k.runame} placeholder={env.has("runame") ? "Set in Railway Variables" : "from Step 3"} disabled={env.has("runame")} autoComplete="off" />
          </label>
        </div>
        <div className="row">
          <SubmitButton pending="Saving and checking with eBay...">Save and test</SubmitButton>
        </div>
      </form>
      {ready && (
        <form action={testEbayKeysAction} style={{ marginTop: 8 }}>
          <button type="submit" className="secondary">Test the saved keys again</button>
        </form>
      )}

      <h2>Step 5. Connect each eBay store</h2>
      <div className="card">
        <p className="hint" style={{ margin: 0 }}>
          Go to <Link href="/settings/integrations">Channels and integration</Link>, open your eBay store (or <Link href="/accounts">add it</Link>) and press <strong>Connect</strong>.
          eBay asks you to sign in with that store&apos;s seller login and press Agree. Do this once per store (e.g. Style First and Casualking).
        </p>
      </div>
    </SettingsShell>
  );
}
