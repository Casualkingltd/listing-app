"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/users";
import { cloneOrder, createBatchFor, runSimple, updateOrder, type OrderEdit } from "@/lib/orderActions";
import { clickDropConfigured, clickDropManifest } from "@/lib/connectors/clickdrop";
import { sendOrdersToClickDrop } from "@/lib/connectors";
import { db } from "@/lib/db";

export type ActionResult = { msg: string; ok: boolean; open?: string; go?: string };

const msgOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** One entry point for the Orders menu (single order or ticked orders). */
export async function orderAction(op: string, ids: number[], data: Record<string, string> = {}): Promise<ActionResult> {
  const user = await requireUser();
  ids = ids.filter((n) => Number.isInteger(n) && n > 0);
  if (!ids.length && op !== "manifest") return { msg: "Tick at least one order.", ok: false };
  try {
    let r: ActionResult;
    switch (op) {
      case "batch": {
        const b = createBatchFor(ids);
        r = { msg: b.msg, ok: !!b.batch };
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
        if (!clickDropConfigured()) return { msg: "Royal Mail Click & Drop is not connected yet: add its API key in Settings → Shipping accounts.", ok: false };
        const fresh = ids.filter((id) => (db().prepare(`SELECT status FROM orders WHERE id = ?`).get(id) as { status: string } | undefined)?.status === "new");
        if (fresh.length) createBatchFor(fresh);
        const sent = await sendOrdersToClickDrop(ids);
        const ready = (db().prepare(`SELECT COUNT(*) n FROM orders WHERE id IN (${ids.map(() => "?").join(",")}) AND clickdrop_id IS NOT NULL`).get(...ids) as { n: number }).n;
        r = {
          msg: `${sent.sent ? `Sent ${sent.sent} order(s) to Click & Drop. ` : ""}${sent.failed.length ? `Failed: ${sent.failed.join(" | ")}. ` : ""}${ready ? "Labels are opening in a new tab." : "No labels to print."}`,
          ok: !sent.failed.length,
          open: ready ? `/orders/labels?ids=${ids.join(",")}` : undefined,
        };
        break;
      }
      case "manifest": {
        if (!clickDropConfigured()) return { msg: "Royal Mail Click & Drop is not connected yet: add its API key in Settings → Shipping accounts.", ok: false };
        const m = await clickDropManifest();
        r = { msg: m.manifestNumber ? `Manifest ${m.manifestNumber} made in Click & Drop.` : "Manifest sent to Click & Drop.", ok: true };
        break;
      }
      default:
        r = { msg: runSimple(op, ids, user.id, data), ok: true };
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
  );
  revalidatePath("/", "layout");
  redirect(`/orders/${id}?msg=${encodeURIComponent("Saved.")}`);
}
