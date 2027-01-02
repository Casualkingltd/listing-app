import Link from "next/link";
import { SettingsShell } from "@/components/SettingsShell";
import { AUDIT_LABEL, listAudit, type AuditRow } from "@/lib/audit";
import { requireAdmin } from "@/lib/users";

export const dynamic = "force-dynamic";

const when = (s: string) => new Date(s.replace(" ", "T") + "Z").toLocaleString("en-GB", { timeZone: "Europe/London", dateStyle: "medium", timeStyle: "medium" });

const PAGES: [RegExp, string][] = [
  [/^\/orders$/, "Orders"],
  [/^\/orders\/labels$/, "Orders, print labels"],
  [/^\/orders\/csv$/, "Orders, CSV file"],
  [/^\/orders\/files(\/|$)/, "Orders files"],
  [/^\/orders\/\d+$/, "Order details"],
  [/^\/print$/, "Printing: despatch notes, packing and orders lists"],
  [/^\/shipping(\/batch\/\d+)?$/, "Despatch"],
  [/^\/settings\/data(\/|$)/, "Settings, My data"],
  [/^\/accounts/, "Selling accounts"],
  [/^\/people$/, "People"],
];
const pageName = (r: AuditRow) => {
  const name = PAGES.find(([re]) => re.test(r.page))?.[1];
  return r.page ? <>{name && <>{name}<br /></>}<span className="muted">{r.page}</span></> : r.service ? "Automatic sync" : "";
};
// The other company came to ListFlow, not ListFlow to them.
const INCOMING = ["ext_closure", "data_copied"];

/** Long lists of order numbers open with a click. */
const Text = ({ children }: { children: string }) =>
  children.length > 160 ? <details><summary>{children.slice(0, 120)}...</summary>{children}</details> : <>{children}</>;

export default async function ActivityPage({ searchParams }: { searchParams: Promise<{ page?: string; show?: string }> }) {
  await requireAdmin();
  const sp = await searchParams;
  const external = sp.show === "services";
  const page = Math.max(1, Math.floor(Number(sp.page)) || 1);
  const rows = listAudit(page, external);
  const link = (n: number) => `/settings/activity?${external ? "show=services&" : ""}page=${n}`;
  return (
    <SettingsShell title="Activity log" intro="Who signed in, who opened, printed, downloaded or erased buyers' details, and every exchange of buyers' details with a marketplace or courier. Orders are named by number: buyers' details are never written here. Kept for 13 months. Only admins can see it.">
      <div className="row" style={{ marginBottom: 12 }}>
        <Link className={external ? "button secondary" : "button"} href="/settings/activity">People</Link>
        <Link className={external ? "button" : "button secondary"} href="/settings/activity?show=services">Marketplaces and couriers</Link>
      </div>
      {rows.length ? (
        <div style={{ overflowX: "auto" }}>
          <table>
            <thead><tr><th>When</th><th>Asked by</th>{external && <th>Service</th>}<th>What</th><th>Page</th><th>Request</th><th>Result</th><th>Internet address</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>{when(r.at)}</td>
                  <td>{r.username ?? (INCOMING.includes(r.action) ? r.service : "ListFlow")}</td>
                  {external && <td>{r.service}{r.detail && <><br /><span className="muted">{r.detail}</span></>}</td>}
                  <td>{AUDIT_LABEL[r.action] ?? r.action}</td>
                  <td>{pageName(r)}</td>
                  <td><Text>{r.request || (external ? "" : r.detail)}</Text></td>
                  <td><Text>{r.result}</Text></td>
                  <td>{r.ip}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="muted">Nothing here yet.</p>}
      <div className="row">
        {page > 1 && <Link className="button secondary" href={link(page - 1)}>Newer</Link>}
        {rows.length === 200 && <Link className="button secondary" href={link(page + 1)}>Older</Link>}
      </div>
    </SettingsShell>
  );
}
