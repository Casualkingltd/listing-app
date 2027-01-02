"use server";

import { redirect } from "next/navigation";
import { requireAdmin, requireUser } from "@/lib/users";
import { db } from "@/lib/db";
import { amazonSaveSellerAuth } from "@/lib/connectors/amazon";
import { temuSaveKeys } from "@/lib/connectors/temu";
import { onbuySaveKeys } from "@/lib/connectors/onbuy";
import { etsySaveKeys } from "@/lib/connectors/etsy";
import { log } from "@/lib/connectors/common";
import { approveSkus } from "@/lib/skus";
import { ensureTitleVariants } from "@/lib/titleVariants";
import { listingKeyFor } from "@/lib/channels";
import { checkAmazonListing, clickDropFetchTracking, startPublish, startPublishAll, pullDispatched, pullOrders, pushStock, pushTracking, sendBatchToClickDrop } from "@/lib/connectors";

const msgOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
const enc = encodeURIComponent;

function isRedirect(e: unknown) {
  return typeof e === "object" && e !== null && "digest" in e && String((e as { digest: unknown }).digest).startsWith("NEXT_REDIRECT");
}

export async function amazonConnectAction(f: FormData) {
  await requireAdmin();
  const id = Number(f.get("id"));
  const sellerId = String(f.get("seller_id") || "").trim();
  const token = String(f.get("refresh_token") || "").trim();
  if (!sellerId || !token) redirect(`/accounts/${id}?error=${enc("Enter both the Seller ID and the refresh token.")}`);
  try {
    await amazonSaveSellerAuth(id, sellerId, token, {
      marketplace: String(f.get("marketplace") || "UK"),
      lwaId: String(f.get("lwa_id") || ""),
      lwaSecret: String(f.get("lwa_secret") || ""),
    });
    log(id, "connect", "Connected");
  } catch (e) {
    let m = msgOf(e);
    if (/invalid.?grant/i.test(m)) m = "Amazon did not accept this refresh token. In Seller Central press Authorise again, copy the new token in full, and check it belongs to this account's app keys.";
    if (/invalid.?client/i.test(m)) m = "Amazon did not accept the LWA client ID or secret. Copy them again from Developer Central (View, next to LWA credentials).";
    log(id, "connect", m, false);
    redirect(`/accounts/${id}?error=${enc(m)}`);
  }
  redirect(`/accounts/${id}?connected=1`);
}

export async function temuConnectAction(f: FormData) {
  await requireAdmin();
  const id = Number(f.get("id"));
  const a = db().prepare(`SELECT channel FROM accounts WHERE id = ?`).get(id) as { channel: string } | undefined;
  if (a?.channel !== "temu") redirect("/accounts");
  let note = "";
  try {
    note = await temuSaveKeys(id, { app_key: String(f.get("app_key") || ""), app_secret: String(f.get("app_secret") || ""), access_token: String(f.get("access_token") || "") });
    log(id, "connect", note || "Connected");
  } catch (e) {
    log(id, "connect", msgOf(e), false);
    redirect(`/accounts/${id}?error=${enc(msgOf(e))}`);
  }
  redirect(`/accounts/${id}?${note ? `msg=${enc(note)}` : "connected=1"}`);
}

export async function onbuyConnectAction(f: FormData) {
  await requireAdmin();
  const id = Number(f.get("id"));
  const a = db().prepare(`SELECT channel FROM accounts WHERE id = ?`).get(id) as { channel: string } | undefined;
  if (a?.channel !== "onbuy") redirect("/accounts");
  try {
    await onbuySaveKeys(id, { consumer_key: String(f.get("consumer_key") || ""), secret_key: String(f.get("secret_key") || "") });
    log(id, "connect", "Connected");
  } catch (e) {
    log(id, "connect", msgOf(e), false);
    redirect(`/accounts/${id}?error=${enc(msgOf(e))}`);
  }
  redirect(`/accounts/${id}?connected=1`);
}

export async function etsyKeysAction(f: FormData) {
  await requireAdmin();
  const id = Number(f.get("id"));
  const a = db().prepare(`SELECT channel FROM accounts WHERE id = ?`).get(id) as { channel: string } | undefined;
  if (a?.channel !== "etsy") redirect("/accounts");
  try {
    await etsySaveKeys(id, { api_key: String(f.get("api_key") || ""), api_secret: String(f.get("api_secret") || "") });
    log(id, "connect", "Etsy app keys saved and accepted");
  } catch (e) {
    log(id, "connect", msgOf(e), false);
    redirect(`/accounts/${id}?error=${enc(msgOf(e))}`);
  }
  const live = (db().prepare(`SELECT connected FROM accounts WHERE id = ?`).get(id) as { connected: number }).connected;
  redirect(`/accounts/${id}?msg=${enc(live ? "Etsy accepted the keys." : "Etsy accepted the keys. Now press Connect to Etsy.")}`);
}

export async function disconnectAction(f: FormData) {
  await requireAdmin();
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
    const m = await pullDispatched(id);
    const s = await pushStock(id);
    const t = await pushTracking(id);
    db().prepare(`UPDATE accounts SET last_sync = datetime('now'), sync_error = NULL WHERE id = ?`).run(id);
    msg = `Synced: ${n} new order(s), ${m.sent ? `${m.sent} already dispatched there, ` : ""}${m.cancelled ? `${m.cancelled} cancelled there, ` : ""}${s} stock update(s), ${t} tracking number(s) sent.`;
  } catch (e) {
    log(id, "sync", msgOf(e), false);
    redirect(`/accounts/${id}?error=${enc(msgOf(e))}`);
  }
  redirect(`/accounts/${id}?msg=${enc(msg)}`);
}

export async function publishAllAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("product_id"));
  const n = startPublishAll(id);
  const waiting = (db().prepare(`SELECT COUNT(*) AS n FROM listing_targets t JOIN accounts a ON a.id = t.account_id WHERE t.product_id = ? AND t.queued = 1 AND (t.status IS NULL OR t.status != 'listed') AND (a.connected = 0 OR a.active = 0)`).get(id) as { n: number }).n;
  const wait = waiting ? ` ${waiting} account(s) are not live yet: it will be listed there by itself when they go live.` : "";
  const msg = n
    ? `Publishing to ${n} account(s), one after another. Products with many variations take a few minutes; this page updates by itself.${wait}`
    : waiting ? `None of the ticked accounts are live yet. It will be listed on all ${waiting} by itself when they go live.` : "None of the ticked accounts are live yet, or they are already publishing.";
  redirect(`/products/${id}?msg=${enc(msg)}${!n && !waiting ? "&bad=1" : ""}#where`);
}

/**
 * The one button on the product page: approves the SKUs and every channel listing as they stand now,
 * then publishes to every ticked, live account (the same as List on the ticked accounts).
 */
export async function approveAndPublishAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("product_id"));
  const p = db().prepare(`SELECT sku, sku_ok FROM products WHERE id = ?`).get(id) as { sku: string; sku_ok: number } | undefined;
  if (!p) redirect("/products");
  try {
    if (p.sku_ok === 0) approveSkus(id, p.sku, {});
  } catch (e) {
    redirect(`/products/${id}?skumsg=${enc(e instanceof Error ? e.message : String(e))}&bad=1#skus`);
  }
  db().prepare(`UPDATE listings SET status = 'approved', updated_at = datetime('now') WHERE product_id = ? AND status != 'approved'`).run(id);
  // Per-account titles are made here when missing; a failure only means the plain title is used.
  await ensureTitleVariants(id).catch(() => {});
  return publishAllAction(f);
}

/** Approves the SKUs and every channel's listing for this product as they read now, without publishing anything. */
export async function approveAllListingsAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("product_id"));
  const p = db().prepare(`SELECT sku, sku_ok FROM products WHERE id = ?`).get(id) as { sku: string; sku_ok: number } | undefined;
  if (!p) redirect("/products");
  try {
    if (p.sku_ok === 0) approveSkus(id, p.sku, {});
  } catch (e) {
    redirect(`/products/${id}?skumsg=${enc(`The SKUs could not be approved: ${msgOf(e)} Fix them here, then press Approve all channels again.`)}&bad=1#skus`);
  }
  const n = db().prepare(`UPDATE listings SET status = 'approved', updated_at = datetime('now') WHERE product_id = ? AND status != 'approved'`).run(id).changes;
  if (n) await ensureTitleVariants(id).catch(() => {});
  redirect(`/products/${id}?skumsg=${enc(n ? `SKUs and ${n} channel listing(s) approved. Nothing is published until you press Publish below.` : "The SKUs and every channel are already approved.")}#preview`);
}

/** Sends the current prices (and the rest of the listing) to every account this product is live on. */
export async function updateLiveListingsAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("product_id"));
  const live = db()
    .prepare(`SELECT t.account_id FROM listing_targets t JOIN accounts a ON a.id = t.account_id WHERE t.product_id = ? AND t.status = 'listed' AND a.connected = 1 AND a.active = 1`)
    .all(id) as { account_id: number }[];
  const n = live.filter((r) => startPublish(id, r.account_id)).length;
  redirect(`/products/${id}?msg=${enc(n ? `Updating ${n} live listing(s) with the new prices. This page updates by itself.` : "Those listings are already being updated.")}#where`);
}

export async function publishOneAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("product_id"));
  const aid = Number(f.get("account_id"));
  // Pressing Publish approves this product's SKUs and this marketplace's listing as they are now.
  const p = db().prepare(`SELECT sku, sku_ok FROM products WHERE id = ?`).get(id) as { sku: string; sku_ok: number } | undefined;
  if (!p) redirect("/products");
  try {
    if (p.sku_ok === 0) approveSkus(id, p.sku, {});
  } catch (e) {
    redirect(`/products/${id}?skumsg=${enc(`The SKUs could not be approved: ${msgOf(e)} Fix them here, then press Publish again.`)}&bad=1#skus`);
  }
  const acc = db().prepare(`SELECT channel FROM accounts WHERE id = ?`).get(aid) as { channel: string } | undefined;
  if (acc) {
    const key = listingKeyFor(acc.channel);
    const r = db().prepare(`UPDATE listings SET status = 'approved', updated_at = datetime('now') WHERE product_id = ? AND channel = ? AND status != 'approved'`).run(id, key);
    if (r.changes) await ensureTitleVariants(id, key).catch(() => {});
  }
  const started = startPublish(id, aid);
  redirect(`/products/${id}?msg=${enc(started ? "Publishing... products with many variations take a few minutes; this page updates by itself." : "Already publishing to this account.")}#where`);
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

/** Forgets the Amazon details filled for a product, so the next Publish works them out again. */
export async function clearAmazonDetailsAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("product_id"));
  db().prepare(`UPDATE products SET amazon_attrs = NULL WHERE id = ?`).run(id);
  redirect(`/products/${id}?msg=${enc("Amazon details cleared. They are filled again on the next Publish.")}#where`);
}

/** Product page: what Amazon shows now for this listing and its variations. */
export async function checkAmazonAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("product_id"));
  const aid = Number(f.get("account_id"));
  let msg: string;
  let bad = "";
  try {
    msg = await checkAmazonListing(id, aid);
    if (/Problems|Not on Amazon|Not linked|ERROR/i.test(msg)) bad = "&bad=1";
  } catch (e) {
    if (isRedirect(e)) throw e;
    msg = `Could not check on Amazon: ${msgOf(e)}`;
    bad = "&bad=1";
  }
  redirect(`/products/${id}?msg=${enc(msg.slice(0, 1800))}${bad}#where`);
}
