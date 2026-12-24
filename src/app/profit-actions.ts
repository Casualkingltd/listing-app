"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/users";
import { db } from "@/lib/db";
import { FEE_KEYS, POSTAGE_KEYS, ROYAL_MAIL_KEYS, savePostageCosts, type PostageKey, type RoyalMailKey } from "@/lib/profit";
import { markBacklogUploaded, prepareBacklog, publishBacklog, setAccountCategories, skipBacklog, unskipBacklog } from "@/lib/backlog";
import { isConnectable } from "@/lib/connectors";

const money = (v: FormDataEntryValue | null) => {
  const t = String(v ?? "").replace(/[^0-9.]/g, "");
  return t === "" ? null : Math.round(Number(t) * 100) / 100;
};

/** Sets a product's cost price. Past sales with no cost recorded take it too, so daily profit fills in. */
function setCost(productId: number, cost: number | null) {
  const d = db();
  d.prepare(`UPDATE products SET cost_price = ?, updated_at = datetime('now') WHERE id = ?`).run(cost, productId);
  if (cost == null) return;
  d.prepare(
    `UPDATE order_items SET unit_cost = ? WHERE unit_cost IS NULL AND (product_id = ? OR product_id IN (SELECT id FROM products WHERE parent_id = ? AND cost_price IS NULL))`,
  ).run(cost, productId, productId);
}

export async function saveCostAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  setCost(id, money(f.get("cost_price")));
  revalidatePath("/", "layout");
  const back = String(f.get("back") || "");
  redirect(back.startsWith("/") ? back : `/products/${id}#profit`);
}

/** Many cost prices at once (the "missing cost" list). */
export async function saveCostsAction(f: FormData) {
  await requireUser();
  let n = 0;
  for (const [k, v] of f.entries()) {
    const m = k.match(/^cost_(\d+)$/);
    if (!m) continue;
    const c = money(v);
    if (c == null) continue;
    setCost(Number(m[1]), c);
    n++;
  }
  revalidatePath("/", "layout");
  redirect(`/profit?tab=costs&msg=${encodeURIComponent(`Saved ${n} cost price(s).`)}`);
}

export async function saveFeesAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  const prev = JSON.parse((db().prepare(`SELECT defaults FROM accounts WHERE id = ?`).get(id) as { defaults: string | null } | undefined)?.defaults || "{}") as Record<string, string>;
  for (const k of FEE_KEYS) {
    const v = String(f.get(k) ?? "").trim().replace(/[^0-9.]/g, "");
    if (v === "") delete prev[k];
    else prev[k] = v;
  }
  db().prepare(`UPDATE accounts SET defaults = ? WHERE id = ?`).run(JSON.stringify(prev), id);
  revalidatePath("/", "layout");
  const back = String(f.get("back") || "");
  redirect(back.startsWith("/") ? back : `/accounts/${id}?saved=1#fees`);
}

export async function savePostageAction(f: FormData) {
  await requireUser();
  const v: Partial<Record<PostageKey | RoyalMailKey | "postage_band_1kg" | "evri_postable_max" | "evri_small_max", string>> = {};
  for (const k of [...POSTAGE_KEYS.map(([x]) => x), ...ROYAL_MAIL_KEYS.map(([x]) => x), "postage_band_1kg" as const, "evri_postable_max" as const, "evri_small_max" as const]) {
    const x = f.get(k);
    if (typeof x === "string") v[k] = x;
  }
  savePostageCosts(v);
  revalidatePath("/", "layout");
  const back = String(f.get("back") || "");
  redirect(back.startsWith("/settings/") ? `${back}${back.includes("?") ? "&" : "?"}saved=1` : back === "settings" || back === "shipping" ? `/settings/shipping/costs?saved=1` : `/profit?tab=fees&msg=Saved.`);
}

const onStandby = (n: number) => (n ? ` ${n} ready and on standby until their barcodes are added.` : "");

export async function publishBacklogAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  let msg = "";
  let bad = false;
  try {
    const r = await publishBacklog(id, 25, f.get("retry") === "1");
    msg = `Listed ${r.ok} product(s).${onStandby(r.standby)}${r.failed.length ? ` ${r.failed.length} need attention: ${r.failed.slice(0, 3).join(" | ")}${r.failed.length > 3 ? " …" : ""}` : ""}${r.left ? ` ${r.left} still to go: press again, or turn on automatic publishing.` : ""}`;
    bad = !!r.failed.length && !r.ok && !r.standby;
  } catch (e) {
    msg = e instanceof Error ? e.message : String(e);
    bad = true;
  }
  redirect(`/accounts/${id}?${bad ? "error" : "msg"}=${encodeURIComponent(msg)}#backlog`);
}

export async function setAutoBacklogAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  const prev = JSON.parse((db().prepare(`SELECT defaults FROM accounts WHERE id = ?`).get(id) as { defaults: string | null } | undefined)?.defaults || "{}") as Record<string, string>;
  if (f.get("auto_backlog") === "1") prev.auto_backlog = "1";
  else delete prev.auto_backlog;
  db().prepare(`UPDATE accounts SET defaults = ? WHERE id = ?`).run(JSON.stringify(prev), id);
  redirect(`/accounts/${id}?msg=${encodeURIComponent(prev.auto_backlog ? "On: about 5 listings a minute until the backlog is done." : "Off: nothing more is done automatically.")}#backlog`);
}

export async function prepareBacklogAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  let msg = "";
  let bad = false;
  try {
    const r = await prepareBacklog(id);
    msg = `${r.ok} listing(s) ready for the export file.${r.failed.length ? ` ${r.failed.length} failed: ${r.failed.slice(0, 2).join(" | ")}` : ""}${r.left ? ` ${r.left} still to write: press again.` : ""}`;
    bad = !r.ok && !!r.failed.length;
  } catch (e) {
    msg = e instanceof Error ? e.message : String(e);
    bad = true;
  }
  redirect(`/accounts/${id}?${bad ? "error" : "msg"}=${encodeURIComponent(msg)}#backlog`);
}

export async function markUploadedAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  const n = markBacklogUploaded(id);
  redirect(`/accounts/${id}?msg=${encodeURIComponent(`${n} listing(s) marked as live on this account.`)}#backlog`);
}

/** The categories that suit this account: only saved products in them wait for it. None ticked = every category. */
export async function saveAccountCategoriesAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  const ids = f.getAll("category_ids").map(Number).filter((n) => Number.isInteger(n) && n >= 0);
  setAccountCategories(id, ids);
  redirect(`/accounts/${id}?msg=${encodeURIComponent(ids.length ? `Saved: only products in the ${ids.length} ticked categor${ids.length === 1 ? "y" : "ies"} wait for this account.` : "Saved: products in every category wait for this account.")}#backlog`);
}

function tickedProducts(f: FormData) {
  const id = Number(f.get("id"));
  const ids = f.getAll("product_ids").map(Number).filter(Boolean);
  if (!ids.length) redirect(`/accounts/${id}?error=${encodeURIComponent("Tick at least one product first.")}#backlog`);
  return { id, ids };
}

/** The ticked products on an account's waiting list go up now (or, with no direct connection, get ready for export). */
export async function backlogSelectedAction(f: FormData) {
  await requireUser();
  const { id, ids } = tickedProducts(f);
  let msg = "";
  let bad = false;
  const a = db().prepare(`SELECT channel FROM accounts WHERE id = ?`).get(id) as { channel: string } | undefined;
  try {
    if (a && isConnectable(a.channel)) {
      const r = await publishBacklog(id, 25, true, ids);
      msg = `Listed ${r.ok} product(s).${onStandby(r.standby)}${r.failed.length ? ` ${r.failed.length} need attention: ${r.failed.slice(0, 3).join(" | ")}${r.failed.length > 3 ? " …" : ""}` : ""}${ids.length > 25 ? " Up to 25 go at a time: press again for the rest." : ""}`;
      bad = !!r.failed.length && !r.ok && !r.standby;
    } else {
      const r = await prepareBacklog(id, 25, ids);
      msg = `${r.ok} listing(s) written and ready for the export file.${r.failed.length ? ` ${r.failed.length} failed: ${r.failed.slice(0, 2).join(" | ")}` : ""} Download the export file below.`;
      bad = !r.ok && !!r.failed.length;
    }
  } catch (e) {
    msg = e instanceof Error ? e.message : String(e);
    bad = true;
  }
  revalidatePath("/accounts");
  redirect(`/accounts/${id}?${bad ? "error" : "msg"}=${encodeURIComponent(msg)}#backlog`);
}

/** The ticked products are left off this account: they stop waiting for it and never go up there by themselves. */
export async function backlogSkipAction(f: FormData) {
  await requireUser();
  const { id, ids } = tickedProducts(f);
  skipBacklog(id, ids);
  // Drop any unpublished request for these products on this account, so nothing sends them later.
  const del = db().prepare(`DELETE FROM listing_targets WHERE account_id = ? AND product_id = ? AND (status IS NULL OR status != 'listed')`);
  for (const p of ids) del.run(id, p);
  revalidatePath("/accounts");
  redirect(`/accounts/${id}?msg=${encodeURIComponent(`${ids.length} product(s) left off this account. You can put them back below the list.`)}#backlog`);
}

export async function backlogUnskipAction(f: FormData) {
  await requireUser();
  const { id, ids } = tickedProducts(f);
  unskipBacklog(id, ids);
  revalidatePath("/accounts");
  redirect(`/accounts/${id}?msg=${encodeURIComponent(`${ids.length} product(s) back on this account's waiting list.`)}#backlog`);
}

/** Prices from the product's Profit tab, per ticked account: the account markup, a typed price, or a target profit
 *  in % or £ (as on Add product). Kept in that account's overrides; other overrides are left alone. */
export async function saveProductPricesAction(f: FormData) {
  await requireUser();
  const pid = Number(f.get("product_id"));
  const { getProduct } = await import("@/lib/products");
  const { productProfit } = await import("@/lib/profit");
  const p = getProduct(pid);
  if (!p) redirect("/products");
  const n = (k: string) => {
    const v = Number(String(f.get(k) ?? "").replace(/[^0-9.]/g, ""));
    return String(f.get(k) ?? "").trim() !== "" && Number.isFinite(v) ? v : null;
  };
  let changed = 0;
  for (const r of productProfit(p!)) {
    const id = r.account.id;
    if (!f.has(`mode.${id}`)) continue;
    const row = db().prepare(`SELECT overrides FROM listing_targets WHERE product_id = ? AND account_id = ?`).get(pid, id) as { overrides: string | null } | undefined;
    // Only accounts the product is ticked for have a row (a new row would tick the account).
    if (!row) continue;
    const o = (row.overrides ? JSON.parse(row.overrides) : {}) as Record<string, string>;
    const before = JSON.stringify([o.price, o.target_pct, o.target_gbp]);
    const mode = String(f.get(`mode.${id}`));
    const val = n(`val.${id}`);
    const price = n(`price.${id}`);
    delete o.target_pct;
    delete o.target_gbp;
    if (mode === "markup" || val == null || !(val > 0 || mode !== "price")) delete o.price;
    else if (mode === "price") o.price = val.toFixed(2);
    else {
      if (mode === "pct") o.target_pct = String(val);
      else o.target_gbp = String(val);
      if (price != null && price > 0) o.price = price.toFixed(2);
    }
    if (JSON.stringify([o.price, o.target_pct, o.target_gbp]) === before) continue;
    changed++;
    db().prepare(`UPDATE listing_targets SET overrides = ? WHERE product_id = ? AND account_id = ?`).run(JSON.stringify(o), pid, id);
  }
  revalidatePath(`/products/${pid}`);
  redirect(`/products/${pid}?msg=${encodeURIComponent(changed ? `Prices saved (${changed} account${changed > 1 ? "s" : ""}).` : "No price changed.")}${changed ? "&reprice=1" : ""}#profit`);
}
