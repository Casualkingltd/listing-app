import Link from "next/link";
import { listAccounts } from "@/lib/products";
import { marketplaceLabel } from "@/lib/channels";
import { readCreds } from "@/lib/connectors/common";
import { ChannelMark, flagOf } from "@/components/Brand";

export const dynamic = "force-dynamic";

const COUNTRY: Record<string, string> = { UK: "United Kingdom", GB: "United Kingdom", DE: "Germany", FR: "France", IT: "Italy", ES: "Spain", IE: "Ireland", US: "United States" };

function details(id: number) {
  let c: Record<string, unknown> = {};
  try {
    c = readCreds(id) as Record<string, unknown>;
  } catch {}
  const str = (k: string) => (c[k] == null ? "" : String(c[k]));
  const market = (str("marketplace") || str("region") || "UK").toUpperCase();
  const exp = Number(c.refresh_expires || c.refresh_token_expire_in || 0);
  return {
    user: str("username") || str("seller_name") || str("shop_name") || str("seller_id"),
    cc: market === "UK" ? "GB" : market,
    country: COUNTRY[market] ?? market,
    expires: exp > 0 ? new Date(exp < 1e12 ? exp * 1000 : exp) : null,
  };
}

const LinkIcon = ({ off }: { off?: boolean }) => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
    <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" />
    <path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />
    {off && <path d="M4 4l16 16" />}
  </svg>
);

export default async function ChannelsPage() {
  const stores = listAccounts();
  return (
    <>
      <div className="spread">
        <h1 style={{ margin: 0 }}><Link href="/settings">Settings</Link> <span className="muted">/</span> Channels and integration</h1>
        <div className="row" style={{ gap: 8 }}>
          <Link className="button secondary" href="/settings/integrations/ebay">eBay keys</Link>
          <Link className="button secondary" href="/accounts#defaults">Default settings</Link>
          <Link className="button" href="/accounts">＋ Add a new channel</Link>
        </div>
      </div>
      <p className="muted">Every online store you sell on. Click a channel to connect it or change its settings. Couriers are under <Link href="/settings/shipping-accounts">Shipping integration</Link>.</p>
      <div className="table-scroll">
        <table className="chan-table">
          <thead><tr><th style={{ width: "24%" }}>Channel</th><th>Country</th><th>Username</th><th>Connection expires</th><th>Status</th></tr></thead>
          <tbody>
            {stores.map((a) => {
              const d = details(a.id);
              return (
                <tr key={a.id}>
                  <td>
                    <div className="chan-cell">
                      <div className="row" style={{ gap: 6, flexWrap: "nowrap" }}><ChannelMark channel={a.channel} /> <span>{flagOf(d.cc)}</span></div>
                      <Link href={`/accounts/${a.id}`}>{a.name} – {marketplaceLabel(a.channel)}</Link>
                      {a.owner_name && <span className="muted" style={{ fontSize: 13 }}>{a.owner_name}</span>}
                    </div>
                  </td>
                  <td>{d.country}</td>
                  <td>{d.user || <span className="muted">-</span>}</td>
                  <td>{d.expires ? <>★ {d.expires.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}</> : <span className="muted">N/A</span>}</td>
                  <td>
                    {!a.active ? (
                      <span className="conn paused"><LinkIcon off /> Paused</span>
                    ) : a.connected ? (
                      <span className="conn on" title={a.sync_error ?? undefined}><LinkIcon /> Connected{a.sync_error ? " (problem)" : ""}</span>
                    ) : (
                      <Link href={`/accounts/${a.id}`} className="conn off"><LinkIcon off /> Not connected</Link>
                    )}
                  </td>
                </tr>
              );
            })}
            <tr>
              <td>
                <div className="chan-cell">
                  <ChannelMark channel="manual" />
                  <Link href="/orders">Manual orders and file import</Link>
                </div>
              </td>
              <td></td><td></td><td></td>
              <td><span className="conn on"><LinkIcon /> Connected</span></td>
            </tr>
          </tbody>
        </table>
      </div>
    </>
  );
}
