import { getListings, getProduct, getTargets } from "./products";
import { listVariants } from "./variants";
import { listAplus } from "./aplus/store";
import { unfinished } from "./aplus/design";
import { db } from "./db";

export type TabKey = "listing" | "details" | "photos" | "variations" | "aplus" | "profit";

/** Why each product tab is not complete yet (missing key = complete), for the tab row on every product page. */
export function productTabTodo(productId: number): Partial<Record<TabKey, string>> {
  const p = getProduct(productId);
  if (!p) return {};
  const out: Partial<Record<TabKey, string>> = {};

  const listings = Object.values(getListings(p.id));
  const approved = listings.filter((l) => l.status === "approved").length;
  if (p.sku_ok === 0) out.listing = "SKUs not approved yet";
  else if (!listings.length) out.listing = "No listings written yet";
  else if (approved < listings.length) out.listing = `${approved} of ${listings.length} listings approved`;

  if (p.cost_price == null || p.sell_price == null) out.details = p.cost_price == null ? "Cost price missing" : "Selling price missing";
  if (!p.images.length) out.photos = "No photos yet";

  const variants = listVariants(p.id);
  const noCost = variants.filter((v) => v.cost_price == null && p.cost_price == null).length;
  if (noCost) out.variations = `${noCost} variation(s) without a cost`;

  // A+ content: every ticked Amazon account should have it made, finished and sent.
  const targets = getTargets(p.id);
  const amazonIds = (db().prepare(`SELECT id FROM accounts WHERE channel = 'amazon' AND active = 1`).all() as { id: number }[]).map((a) => a.id).filter((id) => targets[id]);
  if (amazonIds.length) {
    const rows = listAplus(p.id);
    const why: string[] = [];
    for (const id of amazonIds) {
      const r = rows.find((x) => x.account_id === id);
      if (!r || !r.doc.modules.some((m) => m.headline)) why.push("not made");
      else if (unfinished(r.doc).length) why.push("not finished");
      else if (!r.amazon.key) why.push("not sent to Amazon");
      else if (r.amazon.status === "REJECTED") why.push("rejected by Amazon");
    }
    if (why.length) out.aplus = `A+ ${[...new Set(why)].join(", ")}`;
  }
  return out;
}
