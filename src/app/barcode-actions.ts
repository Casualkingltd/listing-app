"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/users";
import { startPublish } from "@/lib/connectors";
import { db } from "@/lib/db";
import { log } from "@/lib/connectors/common";
import { onbuyAccount, planBarcodes, saveBarcodes, type BarcodePlan } from "@/lib/onbuyBarcodes";

export async function checkBarcodesAction(accountId: number, raw: string, productIds: number[]): Promise<BarcodePlan | { error: string }> {
  await requireUser();
  if (!onbuyAccount(Number(accountId))) return { error: "OnBuy account not found." };
  if (raw.length > 500_000) return { error: "This list is too long. Paste it in parts." };
  return planBarcodes(Number(accountId), raw, productIds.map(Number));
}

export async function saveBarcodesAction(accountId: number, rows: { id: number; code: string }[]): Promise<{ message: string } | { error: string }> {
  await requireUser();
  const a = onbuyAccount(Number(accountId));
  if (!a) return { error: "OnBuy account not found." };
  try {
    const r = saveBarcodes(rows);
    // A new size or colour of a product already on OnBuy is added to it now.
    const on = db().prepare(`SELECT t.account_id FROM listing_targets t JOIN accounts a ON a.id = t.account_id WHERE t.product_id = ? AND a.channel = 'onbuy' AND t.status = 'listed' AND a.connected = 1 AND a.active = 1`);
    for (const p of r.live) for (const t of on.all(p) as { account_id: number }[]) startPublish(p, t.account_id);
    log(a.id, "barcodes", `Saved ${r.saved} barcode(s); ${r.released} listing(s) have them all`);
    revalidatePath(`/accounts/${a.id}/barcodes`);
    const go = a.connected && a.active ? `${r.released} listing(s) now have every barcode and go to OnBuy by themselves in the next few minutes.` : `${r.released} listing(s) now have every barcode and go to OnBuy once this account is connected and in use.`;
    return { message: `Saved ${r.saved} barcode(s). ${r.released ? go : r.live.length ? "" : "No listing on standby has all of its barcodes yet."}${r.live.length ? ` ${r.live.length} product(s) already on OnBuy are being updated.` : ""}` };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}
