"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/users";
import { cloneOrder, createBatchFor, runSimple, updateOrder, type OrderEdit } from "@/lib/orderActions";
import { clickDropConfigured, clickDropManifest } from "@/lib/connectors/clickdrop";
import { evriLabel } from "@/lib/connectors/evri";
import { evriApiAccounts, shippingAccountForOrder } from "@/lib/shippingAccounts";
import { sendOrdersToClickDrop } from "@/lib/connectors";
import { db } from "@/lib/db";
import { stepUndo, withUndo } from "@/lib/undo";
import { audit } from "@/lib/audit";
import { canSeeBuyers } from "@/lib/buyerData";
import { orderNo } from "@/lib/orderNo";
import { ORDER_PRINT_COOKIE, readOrderView, writeOrderView } from "@/lib/orderPrintView";

const UNDO_LABEL: Record<string, string> = {
  postage: "Apply postage", service: "Set shipping service", batch: "Create batch", despatched: "Mark as dispatched",
  despatched_other: "Mark as dispatched with tracking", group: "Move to group", tag: "Add tag", untag: "Remove tags",
  cancel: "Cancel order", delete: "Delete", restore: "Restore", archive: "Archive", unarchive: "Move out of Archived", reset: "Reset status",
};
const undoLabel = (op: string, ids: number[]) => `${UNDO_LABEL[op] ?? op} (${ids.length === 1 ? "1 order" : `${ids.length} orders`})`;

export type ActionResult = { msg: string; ok: boolean; open?: string; go?: string; undo?: boolean };

const msgOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** One entry point for the Orders menu (single order or ticked orders). */
export async function orderAction(op: string, ids: number[], data: Record<string, string> = {}): Promise<ActionResult> {
  const user = await requireUser();
  ids = ids.filter((n) => Number.isInteger(n) && n > 0);
  if (op !== "restore" && ids.length) {
    // Nothing is posted, sent or changed for a deleted order: restore it first.
    const gone = new Set((db().prepare(`SELECT id FROM orders WHERE status = 'deleted' AND id IN (SELECT value FROM json_each(?))`).all(JSON.stringify(ids)) as { id: number }[]).map((r) => r.id));
    ids = ids.filter((id) => !gone.has(id));
    if (!ids.length && op !== "manifest") return { msg: "Deleted orders can only be restored.", ok: false };
  }
  if (!ids.length && op !== "manifest") return { msg: "Tick at least one order.", ok: false };
  try {
    let r: ActionResult;
    const evriFailed: string[] = [];
    switch (op) {
      case "batch": {
        const b = withUndo(user.id, undoLabel(op, ids), ids, () => createBatchFor(ids));
        r = { msg: b.msg, ok: !!b.batch, undo: !!b.batch };
        break;
      }
      case "clone": {
        const made = ids.map((id) => cloneOrder(id, user.id)).filter(Boolean) as { id: number; ref: string }[];
        r = { msg: `Made ${made.length} copy/copies: ${made.map((m) => m.ref).join(", ")}.`, ok: true, go: made.length === 1 ? `/orders/${made[0].id}?msg=${encodeURIComponent(`Copy ${made[0].ref} made. Change anything you need and save.`)}` : undefined };
        break;
      }
      case "notes":
        r = { msg: "Despatch notes opened in a new tab.", ok: true, open: `/print?type=packing&ids=${ids.join(",")}` };
        break;
      case "labels": {
        // Orders whose shipping account is a connected Evri account are booked with Evri;
        // the rest go to Royal Mail Click & Drop when it is connected.
        const evri: number[] = [];
        const rest: number[] = [];
        for (const id of ids) {
          const acct = shippingAccountForOrder(id);
          const already = (db().prepare(`SELECT label_file FROM orders WHERE id = ?`).get(id) as { label_file: string | null } | undefined)?.label_file;
          if (already) evri.push(id);
          else if (acct && acct.courier === "evri" && acct.mode === "api") {
            try {
              await evriLabel(acct, id);
              evri.push(id);
            } catch (e) {
              rest.push(-id);
              evriFailed.push(`${(db().prepare(`SELECT order_ref FROM orders WHERE id = ?`).get(id) as { order_ref: string }).order_ref}: ${e instanceof Error ? e.message : String(e)}`);
            }
          } else rest.push(id);
        }
        // Royal Mail orders go to Click & Drop when it is connected. Every other order
        // (a courier with no API connected yet) goes into a shipping file batch, so it
        // still moves to "Labels created" and its courier file is on the Despatch page.
        const cdOn = clickDropConfigured();
        const toCd: number[] = [];
        const toFile: number[] = [];
        for (const id of rest.filter((n) => n > 0)) {
          const acct = shippingAccountForOrder(id);
          const courier = (db().prepare(`SELECT c.name FROM orders o LEFT JOIN couriers c ON c.id = o.courier_id WHERE o.id = ?`).get(id) as { name: string | null } | undefined)?.name ?? "";
          if (cdOn && (acct?.courier === "royalmail" || /royal\s*mail/i.test(courier))) toCd.push(id);
          else toFile.push(id);
        }
        let cdMsg = "";
        let cdOk = true;
        if (toFile.length) {
          const fresh = toFile.filter((id) => (db().prepare(`SELECT status FROM orders WHERE id = ?`).get(id) as { status: string } | undefined)?.status === "new");
          if (fresh.length) {
            const b = createBatchFor(fresh);
            if (b.batch) cdMsg += `${fresh.length} order(s) moved to Labels created in shipping file batch ${b.batch}: download the courier file on the Despatch page${evriApiAccounts().length ? "" : " (connect Evri in Settings → Shipping integration to get labels here instead)"}. `;
          } else cdMsg += `${toFile.length} order(s) are already in a shipping file on the Despatch page. `;
        }
        if (toCd.length) {
          {
            const fresh = toCd.filter((id) => (db().prepare(`SELECT status FROM orders WHERE id = ?`).get(id) as { status: string } | undefined)?.status === "new");
            if (fresh.length) createBatchFor(fresh);
            const sent = await sendOrdersToClickDrop(toCd);
            cdMsg = `${sent.sent ? `Sent ${sent.sent} order(s) to Click & Drop. ` : ""}${sent.failed.length ? `Failed: ${sent.failed.join(" | ")}. ` : ""}`;
            cdOk = !sent.failed.length;
          }
        }
        const ready = (db().prepare(`SELECT COUNT(*) n FROM orders WHERE id IN (${ids.map(() => "?").join(",")}) AND (clickdrop_id IS NOT NULL OR label_file IS NOT NULL)`).get(...ids) as { n: number }).n;
        r = {
          msg: `${evri.length ? `Evri labels ready for ${evri.length} order(s). ` : ""}${evriFailed.length ? `Evri failed: ${evriFailed.join(" | ")}. ` : ""}${cdMsg}${ready ? "Labels are opening in a new tab." : toFile.length ? "" : "No labels to print."}`,
          ok: cdOk && !evriFailed.length,
          open: ready ? `/orders/labels?ids=${ids.join(",")}` : undefined,
        };
        break;
      }
      case "manifest": {
        if (!clickDropConfigured()) return { msg: "Royal Mail Click & Drop is not connected yet: add its API key in Settings → Shipping integration. Evri parcels need no manifest.", ok: false };
        const m = await clickDropManifest();
        r = { msg: m.manifestNumber ? `Manifest ${m.manifestNumber} made in Click & Drop.` : "Manifest sent to Click & Drop.", ok: true };
        break;
      }
      default:
        r = { msg: UNDO_LABEL[op] ? withUndo(user.id, undoLabel(op, ids), ids, () => runSimple(op, ids, user.id, data)) : runSimple(op, ids, user.id, data), ok: true };
        if (UNDO_LABEL[op]) r.undo = true;
    }
    revalidatePath("/", "layout");
    return r;
  } catch (e) {
    revalidatePath("/", "layout");
    return { msg: msgOf(e), ok: false };
  }
}

const num = (v: FormDataEntryValue | null) => {
  const n = Number(String(v ?? "").replace(/[^0-9.\-]/g, ""));
  return String(v ?? "").trim() !== "" && Number.isFinite(n) ? n : null;
};

export async function saveOrderAction(f: FormData) {
  const user = await requireUser();
  const id = Number(f.get("id"));
  const s = (k: string) => String(f.get(k) ?? "").trim();
  const ids = f.getAll("item_id").map((v) => Number(v) || undefined);
  const skus = f.getAll("item_sku").map(String);
  const titles = f.getAll("item_title").map(String);
  const qtys = f.getAll("item_qty").map((v) => Number(v));
  const prices = f.getAll("item_price");
  const remove = new Set(f.getAll("item_remove").map(Number));
  const items: OrderEdit["items"] = skus
    .map((sku, i) => ({ id: ids[i], sku: sku.trim(), title: titles[i]?.trim() ?? "", qty: qtys[i] || 1, price: num(prices[i] ?? null) }))
    .filter((i) => (i.sku || i.title) && !(i.id && remove.has(i.id)));
  updateOrder(
    id,
    {
      buyer_name: s("buyer_name"), address1: s("address1"), address2: s("address2"), address3: s("address3"), city: s("city"), county: s("county"),
      postcode: s("postcode"), country: s("country"), phone: s("phone"), email: s("email"), total: num(f.get("total")), courier_id: Number(f.get("courier_id")) || null, items,
    },
    user.id,
    canSeeBuyers(user),
  );
  await audit("order_edited", user, orderNo(id), { request: `Save changes to order ${orderNo(id)}`, result: "Saved" });
  revalidatePath("/", "layout");
  redirect(`/orders/${id}?msg=${encodeURIComponent("Saved.")}`);
}

/** Refresh on the Orders page: pulls new orders from every connected selling account. */
export async function refreshOrdersAction(): Promise<{ msg: string; ok: boolean }> {
  await requireUser();
  const { pullDispatched, pullOrders } = await import("@/lib/connectors");
  const accts = db().prepare(`SELECT id, name FROM accounts WHERE connected = 1 AND credentials IS NOT NULL`).all() as { id: number; name: string }[];
  let added = 0;
  let marked = 0;
  let cancelled = 0;
  const failed: string[] = [];
  for (const a of accts) {
    try {
      added += await pullOrders(a.id, true);
      const done = await pullDispatched(a.id);
      marked += done.sent;
      cancelled += done.cancelled;
      db().prepare(`UPDATE accounts SET last_sync = datetime('now'), sync_error = NULL WHERE id = ?`).run(a.id);
    } catch (e) {
      failed.push(`${a.name}: ${msgOf(e)}`);
    }
  }
  revalidatePath("/", "layout");
  if (!accts.length) return { msg: "List refreshed. No selling accounts are connected yet, so no new orders were fetched.", ok: true };
  return {
    msg: `Checked ${accts.length} account(s): ${added} new order(s).${marked ? ` ${marked} already dispatched on your shops, now marked as dispatched here.` : ""}${cancelled ? ` ${cancelled} cancelled on your shops, now cancelled here.` : ""}${failed.length ? ` Failed: ${failed.join(" | ")}` : ""}`,
    ok: !failed.length,
  };
}

/** Undo or Redo the last order action (buttons and Ctrl+Z / Ctrl+Y on the Orders page). */
export async function undoAction(dir: "undo" | "redo"): Promise<ActionResult> {
  const user = await requireUser();
  const r = stepUndo(user.id, dir === "redo" ? "redo" : "undo");
  revalidatePath("/", "layout");
  return r;
}

/** Saves how this browser prints the orders list and fills its CSV file. */
export async function orderPrintViewAction(f: FormData) {
  await requireUser();
  const text = (k: string) => String(f.get(k) ?? "");
  const view = readOrderView(new URLSearchParams({ by: text("by"), sort: text("sort"), show: f.getAll("show").join(","), newpage: text("newpage"), rows: text("rows") }).toString());
  (await cookies()).set(ORDER_PRINT_COOKIE, writeOrderView(view), { path: "/", maxAge: 365 * 24 * 3600, httpOnly: true, sameSite: "lax" });
  const back = text("back");
  redirect(back.startsWith("/print?") ? back : "/print?type=orders");
}
