"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/users";
import { previewBulkCost, saveBulkCost, type BulkCostInput, type BulkCostPreview } from "@/lib/bulkCost";

const clean = (o: BulkCostInput): BulkCostInput => ({
  ids: (Array.isArray(o.ids) ? o.ids : []).map(Number).filter((n) => Number.isInteger(n) && n > 0),
  cost: String(o.cost ?? "").trim(),
  onlyMissing: !!o.onlyMissing,
});
const problem = (e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : String(e) });

/** Stock page: what one cost price on the ticked SKUs would change. Nothing is saved. */
export async function previewBulkCostAction(o: BulkCostInput): Promise<{ ok: true; preview: BulkCostPreview } | { ok: false; error: string }> {
  await requireUser();
  try {
    return { ok: true, preview: previewBulkCost(clean(o)) };
  } catch (e) {
    return problem(e);
  }
}

export async function saveBulkCostAction(o: BulkCostInput): Promise<{ ok: true; saved: number } | { ok: false; error: string }> {
  await requireUser();
  try {
    const saved = saveBulkCost(clean(o));
    revalidatePath("/", "layout");
    return { ok: true, saved };
  } catch (e) {
    return problem(e);
  }
}
