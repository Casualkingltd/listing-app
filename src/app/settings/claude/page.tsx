import Link from "next/link";
import { SettingsShell } from "@/components/SettingsShell";
import { SubmitButton } from "@/components/SubmitButton";
import { claudeShops, listImports } from "@/lib/claudeImport";
import { claudeKeyInfo } from "@/lib/claudeKey";
import { marketplaceLabel } from "@/lib/channels";
import { requireAdmin } from "@/lib/users";
import { removeClaudeKeyAction, setClaudePublishAction } from "./actions";
import { NewKey } from "./NewKey";

export const dynamic = "force-dynamic";

const day = (iso: string) => new Date(iso).toLocaleString("en-GB", { timeZone: "Europe/London", dateStyle: "medium", timeStyle: "short" });
const STATE: Record<string, string> = { working: "Being written", ready: "Draft", failed: "Not finished" };

export default async function ClaudePage({ searchParams }: { searchParams: Promise<{ saved?: string }> }) {
  await requireAdmin();
  const sp = await searchParams;
  const k = claudeKeyInfo();
  const shops = claudeShops();
  const products = listImports().reverse().slice(0, 100);
  return (
    <SettingsShell title="Claude" saved={!!sp.saved} intro="Lets Claude add products from your folders as drafts, check them, and publish them when you say so.">
      <section className="card stack">
        <h2 style={{ margin: 0 }}>Key</h2>
        <p style={{ margin: 0 }}>
          {k ? <><span className="badge listed">Key in use (••••{k.tail})</span> made {day(k.madeAt)}, {k.usedAt ? `last used ${day(k.usedAt)}` : "not used yet"}</> : <span className="badge">No key</span>}
        </p>
        <p className="hint" style={{ margin: 0 }}>The key opens this one job only. It cannot see orders, buyers&apos; details, your settings or your shop logins.</p>
        <NewKey replaces={!!k} />
        {k && <form action={removeClaudeKeyAction}><SubmitButton className="secondary" pending="Removing...">Remove key</SubmitButton></form>}
      </section>
      {k && (
        <form action={setClaudePublishAction} className="card stack">
          <h2 style={{ margin: 0 }}>What Claude may do</h2>
          <label className="inline" style={{ justifyContent: "flex-start" }}><input type="radio" style={{ width: "auto", flex: "none" }} name="publish" value="0" defaultChecked={!k.publish} /> Add drafts only</label>
          <label className="inline" style={{ justifyContent: "flex-start" }}><input type="radio" style={{ width: "auto", flex: "none" }} name="publish" value="1" defaultChecked={k.publish} /> Add drafts, and publish when I say so</label>
          <span className="hint">
            Start with drafts only until you are happy with the first products. A new key always starts with drafts only. It publishes to {shops.length ? shops.map((a) => `${marketplaceLabel(a.channel)}: ${a.name}`).join(", ") : "your connected shops"}, never to Etsy.
          </span>
          <div><SubmitButton pending="Saving...">Save</SubmitButton></div>
        </form>
      )}
      {products.length > 0 && (
        <section className="card">
          <h2 style={{ marginTop: 0 }}>Added by Claude</h2>
          <div style={{ overflowX: "auto" }}>
            <table>
              <thead><tr><th>Folder</th><th>Product</th><th>State</th><th>To check</th></tr></thead>
              <tbody>
                {products.map((p) => {
                  const live = p.shops.filter((s) => s.state === "live").length;
                  return (
                    <tr key={p.id}>
                      <td>{p.ref}</td>
                      <td>{p.listflow_page ? <Link href={p.listflow_page}>{p.title ?? p.sku}</Link> : p.title ?? ""}</td>
                      <td>{live ? `Live on ${live} of ${p.shops.length}` : STATE[p.state]}{p.error && <div className="hint">{p.error}</div>}</td>
                      <td>{p.stops ? `${p.stops} to put right` : p.asks ? `${p.asks} to look at` : ""}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </SettingsShell>
  );
}
