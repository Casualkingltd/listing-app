import Link from "next/link";
import { SettingsShell } from "@/components/SettingsShell";
import { AUDIT_LABEL, listAudit } from "@/lib/audit";
import { requireAdmin } from "@/lib/users";

export const dynamic = "force-dynamic";

const when = (s: string) => new Date(s.replace(" ", "T") + "Z").toLocaleString("en-GB", { timeZone: "Europe/London", dateStyle: "medium", timeStyle: "short" });

export default async function ActivityPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  await requireAdmin();
  const page = Math.max(1, Math.floor(Number((await searchParams).page)) || 1);
  const rows = listAudit(page);
  return (
    <SettingsShell title="Activity log" intro="Who signed in, and who opened, printed, downloaded or erased buyers' details. Kept for 13 months. Only admins can see it.">
      {rows.length ? (
        <table>
          <thead><tr><th>When</th><th>Person</th><th>What</th><th>Details</th><th>Internet address</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}><td>{when(r.at)}</td><td>{r.username ?? "ListFlow"}</td><td>{AUDIT_LABEL[r.action] ?? r.action}</td><td>{r.detail}</td><td>{r.ip}</td></tr>
            ))}
          </tbody>
        </table>
      ) : <p className="muted">Nothing here yet.</p>}
      <div className="row">
        {page > 1 && <Link className="button secondary" href={`/settings/activity?page=${page - 1}`}>Newer</Link>}
        {rows.length === 200 && <Link className="button secondary" href={`/settings/activity?page=${page + 1}`}>Older</Link>}
      </div>
    </SettingsShell>
  );
}
