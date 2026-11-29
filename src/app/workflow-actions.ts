"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/users";
import { cancelOrder, importOrders, importTracking, moveStock } from "@/lib/orders";
import { cancelPO, createPurchaseOrder, emailPurchaseOrder, receivePO } from "@/lib/purchasing";
import { createShippingBatch, markTrackingSent } from "@/lib/shipping";
import { SETTING_KEYS, setSetting, type SettingKey } from "@/lib/settings";

const q = (o: Record<string, string | number>) =>
  "?" + new URLSearchParams(Object.entries(o).map(([k, v]) => [k, String(v)])).toString();

async function fileText(f: FormData, key: string) {
  const file = f.get(key);
  if (!file || typeof file === "string" || file.size === 0) return null;
  return await file.text();
}

export async function importOrdersAction(f: FormData) {
  const user = await requireUser();
  const text = await fileText(f, "file");
  if (!text) redirect("/orders?msg=" + encodeURIComponent("Choose a CSV file first."));
  const account = Number(f.get("account_id")) || null;
  const r = importOrders(text, account, user.id);
  let msg: string;
  if (r.missing.length) msg = `Could not find these columns in the file: ${r.missing.join(", ")}.`;
  else {
    msg = `Imported ${r.added} new orders (${r.items} items). ${r.skipped ? `${r.skipped} were already in and were skipped. ` : ""}`;
    if (r.unknownSkus.length) msg += `Unknown SKUs (not taken off stock until you add them): ${r.unknownSkus.slice(0, 15).join(", ")}${r.unknownSkus.length > 15 ? "..." : ""}`;
  }
  redirect("/orders" + q({ msg }));
}

export async function cancelOrderAction(f: FormData) {
  const user = await requireUser();
  cancelOrder(Number(f.get("id")), user.id);
  revalidatePath("/orders");
}

export async function adjustStockAction(f: FormData) {
  const user = await requireUser();
  const id = Number(f.get("id"));
  const mode = String(f.get("mode") || "add");
  const n = parseInt(String(f.get("qty") || "0"), 10);
  const location = f.get("stock_location");
  if (typeof location === "string") {
    db().prepare(`UPDATE products SET stock_location = ? WHERE id = ?`).run(location.trim() || null, id);
  }
  if (Number.isFinite(n) && n !== 0 && mode === "add") moveStock(id, n, String(f.get("reason") || "adjustment"), null, user.id);
  if (Number.isFinite(n) && mode === "set") {
    const cur = (db().prepare(`SELECT stock_qty FROM products WHERE id = ?`).get(id) as { stock_qty: number }).stock_qty;
    if (n !== cur) moveStock(id, n - cur, "stock count", null, user.id);
  }
  revalidatePath("/stock");
}

export async function createPOAction(f: FormData) {
  await requireUser();
  const supplierId = Number(f.get("supplier_id"));
  const id = createPurchaseOrder(supplierId);
  if (!id) redirect("/purchasing" + q({ msg: "Nothing to order from this supplier right now." }));
  if (f.get("send") === "1") {
    try {
      await emailPurchaseOrder(id);
    } catch {
      /* status saved on the PO */
    }
  }
  redirect(`/purchasing/${id}`);
}

export async function createAllPOsAction(f: FormData) {
  await requireUser();
  const send = f.get("send") === "1";
  const ids = (db().prepare(`SELECT id FROM suppliers`).all() as { id: number }[]).map((s) => createPurchaseOrder(s.id)).filter((x): x is number => !!x);
  let failed = 0;
  if (send) {
    for (const id of ids) {
      try {
        await emailPurchaseOrder(id);
      } catch {
        failed++;
      }
    }
  }
  redirect("/purchasing" + q({ msg: `Created ${ids.length} purchase orders${send ? `, ${ids.length - failed} emailed${failed ? `, ${failed} not sent (see below)` : ""}` : ""}.` }));
}

export async function emailPOAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  try {
    await emailPurchaseOrder(id);
  } catch {
    /* error is stored and shown on the PO page */
  }
  revalidatePath(`/purchasing/${id}`);
}

export async function receivePOAction(f: FormData) {
  const user = await requireUser();
  const id = Number(f.get("id"));
  const received: Record<number, number> = {};
  for (const [k, v] of f.entries()) {
    const m = k.match(/^recv_(\d+)$/);
    if (m) received[Number(m[1])] = parseInt(String(v), 10) || 0;
  }
  receivePO(id, received, user.id);
  revalidatePath(`/purchasing/${id}`);
}

export async function cancelPOAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  cancelPO(id);
  revalidatePath(`/purchasing/${id}`);
}

export async function createBatchAction() {
  await requireUser();
  const id = createShippingBatch(false);
  redirect("/shipping" + q({ msg: id ? `Shipping file ${id} created. Download it below and upload it to Click & Drop.` : "No new orders to ship." }));
}

export async function importTrackingAction(f: FormData) {
  await requireUser();
  const text = await fileText(f, "file");
  if (!text) redirect("/shipping?msg=" + encodeURIComponent("Choose a CSV file first."));
  const r = importTracking(text);
  const msg = r.missing.length
    ? `Could not find these columns in the file: ${r.missing.join(", ")}.`
    : `Added tracking to ${r.updated} orders.${r.notFound.length ? ` Not found: ${r.notFound.slice(0, 10).join(", ")}` : ""}`;
  redirect("/shipping" + q({ msg }));
}

export async function markTrackingSentAction(f: FormData) {
  await requireUser();
  markTrackingSent(Number(f.get("account_id")));
  revalidatePath("/shipping");
}

export async function saveSettingsAction(f: FormData) {
  await requireUser();
  for (const k of SETTING_KEYS) {
    if (k === "po_auto_send" || k === "shipping_auto") setSetting(k, f.get(k) === "on" ? "1" : "0");
    else {
      const v = f.get(k);
      if (typeof v === "string") setSetting(k as SettingKey, v.trim());
    }
  }
  redirect("/settings?saved=1");
}
