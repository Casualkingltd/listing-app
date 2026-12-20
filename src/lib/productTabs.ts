import { getListings, getProduct, getTargets } from "./products";
import { listVariants } from "./variants";
import { listAplus, type AplusRow } from "./aplus/store";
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
      const n = aplusNextStep(rows.find((x) => x.account_id === id), true);
      if (n.level === "todo") why.push(n.short);
    }
    if (why.length) out.aplus = `A+ ${[...new Set(why)].join(", ")}`;
  }
  return out;
}

export type NextStep = { level: "todo" | "wait" | "done" | "off"; short: string; text: string };

/** What the seller should do next with a product's A+ content on one Amazon account. */
export function aplusNextStep(r: AplusRow | undefined, ticked: boolean): NextStep {
  if (!r || !r.doc.modules.some((m) => m.headline)) {
    return ticked ? { level: "todo", short: "not made", text: "Make it: open and press Write A+ content" } : { level: "off", short: "not ticked", text: "Not ticked for this product" };
  }
  if (r.busy) return { level: "wait", short: "working", text: "Working on it now" };
  const left = unfinished(r.doc).length;
  if (left) return { level: "todo", short: "not finished", text: `Finish ${left} thing${left > 1 ? "s" : ""}, then Save all changes` };
  if (r.error) return { level: "todo", short: "last step failed", text: "The last step failed: open it to see why" };
  if (!r.amazon.key || (r.doc.brand.on && !r.brand_amazon.key)) return { level: "todo", short: "not sent to Amazon", text: "Saved: send it to Amazon for approval" };
  // Pictures redrawn since the last send are not on Amazon yet.
  const sent = r.amazon.uploads ?? {};
  if (r.doc.modules.some((m) => m.on && m.image && !sent[m.image])) return { level: "todo", short: "changed since sent", text: "Changed since it was sent: send the changes to Amazon" };
  if (r.amazon.status === "REJECTED" || r.brand_amazon.status === "REJECTED") return { level: "todo", short: "rejected by Amazon", text: "Rejected by Amazon: fix it and send again" };
  if (r.amazon.status === "APPROVED" && (!r.doc.brand.on || r.brand_amazon.status === "APPROVED")) return { level: "done", short: "approved", text: "Approved and live" };
  return { level: "wait", short: "waiting for Amazon", text: "Sent: waiting for Amazon's review" };
}
