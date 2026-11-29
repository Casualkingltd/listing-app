import { notFound } from "next/navigation";
import { db, type Account } from "@/lib/db";
import { marketplaceLabel } from "@/lib/channels";
import { getAccountSettings } from "@/lib/accountSettings";
import { saveAccountSettingsAction } from "@/app/workflow-actions";
import { AccountSettingsFields } from "@/components/AccountSettingsFields";
import { SubmitButton } from "@/components/SubmitButton";

export const dynamic = "force-dynamic";

export default async function AccountSettingsPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ saved?: string }> }) {
  const id = Number((await params).id);
  const { saved } = await searchParams;
  const a = db().prepare(`SELECT * FROM accounts WHERE id = ?`).get(id) as Account | undefined;
  if (!a) notFound();
  return (
    <>
      <h1>{marketplaceLabel(a.channel)}: {a.name}</h1>
      {saved && <p className="muted">Saved.</p>}
      <p className="muted">These defaults apply to every product listed on this account. Leave a box empty to not use it. You can change any of them for a single product from that product&apos;s page.</p>
      <form action={saveAccountSettingsAction} className="card stack">
        <input type="hidden" name="id" value={a.id} />
        <AccountSettingsFields values={getAccountSettings(a.id)} />
        <div><SubmitButton pending="Saving...">Save default settings</SubmitButton></div>
      </form>
    </>
  );
}
