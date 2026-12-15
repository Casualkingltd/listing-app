import Link from "next/link";
import { notFound } from "next/navigation";
import { db, type Account } from "@/lib/db";
import { getProduct, getListings } from "@/lib/products";
import { listingKeyFor, marketplaceLabel } from "@/lib/channels";
import { getAccountSettings, getTargetOverrides, listingForAccount } from "@/lib/accountSettings";
import { saveTargetOverridesAction } from "@/app/workflow-actions";
import { AccountSettingsFields } from "@/components/AccountSettingsFields";
import { SubmitButton } from "@/components/SubmitButton";

export const dynamic = "force-dynamic";

export default async function ProductAccountPage({ params }: { params: Promise<{ id: string; aid: string }> }) {
  const { id, aid } = await params;
  const p = getProduct(Number(id));
  const a = db().prepare(`SELECT * FROM accounts WHERE id = ?`).get(Number(aid)) as Account | undefined;
  if (!p || !a) notFound();
  const o = getTargetOverrides(p.id, a.id);
  const defaults = getAccountSettings(a.id);
  const l = getListings(p.id)[listingKeyFor(a.channel)];
  const preview = l ? listingForAccount({ accountId: a.id, accountChannel: a.channel, productId: p.id, sellPrice: p.sell_price, masterBrand: p.master?.brand ?? null, listing: l.parsed }) : null;
  return (
    <>
      <h1>{p.sku} on {marketplaceLabel(a.channel)}: {a.name}</h1>
      <p className="muted">Change settings for this product on this account only. Empty boxes use the <Link href={`/accounts/${a.id}`}>account defaults</Link>.</p>
      {preview && (
        <div className="card">
          <h2 style={{ marginTop: 0 }}>How it will list</h2>
          <p style={{ marginBottom: 4 }}><strong>{String(preview.listing.title)}</strong></p>
          <p className="hint" style={{ marginTop: 0 }}>
            {preview.titleSource === "account"
              ? "Title typed for this account below."
              : preview.titleSource === "varied"
                ? <>Reworded for this account, so it differs from your other {marketplaceLabel(a.channel)} accounts. Listing title: {String(l?.parsed.title ?? "")}. Turn this off in <Link href="/settings/misc#listing-defaults">Listing defaults</Link>.</>
                : "Listing title."}
          </p>
          <p>Price: {preview.extra.Price !== "" ? `£${Number(preview.extra.Price).toFixed(2)}` : "not set"} · Brand: {preview.extra.Brand || "none"} · Condition: {String(preview.listing.condition ?? preview.extra.Condition ?? "")}</p>
        </div>
      )}
      <form action={saveTargetOverridesAction} className="card stack">
        <input type="hidden" name="product_id" value={p.id} />
        <input type="hidden" name="account_id" value={a.id} />
        <div className="grid2">
          <label>Price for this account (£)<input name="price" type="number" step="0.01" defaultValue={o.price ?? ""} placeholder="Worked out from the account's price rules" /></label>
          <label>Title for this account<input name="title" defaultValue={o.title ?? ""} placeholder="Uses the channel listing title" /></label>
        </div>
        <AccountSettingsFields values={o} placeholder={defaults} channel={a.channel} />
        <div><SubmitButton pending="Saving...">Save for this product</SubmitButton></div>
      </form>
    </>
  );
}
