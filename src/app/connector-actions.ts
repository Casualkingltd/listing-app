"use server";

import { redirect } from "next/navigation";
import { requireUser } from "@/lib/users";
import { db } from "@/lib/db";
import { amazonSaveSellerAuth } from "@/lib/connectors/amazon";
import { log } from "@/lib/connectors/common";
import { clickDropFetchTracking, publishAll, publishTarget, pullOrders, pushStock, pushTracking, sendBatchToClickDrop } from "@/lib/connectors";

const msgOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
const enc = encodeURIComponent;

function isRedirect(e: unknown) {
  return typeof e === "object" && e !== null && "digest" in e && String((e as { digest: unknown }).digest).startsWith("NEXT_REDIRECT");
}

export async function amazonConnectAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  const sellerId = String(f.get("seller_id") || "").trim();
  const token = String(f.get("refresh_token") || "").trim();
  if (!sellerId || !token) redirect(`/accounts/${id}?error=${enc("Enter both the Seller ID and the refresh token.")}`);
  try {
    await amazonSaveSellerAuth(id, sellerId, token);
    log(id, "connect", "Connected");
  } catch (e) {
    log(id, "connect", msgOf(e), false);
    redirect(`/accounts/${id}?error=${enc(msgOf(e))}`);
  }
  redirect(`/accounts/${id}?connected=1`);
}

export async function disconnectAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  db().prepare(`UPDATE accounts SET credentials = NULL, connected = 0 WHERE id = ?`).run(id);
  log(id, "connect", "Disconnected");
  redirect(`/accounts/${id}`);
}

export async function syncNowAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  let msg = "";
  try {
    const n = await pullOrders(id);
    const s = await pushStock(id);
    const t = await pushTracking(id);
    db().prepare(`UPDATE accounts SET last_sync = datetime('now'), sync_error = NULL WHERE id = ?`).run(id);
    msg = `Synced: ${n} new order(s), ${s} stock update(s), ${t} tracking number(s) sent.`;
  } catch (e) {
    log(id, "sync", msgOf(e), false);
    redirect(`/accounts/${id}?error=${enc(msgOf(e))}`);
  }
  redirect(`/accounts/${id}?msg=${enc(msg)}`);
}

export async function publishAllAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("product_id"));
  const r = await publishAll(id);
  const ok = r.filter((x) => x.ok).length;
  const msg = r.length ? `Listed on ${ok} of ${r.length} connected account(s).${ok < r.length ? " See the errors below." : ""}` : "None of the ticked accounts are connected yet.";
  redirect(`/products/${id}?msg=${enc(msg)}${ok < r.length || !r.length ? "&bad=1" : ""}#where`);
}

export async function publishOneAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("product_id"));
  const aid = Number(f.get("account_id"));
  let msg = "Listed.";
  let bad = "";
  try {
    await publishTarget(id, aid);
  } catch (e) {
    if (isRedirect(e)) throw e;
    msg = msgOf(e);
    bad = "&bad=1";
  }
  redirect(`/products/${id}?msg=${enc(msg)}${bad}#where`);
}

export async function sendToClickDropAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("batch_id"));
  let msg = "";
  try {
    const r = await sendBatchToClickDrop(id);
    msg = r.sent || r.failed.length ? `Sent ${r.sent} order(s) to Click & Drop. Print the labels there.${r.failed.length ? ` Failed: ${r.failed.join(" | ")}` : ""}` : "No Royal Mail orders in this batch still to send.";
  } catch (e) {
    msg = msgOf(e);
  }
  redirect(`/shipping?msg=${enc(msg)}`);
}

export async function clickDropTrackingAction() {
  await requireUser();
  let msg = "";
  try {
    const n = await clickDropFetchTracking();
    msg = n ? `Got tracking for ${n} order(s). It goes to the marketplaces on the next sync.` : "No new tracking yet. Labels need to be printed in Click & Drop first.";
  } catch (e) {
    msg = msgOf(e);
  }
  redirect(`/shipping?msg=${enc(msg)}`);
}
