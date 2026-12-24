import { db } from "./db";
import { accountSku } from "./accountSettings";
import { listVariants } from "./variants";
import { skipBacklog } from "./backlog";
import { log } from "./connectors/common";
import { ebayRemove } from "./connectors/ebay";
import { amazonRemove } from "./connectors/amazon";
import { tiktokRemove } from "./connectors/tiktok";
import { temuRemove } from "./connectors/temu";
import { onbuyRemove } from "./connectors/onbuy";
import { etsyRemove } from "./connectors/etsy";

/** A product's listing on one selling account that is (or may be) live on the marketplace. */
export type LiveListing = { productId: number; accountId: number; accountName: string; channel: string; status: string; externalId: string | null };

type TargetRow = { product_id: number; account_id: number; name: string; channel: string; status: string; external_id: string | null; offer_id: string | null; sku_prefix: string | null; publishing_at: string | null };

function targets(productIds: number[]): TargetRow[] {
  if (!productIds.length) return [];
  return db()
    .prepare(
      `SELECT t.product_id, t.account_id, a.name, a.channel, t.status, t.external_id, t.offer_id, t.sku_prefix, t.publishing_at
       FROM listing_targets t JOIN accounts a ON a.id = t.account_id
       WHERE t.product_id IN (${productIds.map(() => "?").join(",")}) AND (t.status = 'listed' OR t.external_id IS NOT NULL)
       ORDER BY a.channel, a.name`,
    )
    .all(...productIds) as TargetRow[];
}

/** Every live (or once published) listing of these products, for the delete dialog. */
export function liveListings(productIds: number[]): LiveListing[] {
  return targets(productIds).map((t) => ({ productId: t.product_id, accountId: t.account_id, accountName: t.name, channel: t.channel, status: t.status, externalId: t.external_id }));
}

/** Ends / deletes one product's listing on one account. */
async function removeOne(t: TargetRow, sku: string) {
  const kids = listVariants(t.product_id).map((k) => accountSku(k.sku, t.sku_prefix));
  const main = accountSku(sku, t.sku_prefix);
  if (t.channel === "ebay") return ebayRemove(t.account_id, main, kids);
  if (t.channel === "amazon") return amazonRemove(t.account_id, [...kids, main]);
  if (t.channel === "tiktok") {
    if (!t.external_id) throw new Error("No TikTok product number saved for this listing; delete it in TikTok Seller Center.");
    return tiktokRemove(t.account_id, t.external_id);
  }
  if (t.channel === "temu") {
    if (!t.external_id) throw new Error("No Temu product number saved for this listing; delete it in Temu Seller Center.");
    return temuRemove(t.account_id, t.external_id);
  }
  if (t.channel === "onbuy") return onbuyRemove(t.account_id, t.external_id, kids.length ? kids : [main]);
  if (t.channel === "etsy") {
    if (!t.external_id) throw new Error("No Etsy listing number saved; delete it in Etsy Shop Manager.");
    return etsyRemove(t.account_id, t.external_id);
  }
  throw new Error("This marketplace has no direct connection; delete the listing there yourself.");
}

export type DeleteResult = {
  productId: number;
  sku: string;
  channels: { accountId: number; accountName: string; channel: string; ok: boolean; message: string }[];
  /** Deleted from ListFlow (false when asked to keep it, or when a channel refused). */
  deleted: boolean;
  note?: string;
};

/**
 * Removes the products' listings from the chosen accounts, then (if asked) deletes the products from ListFlow.
 * A product whose listing a marketplace refused to remove stays in ListFlow, so it can be tried again and its
 * live listing is not left without stock control.
 */
export async function deleteProducts(productIds: number[], accountIds: number[], fromApp: boolean): Promise<DeleteResult[]> {
  const chosen = new Set(accountIds);
  const out: DeleteResult[] = [];
  for (const id of productIds) {
    const p = db().prepare(`SELECT id, sku FROM products WHERE id = ? AND parent_id IS NULL`).get(id) as { id: number; sku: string } | undefined;
    if (!p) continue;
    const res: DeleteResult = { productId: p.id, sku: p.sku, channels: [], deleted: false };
    const ts = targets([p.id]).filter((t) => chosen.has(t.account_id));
    for (const t of ts) {
      if (t.publishing_at) {
        res.channels.push({ accountId: t.account_id, accountName: t.name, channel: t.channel, ok: false, message: "Still publishing; try again in a few minutes." });
        continue;
      }
      try {
        await removeOne(t, p.sku);
        // Untick the account and keep it out of the backlog, so it is not published again by itself.
        db().prepare(`DELETE FROM listing_targets WHERE product_id = ? AND account_id = ?`).run(p.id, t.account_id);
        skipBacklog(t.account_id, [p.id]);
        log(t.account_id, "delete", `Removed listing ${p.sku}`);
        res.channels.push({ accountId: t.account_id, accountName: t.name, channel: t.channel, ok: true, message: "Listing removed" });
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        log(t.account_id, "delete", `${p.sku}: ${msg}`, false);
        res.channels.push({ accountId: t.account_id, accountName: t.name, channel: t.channel, ok: false, message: msg });
      }
    }
    if (fromApp) {
      if (res.channels.some((c) => !c.ok)) {
        res.note = "Kept in ListFlow because a marketplace did not remove its listing.";
      } else {
        const left = targets([p.id]).filter((t) => !chosen.has(t.account_id));
        db().prepare(`DELETE FROM products WHERE id = ?`).run(p.id);
        res.deleted = true;
        if (left.length) res.note = `Still live on ${left.map((t) => t.name).join(", ")}: end it there yourself, ListFlow no longer controls its stock.`;
      }
    }
    out.push(res);
  }
  return out;
}
