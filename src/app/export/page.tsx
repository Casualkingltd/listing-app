import Link from "next/link";
import { db } from "@/lib/db";
import { listingKeyFor, marketplaceLabel } from "@/lib/channels";
import { listingChannels } from "@/lib/prompts";
import { listAccounts } from "@/lib/products";

export const dynamic = "force-dynamic";

export default function ExportPage() {
  const counts = db()
    .prepare(`SELECT channel, status, COUNT(*) n FROM listings GROUP BY channel, status`)
    .all() as { channel: string; status: string; n: number }[];
  const count = (ch: string, st?: string) => counts.filter((c) => c.channel === ch && (!st || c.status === st)).reduce((a, c) => a + c.n, 0);
  return (
    <>
      <h1><Link href="/settings">Settings</Link> <span className="muted">/</span> Export listings</h1>
      <p className="muted">Download a spreadsheet (CSV) for any channel, to upload through that channel's bulk upload tool. Connected eBay, Etsy and Amazon accounts can also publish directly from the product page.</p>
      <table>
        <thead><tr><th>Channel</th><th>Approved</th><th>All</th><th></th></tr></thead>
        <tbody>
          {listingChannels().map((c) => (
            <tr key={c.key}>
              <td>{c.label}</td>
              <td>{count(c.key, "approved")}</td>
              <td>{count(c.key)}</td>
              <td className="row">
                <a className="button" href={`/export/${c.key}`}>Approved only</a>
                <a className="button secondary" href={`/export/${c.key}?all=1`}>Everything</a>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <h2>By account</h2>
      <p className="muted">Only the approved products you chose for that account.</p>
      <table>
        <thead><tr><th>Account</th><th>Owner</th><th></th></tr></thead>
        <tbody>
          {listAccounts(true).map((a) => (
            <tr key={a.id}>
              <td>{marketplaceLabel(a.channel)}: {a.name}</td>
              <td>{a.owner_name}</td>
              <td><a className="button" href={`/export/${listingKeyFor(a.channel)}?account=${a.id}`}>Download</a></td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
