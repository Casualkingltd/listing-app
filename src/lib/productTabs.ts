import type { AplusRow } from "./aplus/store";
import { unfinished } from "./aplus/design";

export type NextStep = { level: "todo" | "wait" | "done" | "off"; short: string; text: string };

/** What the seller should do next with a product's A+ content on one Amazon account. */
export function aplusNextStep(r: AplusRow | undefined, ticked: boolean): NextStep {
  if (!r || !r.doc.modules.some((m) => m.headline)) {
    return ticked ? { level: "todo", short: "not made", text: "Make it: open and press Write A+ content" } : { level: "off", short: "not ticked", text: "Not ticked for this product" };
  }
  if (r.busy) return { level: "wait", short: "working", text: "Working on it now" };
  const left = unfinished(r.doc).length;
  if (left) return { level: "todo", short: "not finished", text: `Finish ${left} thing${left > 1 ? "s" : ""}, then Save all changes` };
  const rt = r.amazon.retry ?? r.brand_amazon.retry;
  if (rt) return { level: "wait", short: "waiting for Amazon's catalog", text: `Waiting for Amazon's catalog to know the new ASINs: ListFlow sends it again by itself every hour` };
  if (r.error) return { level: "todo", short: "last step failed", text: "The last step failed: open it to see why" };
  if (!r.amazon.key || (r.doc.brand.on && !r.brand_amazon.key)) return { level: "todo", short: "not sent to Amazon", text: "Saved: send it to Amazon for approval" };
  // Pictures redrawn since the last send are not on Amazon yet.
  const sent = r.amazon.uploads ?? {};
  if (r.doc.modules.some((m) => m.on && m.image && !sent[m.image])) return { level: "todo", short: "changed since sent", text: "Changed since it was sent: send the changes to Amazon" };
  if (r.amazon.status === "REJECTED" || r.brand_amazon.status === "REJECTED") return { level: "todo", short: "rejected by Amazon", text: "Rejected by Amazon: fix it and send again" };
  if (r.amazon.status === "APPROVED" && (!r.doc.brand.on || r.brand_amazon.status === "APPROVED")) return { level: "done", short: "approved", text: "Approved and live" };
  return { level: "wait", short: "waiting for Amazon", text: "Sent: waiting for Amazon's review" };
}
