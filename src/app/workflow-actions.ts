"use server";

import { TABLE_KEYS } from "@/lib/accountSettings";
import { courierInfo, deleteShippingAccount, forgetShippingCreds, getShippingAccount, saveShippingAccount, setDefaultShippingAccount } from "@/lib/shippingAccounts";
import { evriTest } from "@/lib/connectors/evri";
import { idFromOrderNo, orderNo } from "@/lib/orderNo";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireAdmin, requireUser } from "@/lib/users";
import { audit } from "@/lib/audit";
import { eraseBuyers } from "@/lib/buyerData";
import { cancelOrder, deleteOrder, importOrders, importTracking, moveStock } from "@/lib/orders";
import { asSeen, cancelPO, createManualPO, createPurchaseOrder, deletePO, draftPO, editPO, emailPurchaseOrder, getPO, markPO, putBackPO, receiveAll, receivePO, restorePO, savePOWords, sendInstantOrders, setAutoSend, setItemSupplier, setPOTemplate, skipPassedCutoff, waNumber } from "@/lib/purchasing";
import { itemsOfOrders, moveLine, savePrices, switchAlways, switchOrders } from "@/lib/switchSupplier";
import { markPacked, undoPacked } from "@/lib/packingList";
import { PACK_COOKIE, PACK_SHOW, readView, writeView, type PackShow } from "@/lib/packView";
import { cutFromDate, NO_CUT, readCut, ukText } from "@/lib/cutoff";
import { linesOf, recordFile } from "@/lib/orderFiles";
import { assignCouriers } from "@/lib/shipping";
import { createShippingBatch, markTrackingSent } from "@/lib/shipping";
import { SETTING_KEYS, setSetting, type SettingKey } from "@/lib/settings";
import { dismissAlerts, setKeepQty, setSupplierOos } from "@/lib/stockControl";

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
  const upTo = f.get("take") === "time" ? cutFromDate(String(f.get("d") ?? ""), String(f.get("t") ?? "")) : NO_CUT;
  if (!upTo) redirect("/orders?msg=" + encodeURIComponent("Choose the date and time to import orders up to. Nothing was imported."));
  const r = importOrders(text, account, user.id, upTo);
  const file = f.get("file");
  recordFile("import", linesOf(r.ids), { cut: upTo, name: file instanceof File ? file.name : null, userId: user.id });
  let msg: string;
  if (r.missing.length) msg = `Could not find these columns in the file: ${r.missing.join(", ")}.`;
  else {
    msg = `Imported ${r.added} new orders (${r.items} items). ${r.skipped ? `${r.skipped} were already in and were skipped. ` : ""}${r.later && upTo.mode !== "none" ? `${r.later} placed after ${ukText(upTo.at)} left out: import the file again when you want them. ` : ""}`;
    const instant = r.added ? await sendInstantOrders() : [];
    if (instant.length) msg += `${instant.length} purchase order(s) sent straight away to local suppliers. `;
    if (r.added) assignCouriers();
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
  const had = draftPO(supplierId);
  const id = createPurchaseOrder(supplierId, readCut(f.get("cut")));
  if (!id && had) redirect(`/purchasing/${had}`);
  if (!id) redirect("/purchasing" + q({ msg: "Nothing to order from this supplier right now." }));
  // nothing is sent: the seller looks at it and presses send there
  redirect(`/purchasing/${id}` + (had ? q({ msg: "Everything waiting is now on this purchase order. Nothing is sent yet." }) : ""));
}

/** A purchase order marked as sent by mistake goes back under To send, as the supplier's only one, with everything waiting on it. */
export async function putBackPOAction(f: FormData) {
  await requireUser();
  const id = putBackPO(Number(f.get("id")));
  redirect(id ? `/purchasing/${id}` + q({ msg: "Not sent. This is the supplier's purchase order to send, with everything waiting on it." }) : "/purchasing" + q({ msg: "None of it is needed any more, so there is no purchase order to send." }));
}

/** Two unsent purchase orders for one supplier become one. */
export async function mergePOsAction(f: FormData) {
  await requireUser();
  const id = draftPO(Number(f.get("supplier_id")));
  redirect(id ? `/purchasing/${id}` + q({ msg: "Merged into this one. Nothing is sent yet." }) : "/purchasing?tab=send");
}

/** "Done": what the page shows is already ordered. It is saved as a purchase order that is not sent,
 *  so only orders that come in afterwards are collected for the next one. */
export async function doneOrderingAction(f: FormData) {
  await requireUser();
  const cut = readCut(f.get("cut"));
  const only = Number(f.get("supplier_id")) || null;
  const seen = new Map<number, number>(); // an item can be on two suppliers' lists
  for (const x of String(f.get("seen") ?? "").split(",").filter(Boolean)) {
    const [id, n] = x.split(":").map(Number);
    seen.set(id, (seen.get(id) ?? 0) + n);
  }
  const suppliers = only ? [only] : (db().prepare(`SELECT id FROM suppliers`).all() as { id: number }[]).map((s) => s.id);
  const made = suppliers.filter((id) => createPurchaseOrder(id, cut, seen)).length;
  redirect("/purchasing" + q({ msg: made ? "Done. New orders from here on go on the next purchase order. When the goods come, press Goods received." : "Nothing left to mark as ordered.", tab: made ? "ordered" : "" }));
}

const packBack = (f: FormData) => {
  const back = String(f.get("back") ?? "");
  return back.startsWith("/print?") ? back : "/print?type=packlist";
};

/** Saves how this browser prints the packing list. */
export async function packViewAction(f: FormData) {
  await requireUser();
  const show = f.getAll("show").map(String);
  const hide = (Object.keys(PACK_SHOW) as PackShow[]).filter((k) => !show.includes(k));
  const view = readView(new URLSearchParams({ by: String(f.get("by") ?? ""), sort: String(f.get("sort") ?? ""), hide: hide.join(","), newpage: String(f.get("newpage") ?? "") }).toString());
  (await cookies()).set(PACK_COOKIE, writeView(view), { path: "/", maxAge: 365 * 24 * 3600, httpOnly: true, sameSite: "lax" });
  redirect(packBack(f));
}

export async function markPackedAction(f: FormData) {
  await requireUser();
  const ids = String(f.get("ids") ?? "").split(",").map(Number).filter((x) => x > 0);
  const at = new Date().toISOString();
  const n = markPacked(ids, at);
  redirect(`${packBack(f)}&packed=${n}&at=${encodeURIComponent(at)}`);
}

export async function undoPackedAction(f: FormData) {
  await requireUser();
  undoPacked(String(f.get("at") ?? ""));
  redirect(packBack(f));
}

export async function createAllPOsAction(f: FormData) {
  await requireUser();
  const made = (db().prepare(`SELECT id FROM suppliers`).all() as { id: number }[]).filter((s) => createPurchaseOrder(s.id, readCut(f.get("cut")))).length;
  redirect("/purchasing" + q(made ? { tab: "send", msg: `${made} purchase order${made === 1 ? "" : "s"} ready. Nothing is sent yet: press Check and send on each one.` } : { msg: "Nothing to order right now." }));
}

/** After a send button: back to the list it was pressed on, saying what happened. On the order's own page it stays there. */
function afterSend(f: FormData, id: number): never {
  const po = getPO(id);
  const back = String(f.get("back") || "");
  const failed = po?.email_status === "failed" && !po.done_at;
  const msg = !po || failed || !po.done_at ? "" : `${po.po_number} to ${po.supplier_name} is now under Ordered.`;
  if (!failed && back.startsWith("/purchasing?")) redirect(back + (msg ? `&msg=${encodeURIComponent(msg)}` : ""));
  redirect(`/purchasing/${id}`);
}

/** Everything that was on the screen came off the order meanwhile, so it is not marked as sent. */
function changed(id: number): never {
  redirect(`/purchasing/${id}` + q({ msg: "This order changed while it was open, because its orders were dispatched or cancelled. It is not marked as sent. Check it again." }));
}

/** Starts a purchase order's message again from another template. */
export async function setPOTemplateAction(template: number, f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  setPOTemplate(id, template);
  revalidatePath(`/purchasing/${id}`);
}

/** The words of a purchase order's message, saved while it is open on the screen. */
export async function saveWordsAction(f: FormData): Promise<string | null> {
  await requireUser();
  const id = Number(f.get("id"));
  const was = getPO(id);
  savePOWords(id, { subject: f.has("subject") ? String(f.get("subject")) : was?.subject ?? "", message: String(f.get("message") ?? "") });
  revalidatePath(`/purchasing/${id}`);
  return null;
}

/** Quantities typed over on a purchase order, saved while it is open on the screen. Returns what is wrong, or null. */
export async function saveQtyAction(f: FormData): Promise<string | null> {
  await requireUser();
  const id = Number(f.get("id"));
  const wrong = editPO(id, typedQty(f), null);
  revalidatePath(`/purchasing/${id}`);
  return wrong;
}

/** The quantities changed on the screen. The others may have changed since it was opened, so those are left alone. */
function typedQty(f: FormData) {
  const was = JSON.parse(String(f.get("seen") || "{}")) as Record<string, number>;
  const qty: Record<number, number> = {};
  for (const [k, v] of f.entries()) {
    const m = k.match(/^qty_(\d+)$/);
    const n = parseInt(String(v), 10);
    if (m && Number.isFinite(n) && n !== was[m[1]]) qty[Number(m[1])] = Math.max(0, n);
  }
  return qty;
}

/** WhatsApp, email or both, chosen above the message: kept for this supplier's next purchase order. */
export async function keepSendByAction(supplierId: number, via: "whatsapp" | "email" | "both") {
  await requireUser();
  if (["whatsapp", "email", "both"].includes(via)) db().prepare(`UPDATE suppliers SET last_send = ? WHERE id = ?`).run(via, supplierId);
}

export async function emailPOAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  if (!asSeen(id, f.get("seen"), false)) changed(id);
  try {
    await emailPurchaseOrder(id);
  } catch {
    /* error is stored and shown with the order */
  }
  afterSend(f, id);
}

/** "Send by WhatsApp and email": the button opens WhatsApp with the order typed in (in the browser),
 *  and this emails the PO with each item's photo and marks the WhatsApp message as sent. */
export async function sendBothPOAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  // Sends through whichever the supplier has: a WhatsApp number, an email address, or both.
  const sup = db()
    .prepare(`SELECT s.email, s.whatsapp, s.phone FROM purchase_orders po JOIN suppliers s ON s.id = po.supplier_id WHERE po.id = ?`)
    .get(id) as { email: string | null; whatsapp: string | null; phone: string | null } | undefined;
  if (!sup) return;
  if (!asSeen(id, f.get("seen"), true)) changed(id);
  if (waNumber(sup.whatsapp || sup.phone)) markPO(id, "whatsapp");
  if (sup.email?.trim())
    try {
      await emailPurchaseOrder(id);
    } catch {
      /* error is stored and shown on the PO page */
    }
  afterSend(f, id);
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

/** Collected or arrived: books in everything still to come and closes the PO. */
export async function receiveAllAction(f: FormData) {
  const user = await requireUser();
  const id = Number(f.get("id"));
  receiveAll(id, user.id);
  revalidatePath("/", "layout");
  redirect(`/purchasing?tab=ordered&msg=${encodeURIComponent(`${getPO(id)?.po_number ?? "Purchase order"} finished. Its items are in stock.`)}`);
}

export async function cancelPOAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  cancelPO(id);
  revalidatePath(`/purchasing/${id}`);
}

export async function editPOAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  const qty = typedQty(f);
  const item = String(f.get("add_item") ?? "").trim();
  const problem = editPO(id, qty, item ? { item, code: String(f.get("add_code") ?? ""), qty: parseInt(String(f.get("add_qty")), 10) || 1 } : null);
  redirect(`/purchasing/${id}` + q(problem ? { edit: "1", msg: problem } : { msg: "Changes saved." }));
}

/** Suppliers chosen for waiting items that had none. They go on those suppliers' To order lists. */
export async function setItemSuppliersAction(f: FormData) {
  await requireUser();
  const sups = f.getAll("sup").map(Number);
  let n = 0;
  f.getAll("what").forEach((w, i) => {
    if (sups[i]) setItemSupplier(String(w), sups[i]), n++;
  });
  revalidatePath("/", "layout");
  redirect("/purchasing" + q({ cut: String(f.get("cut") ?? ""), msg: n ? "Saved. They are on their suppliers' lists below, and ListFlow remembers it for later orders." : "Choose a supplier next to an item first." }));
}

/** The codes and prices typed next to each supplier on Change supplier. Returns what is wrong with them, or null. */
function keepPrices(f: FormData): string | null {
  const typed = [];
  for (const [k, v] of f.entries()) {
    const m = k.match(/^cost_(\d+)$/);
    if (!m) continue;
    const text = String(v).replace(/[£\s]/g, "").replace(/,(\d{1,2})$/, ".$1");
    const cost = text ? Number(text) : null;
    if (cost != null && !(cost > 0)) return `${v} is not a price. Type it like 4.50.`;
    typed.push({ supplier_id: Number(m[1]), code: String(f.get(`code_${m[1]}`) ?? "").trim() || null, cost });
  }
  savePrices(String(f.get("item")), typed);
  return null;
}
const switchPage = (f: FormData, msg: string) => "/purchasing/switch" + q({ ...(f.get("line") ? { line: String(f.get("line")) } : { item: String(f.get("item")) }), msg });

export async function savePricesAction(f: FormData) {
  await requireUser();
  redirect(switchPage(f, keepPrices(f) ?? "Prices saved. The supplier is not changed."));
}

/** Buys an item from another supplier: for the ticked orders, for one purchase order, or from now on. */
export async function switchSupplierAction(f: FormData) {
  await requireUser();
  const item = String(f.get("item"));
  const to = Number(f.get("to"));
  const line = Number(f.get("line")) || null;
  const always = f.get("how") === "always";
  const wrong = keepPrices(f);
  const name = (db().prepare(`SELECT name FROM suppliers WHERE id = ?`).get(to) as { name: string } | undefined)?.name;
  if (wrong || !name) redirect(switchPage(f, wrong ?? "Choose who to buy it from first."));
  if (!always && !line && !f.getAll("o").length) redirect(switchPage(f, "Tick at least one order, or choose From now on."));
  const r = line ? moveLine(line, to) : null; // first, so it stays together on that supplier's order
  if (always) switchAlways(item, to, f.get("sizes") === "1");
  const later = always ? ` Later orders go to ${name} too.` : "";
  revalidatePath("/", "layout");
  if (line) {
    if (!r) redirect(switchPage(f, "It can't be moved: it has all come, or the purchase order is closed."));
    redirect(`/purchasing/${r.to.id}` + q({ msg: `Moved here from ${r.from.po_number}${r.gone ? `, which had nothing else on it and is deleted` : ""}. Nothing is sent yet.${later}` }));
  }
  const n = always ? 1 : switchOrders(item, to, f.getAll("o").map(Number));
  redirect("/purchasing" + q({ msg: n ? `Changed. What waiting orders need is on ${name}'s list below, or on its purchase order under To send.${later}` : `Those orders are already bought from ${name}.` }));
}

/** Everything still to buy for some orders, from one supplier, this time only. */
export async function switchOrdersAction(f: FormData) {
  await requireUser();
  const to = Number(f.get("to"));
  const ids = String(f.get("orders")).split(",").map(Number).filter((n) => n > 0);
  const items = f.getAll("item").map(String);
  const name = (db().prepare(`SELECT name FROM suppliers WHERE id = ?`).get(to) as { name: string } | undefined)?.name;
  if (!name || !items.length) redirect("/purchasing/switch" + q({ orders: ids.join(","), msg: name ? "Tick at least one item." : "Choose a supplier first." }));
  for (const x of itemsOfOrders(ids).filter((x) => items.includes(x.item))) {
    if (x.usual) switchOrders(x.item, to, x.ticked.map((o) => o.id));
    else switchAlways(x.item, to); // it had no supplier at all
  }
  revalidatePath("/", "layout");
  redirect("/purchasing" + q({ msg: `Changed. What those orders need is on ${name}'s list below, or on its purchase order under To send.` }));
}

/** New purchase order, typed by hand, for a supplier in the list or a new one. Returns what is wrong; else opens the order. */
export async function createManualPOAction(_: string | null, f: FormData): Promise<string | null> {
  await requireUser();
  const t = (k: string) => String(f.get(k) ?? "");
  const codes = f.getAll("code").map(String);
  const qtys = f.getAll("qty").map((x) => parseInt(String(x), 10) || 1);
  const lines = f.getAll("item").map((x, i) => ({ item: String(x).trim(), code: codes[i], qty: qtys[i] })).filter((l) => l.item);
  const had = Number(t("supplier")) ? draftPO(Number(t("supplier"))) : null;
  const made = createManualPO(t("supplier") === "new" ? { name: t("name"), code: t("short_code"), email: t("email"), whatsapp: t("whatsapp"), fulfilment: t("fulfilment") } : Number(t("supplier")), lines);
  if (typeof made === "string") return made;
  revalidatePath("/purchasing");
  redirect(`/purchasing/${made}` + (had === made ? q({ msg: "Added to the purchase order already waiting to be sent to them." }) : ""));
}

export async function deletePOAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  deletePO(id);
  redirect("/purchasing" + q({ deleted: String(id) }));
}

export async function restorePOAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  restorePO(id);
  redirect(`/purchasing/${id}`);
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
  // Each settings page saves only its own boxes; tick boxes only when the page shows them.
  for (const k of SETTING_KEYS) {
    if (k === "erase_months" || k === "temu_erase_days" || k === "privacy_email") continue; // admins only, on My data
    if (k === "shipping_auto" || k === "vary_titles" || k === "stock_auto" || k === "stock_alert_email") {
      if (f.has(`has_${k}`)) setSetting(k, f.get(k) === "on" ? "1" : "0");
    } else {
      const v = f.get(k);
      if (typeof v === "string") setSetting(k as SettingKey, v.trim());
    }
  }
  const back = String(f.get("back") || "/settings");
  redirect(`${back.startsWith("/settings") ? back : "/settings"}?saved=1`);
}

/** Add product → "Save as my defaults": keeps the general details for every new product. */
export async function saveProductDefaultsAction(d: Record<string, string>) {
  await requireUser();
  const keys: Record<string, SettingKey> = {
    b_condition: "pd_condition", b_material: "pd_material", b_target: "pd_target", b_care: "pd_care", b_origin: "customs_origin", b_handling_days: "pd_handling_days",
    b_size_l: "pd_size_l", b_size_w: "pd_size_w", b_size_h: "pd_size_h", b_size_unit: "pd_size_unit", b_weight: "pd_weight", b_weight_unit: "pd_weight_unit",
    stock_qty: "pd_quantity",
  };
  for (const [field, key] of Object.entries(keys)) {
    const v = d[field];
    if (typeof v === "string") setSetting(key, v.trim().slice(0, 2000));
  }
  revalidatePath("/settings/misc");
  return { ok: true };
}

// ---------- Message templates ----------

export async function saveTemplateAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("id")) || null;
  const name = String(f.get("name") || "").trim();
  const subject = String(f.get("subject") || "").trim();
  const body = String(f.get("body") || "");
  if (!name || !subject || !body.trim()) redirect("/suppliers/messages?msg=" + encodeURIComponent("Fill in the name, subject and message."));
  if (id) db().prepare(`UPDATE message_templates SET name = ?, subject = ?, body = ? WHERE id = ?`).run(name, subject, body, id);
  else db().prepare(`INSERT INTO message_templates (name, subject, body) VALUES (?, ?, ?)`).run(name, subject, body);
  redirect("/suppliers/messages?msg=Saved");
}

export async function deleteTemplateAction(f: FormData) {
  await requireUser();
  db().prepare(`DELETE FROM message_templates WHERE id = ?`).run(Number(f.get("id")));
  redirect("/suppliers/messages");
}

// ---------- Couriers ----------

/** Where a shipping form goes back to: its own courier page, else the courier list. */
const shipBack = (f: FormData, extra = "") => {
  const b = String(f.get("back") || "");
  const base = b.startsWith("/settings/") ? b : "/settings/shipping-accounts";
  return extra ? `${base}${base.includes("?") ? "&" : "?"}${extra}` : base;
};

/** A courier's upload file / label columns: saved on the courier and copied to all its services. */
export async function saveCourierColumnsAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("account_id"));
  const columns = String(f.get("columns") || "").trim();
  if (!id || !columns) redirect(shipBack(f, "msg=" + encodeURIComponent("Add at least one column.")));
  db().prepare(`UPDATE shipping_accounts SET columns = ? WHERE id = ?`).run(columns, id);
  db().prepare(`UPDATE couriers SET columns = ? WHERE shipping_account_id = ?`).run(columns, id);
  redirect(shipBack(f, "msg=Columns%20saved"));
}

/** Favourite star and Hide tick on the shipping services table. */
export async function courierFlagAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  const field = String(f.get("field"));
  if (field === "favourite") db().prepare(`UPDATE couriers SET favourite = 1 - favourite WHERE id = ?`).run(id);
  else if (field === "hide") db().prepare(`UPDATE couriers SET active = 1 - active WHERE id = ?`).run(id);
  else if (field === "default") db().prepare(`UPDATE couriers SET is_default = (id = ?)`).run(id);
  else if (field === "link") db().prepare(`UPDATE couriers SET shipping_account_id = ? WHERE id = ?`).run(Number(f.get("account")) || null, id);
  redirect(shipBack(f));
}

export async function saveCourierAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("id")) || null;
  const name = String(f.get("name") || "").trim();
  const acct0 = Number(f.get("shipping_account_id")) || null;
  let columns = String(f.get("columns") || "").trim();
  if (!columns && acct0) {
    const { getShippingAccount } = await import("@/lib/shippingAccounts");
    const { courierColumns } = await import("@/lib/couriers");
    const sa = getShippingAccount(acct0);
    if (sa) columns = courierColumns(sa);
  }
  if (!name || !columns) redirect(shipBack(f, "msg=" + encodeURIComponent("A service needs a name and at least one column.")));
  const service = String(f.get("default_service") || "").trim() || null;
  const active = f.get("active") === "on" || !id ? 1 : 0;
  const sort = Number(f.get("sort")) || 0;
  const acct = Number(f.get("shipping_account_id")) || null;
  let cid = id;
  const code = String(f.get("service_code") || "").trim() || null;
  const aliases = String(f.get("aliases") || "").trim() || null;
  if (id) db().prepare(`UPDATE couriers SET name = ?, default_service = ?, columns = ?, active = ?, sort = ?, shipping_account_id = ?, service_code = ?, aliases = ? WHERE id = ?`).run(name, service, columns, active, sort, acct, code, aliases, id);
  else cid = Number(db().prepare(`INSERT INTO couriers (name, default_service, columns, sort, shipping_account_id, service_code, aliases) VALUES (?, ?, ?, ?, ?, ?, ?)`).run(name, service, columns, sort, acct, code, aliases).lastInsertRowid);
  if (f.get("is_default") === "on") db().prepare(`UPDATE couriers SET is_default = (id = ?)`).run(cid);
  redirect(shipBack(f, "msg=Saved"));
}

export async function deleteCourierAction(f: FormData) {
  await requireUser();
  db().prepare(`DELETE FROM couriers WHERE id = ?`).run(Number(f.get("id")));
  redirect(shipBack(f, "msg=Deleted"));
}

export async function saveRuleAction(f: FormData) {
  await requireUser();
  const n = (k: string) => {
    const v = String(f.get(k) ?? "").trim();
    return v === "" ? null : Number(v);
  };
  const courier = Number(f.get("courier_id"));
  if (!courier) redirect(shipBack(f));
  db()
    .prepare(`INSERT INTO courier_rules (courier_id, account_id, min_weight_g, max_weight_g, min_value, max_value, postcode_prefix, sort) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(courier, n("account_id"), n("min_weight_g"), n("max_weight_g"), n("min_value"), n("max_value"), String(f.get("postcode_prefix") || "").trim() || null, n("sort") ?? 0);
  redirect(shipBack(f, "msg=Rule%20added"));
}

export async function deleteRuleAction(f: FormData) {
  await requireUser();
  db().prepare(`DELETE FROM courier_rules WHERE id = ?`).run(Number(f.get("id")));
  redirect(shipBack(f, "msg=Rule%20removed"));
}

export async function setOrderCourierAction(f: FormData) {
  const user = await requireUser();
  const id = Number(f.get("id"));
  const c = Number(f.get("courier_id")) || null;
  const { withUndo } = await import("@/lib/undo");
  withUndo(user.id, "Set shipping service (1 order)", [id], () => db().prepare(`UPDATE orders SET courier_id = ?, carrier = COALESCE((SELECT name FROM couriers WHERE id = ?), carrier) WHERE id = ? AND status IN ('new', 'labelling')`).run(c, c, id));
  revalidatePath("/orders");
}

// ---------- Photo settings ----------

export async function savePhotoPresetAction(f: FormData) {
  await requireUser();
  const { getPresets, savePresets, cleanPreset, DEFAULT_PRESETS } = await import("@/lib/imagePresets");
  const ch = String(f.get("channel"));
  const all = getPresets();
  if (!all[ch]) redirect("/settings/photos");
  all[ch] = cleanPreset(
    {
      width: f.get("width"), height: f.get("height"), fill: f.get("fill"), background: f.get("background"),
      brightness: f.get("brightness"), saturation: f.get("saturation"), sharpen: f.get("sharpen"),
      quality: f.get("quality"), maxKb: f.get("maxKb"), enabled: f.get("enabled") === "on", trim: f.get("trim") === "on", whiten: f.get("whiten") === "on", enhance: f.get("enhance") === "on",
    },
    DEFAULT_PRESETS[ch],
  );
  savePresets(all);
  redirect("/settings/photos?saved=1");
}

export async function resetPhotoPresetAction(f: FormData) {
  await requireUser();
  const { getPresets, savePresets, DEFAULT_PRESETS } = await import("@/lib/imagePresets");
  const ch = String(f.get("channel"));
  const all = getPresets();
  if (DEFAULT_PRESETS[ch]) all[ch] = DEFAULT_PRESETS[ch];
  savePresets(all);
  redirect("/settings/photos?saved=1");
}

export async function setPhotoModeAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  const mode = f.get("photo_mode") === "original" ? "original" : "auto";
  db().prepare(`UPDATE products SET photo_mode = ? WHERE id = ?`).run(mode, id);
  // Variations follow their product, and new products start with this choice until it is changed.
  db().prepare(`UPDATE products SET photo_mode = ? WHERE parent_id = ?`).run(mode, id);
  setSetting("pd_photo_mode", mode);
  revalidatePath(`/products/${id}`);
}

// ---------- Account default settings ----------

export async function saveAccountSettingsAction(f: FormData) {
  await requireUser();
  const { readSettingsForm } = await import("@/lib/accountSettings");
  const id = Number(f.get("id"));
  // Fees and the listing-backlog switch are saved from their own cards: keep them.
  const prev = JSON.parse((db().prepare(`SELECT defaults FROM accounts WHERE id = ?`).get(id) as { defaults: string | null } | undefined)?.defaults || "{}") as Record<string, string>;
  const keep = Object.fromEntries(Object.entries(prev).filter(([k]) => ["fee_pct", "fee_fixed", "payment_pct", "ads_pct", "postage_charge", "auto_backlog", "condition", "handling_days"].includes(k)));
  db().prepare(`UPDATE accounts SET defaults = ? WHERE id = ?`).run(JSON.stringify({ ...readSettingsForm(f), ...keep }), id);
  redirect(`/accounts/${id}?saved=1`);
}

export async function saveTargetOverridesAction(f: FormData) {
  await requireUser();
  const { getTargetOverrides, readSettingsForm } = await import("@/lib/accountSettings");
  const pid = Number(f.get("product_id"));
  const aid = Number(f.get("account_id"));
  const form = readSettingsForm(f, ["price", "title"]);
  // Each variation's kept price stays unless the price is changed here.
  const old = getTargetOverrides(pid, aid) as { price?: string; sku_prices?: Record<string, string> };
  const o = JSON.stringify(old.sku_prices && old.price === form.price ? { ...form, sku_prices: old.sku_prices } : form);
  db()
    .prepare(`INSERT INTO listing_targets (product_id, account_id, overrides) VALUES (?, ?, ?) ON CONFLICT(product_id, account_id) DO UPDATE SET overrides = excluded.overrides`)
    .run(pid, aid, o);
  revalidatePath(`/products/${pid}/account/${aid}`);
}

type PoMark = Parameters<typeof markPO>[1];

export async function markPOAction(f: FormData) {
  await markPOAsAction(String(f.get("what")) as PoMark, f);
}

export async function markPOAsAction(what: PoMark, f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  if ((what === "whatsapp" || what === "paid" || what === "done") && !asSeen(id, f.get("seen"), true)) changed(id);
  markPO(id, what, String(f.get("value") || ""));
  if (what === "whatsapp" || what === "done") afterSend(f, id);
  const back = String(f.get("back") || "");
  redirect(back.startsWith("/") ? back : `/purchasing/${id}`);
}

export async function deleteOrderAction(f: FormData) {
  const user = await requireUser();
  const id = Number(f.get("id"));
  deleteOrder(id);
  const back = String(f.get("back") || "");
  redirect(back.startsWith("/orders") ? back : "/orders");
}

// ---------- Orders table ----------

export async function setOrderTagsAction(f: FormData) {
  const user = await requireUser();
  const tags = String(f.get("tags") || "").split(",").map((t) => t.trim()).filter(Boolean);
  const { withUndo } = await import("@/lib/undo");
  withUndo(user.id, "Edit tags (1 order)", [Number(f.get("id"))], () =>
    db().prepare(`UPDATE orders SET tags = ? WHERE id = ?`).run(tags.length ? [...new Set(tags)].join(", ") : null, Number(f.get("id"))));
  revalidatePath("/orders");
}

/** One action for the ticked orders: courier, add tag, cancel or delete. */
export async function bulkOrdersAction(f: FormData) {
  const user = await requireUser();
  const ids = String(f.get("ids") || "").split(",").map(Number).filter((n) => n > 0);
  const op = String(f.get("op"));
  const d = db();
  for (const id of ids) {
    if (op === "courier") {
      const c = Number(f.get("courier_id")) || null;
      d.prepare(`UPDATE orders SET courier_id = ?, carrier = COALESCE((SELECT name FROM couriers WHERE id = ?), carrier) WHERE id = ? AND status IN ('new', 'labelling')`).run(c, c, id);
    } else if (op === "tag") {
      const tag = String(f.get("tag") || "").trim();
      if (!tag) break;
      const cur = (d.prepare(`SELECT tags FROM orders WHERE id = ?`).get(id) as { tags: string | null } | undefined)?.tags;
      const list = (cur || "").split(",").map((t) => t.trim()).filter(Boolean);
      if (!list.includes(tag)) list.push(tag);
      d.prepare(`UPDATE orders SET tags = ? WHERE id = ?`).run(list.join(", "), id);
    } else if (op === "group") {
      const { setGroup } = await import("@/lib/orderGroups");
      setGroup([id], String(f.get("group") ?? ""));
    } else if (op === "untag") {
      d.prepare(`UPDATE orders SET tags = NULL WHERE id = ?`).run(id);
    } else if (op === "cancel") {
      const st = (d.prepare(`SELECT status FROM orders WHERE id = ?`).get(id) as { status: string } | undefined)?.status;
      if (st === "new" || st === "labelling") cancelOrder(id, user.id);
    }
    else if (op === "delete") deleteOrder(id);
  }
  revalidatePath("/", "layout");
}

export async function addOrderGroupAction(f: FormData) {
  await requireUser();
  const { addOrderGroup } = await import("@/lib/orderGroups");
  addOrderGroup(String(f.get("name") || ""));
  revalidatePath("/", "layout");
}

export async function deleteOrderGroupAction(f: FormData) {
  await requireUser();
  const { deleteOrderGroup } = await import("@/lib/orderGroups");
  deleteOrderGroup(Number(f.get("id")));
  redirect("/orders");
}

/** The defaults table on Selling accounts: brand and policies for every account at once. */
export async function saveAllDefaultsAction(f: FormData) {
  await requireUser();
  const keys = TABLE_KEYS as readonly string[];
  const ids = f.getAll("account_id").map(Number).filter(Boolean);
  for (const id of ids) {
    const prev = JSON.parse((db().prepare(`SELECT defaults FROM accounts WHERE id = ?`).get(id) as { defaults: string | null } | undefined)?.defaults || "{}") as Record<string, string>;
    for (const k of keys) {
      if (!f.has(`${k}_${id}`)) continue; // not shown for this marketplace
      const v = String(f.get(`${k}_${id}`) ?? "").trim();
      if (v) prev[k] = v;
      else delete prev[k];
    }
    db().prepare(`UPDATE accounts SET defaults = ? WHERE id = ?`).run(JSON.stringify(prev), id);
  }
  redirect(`/accounts?saved=defaults#defaults`);
}

// ---------- Shipping accounts ----------

export async function saveShippingAccountAction(f: FormData) {
  await requireAdmin();
  const courier = String(f.get("courier") || "evri");
  const name = String(f.get("name") || "").trim() || courierInfo(courier).label;
  const creds: Record<string, string> = {};
  for (const fd of [...courierInfo(courier).fields, ...(courierInfo(courier).optional ?? [])]) creds[fd.key] = String(f.get(`cred_${fd.key}`) ?? "");
  const id = saveShippingAccount({
    id: Number(f.get("id")) || null,
    courier,
    name,
    account_number: String(f.get("account_number") || "").trim(),
    notes: String(f.get("notes") || "").trim(),
    active: f.has("id") ? f.get("active") === "on" : true,
    creds,
  });
  if (f.get("make_default") === "on") setDefaultShippingAccount(id);
  redirect(`/settings/shipping-accounts?saved=${id}#acct-${id}`);
}

export async function shippingAccountOpAction(f: FormData) {
  await requireAdmin();
  const id = Number(f.get("id"));
  const op = String(f.get("op"));
  if (op === "test") {
    const a = getShippingAccount(id);
    let msg = "";
    try {
      msg = a?.courier === "evri" ? await evriTest(a) : "A test is only available for Evri for now.";
    } catch (e) {
      msg = `Test failed: ${e instanceof Error ? e.message : String(e)}`;
    }
    redirect(`/settings/shipping-accounts?test=${encodeURIComponent(msg)}#acct-${id}`);
  }
  if (op === "default") setDefaultShippingAccount(id);
  else if (op === "forget") forgetShippingCreds(id);
  else if (op === "delete") deleteShippingAccount(id);
  redirect(`/settings/shipping-accounts?done=${op}`);
}

// ---------- My data ----------

/** Removes buyers' names, addresses, phones and emails from orders despatched or cancelled before the cut-off. */
export async function eraseCustomerDataAction(f: FormData) {
  const user = await requireAdmin();
  const months = Math.max(1, Math.floor(Number(f.get("months"))) || 24);
  const ref = String(f.get("order") || "").trim();
  const n = eraseBuyers(ref ? { id: idFromOrderNo(ref) ?? -1, ref } : { months });
  await audit("erased", user, ref ? (n ? "One order" : "One order: nothing to erase") : `${n} order${n === 1 ? "" : "s"} older than ${months} months`);
  redirect(`/settings/data?erased=${n}`);
}

/** Switches the daily automatic erasing on (after so many months) or off. */
export async function saveEraseMonthsAction(f: FormData) {
  const user = await requireAdmin();
  const m = Math.floor(Number(f.get("erase_months")));
  const v = m >= 1 && m <= 120 ? String(m) : "";
  setSetting("erase_months", v);
  const d = Math.floor(Number(f.get("temu_erase_days")));
  const t = d >= 1 && d <= 30 ? String(d) : "";
  setSetting("temu_erase_days", t);
  await audit("erase_setting", user, `${v ? `On, after ${v} months` : "Off"}. Temu: ${t ? `on, ${t} days after despatch` : "off"}`);
  redirect("/settings/data?auto=1");
}

/** One buyer asked for their details to be erased: the ticked orders. */
export async function eraseBuyerOrdersAction(f: FormData) {
  const user = await requireAdmin();
  const ids = f.getAll("ids").map(Number).filter(Boolean);
  const n = eraseBuyers({ ids });
  await audit("erased", user, `One buyer's request, ${n} order${n === 1 ? "" : "s"}: ${ids.map(orderNo).join(", ")}`);
  redirect(`/settings/data?erased=${n}${n < ids.length ? `&open=${ids.length - n}` : ""}`);
}

/** The contact address on the public privacy page. */
export async function savePrivacyEmailAction(f: FormData) {
  await requireAdmin();
  setSetting("privacy_email", String(f.get("privacy_email") ?? "").trim());
  redirect("/settings/data?privacy=1#privacy");
}

/** The Auto / Manual button for one supplier's purchase orders. */
export async function setAutoSendAction(supplierId: number, on: boolean) {
  await requireUser();
  setAutoSend(Number(supplierId), on === true);
  revalidatePath("/purchasing");
  revalidatePath("/suppliers");
  revalidatePath(`/suppliers/${Number(supplierId)}`);
}

/** Cut-off time and when-to-send for every supplier, from the Purchase orders page. */
export async function saveCutoffsAction(f: FormData) {
  await requireUser();
  const d = db();
  const up = d.prepare(`UPDATE suppliers SET cutoff_time = ?, order_mode = ? WHERE id = ?`);
  const get = d.prepare(`SELECT name, cutoff_time, order_mode, auto_send FROM suppliers WHERE id = ?`);
  const tomorrow: string[] = [];
  d.transaction(() => {
    for (const id of f.getAll("sid").map(Number).filter(Boolean)) {
      const t = String(f.get(`cut_${id}`) ?? "").trim();
      const old = get.get(id) as { name: string; cutoff_time: string | null; order_mode: string; auto_send: number } | undefined;
      const cut = /^\d{2}:\d{2}$/.test(t) ? t : null;
      const mode = f.get(`mode_${id}`) === "instant" ? "instant" : "cutoff";
      up.run(cut, mode, id);
      if (old?.auto_send && mode === "cutoff" && (cut !== old.cutoff_time || old.order_mode === "instant") && skipPassedCutoff(id)) tomorrow.push(old.name);
    }
  })();
  redirect("/purchasing" + q({ msg: `Times saved.${tomorrow.length ? ` That time has already passed today for ${tomorrow.join(", ")}, so automatic orders start tomorrow. To order today, use the buttons under To order.` : ""}`, tab: "auto" }));
}

// ---------- Stock control ----------

/** One row of the Stock page (or the whole product, from its page): row, count, how it is stocked (exact count, or picked up with a minimum), supplier out of stock. */
export async function saveStockRowAction(f: FormData) {
  const user = await requireUser();
  const id = Number(f.get("id"));
  if (!id) return;
  const d = db();
  const cur = d.prepare(`SELECT stock_qty, keep_qty, keep_min, keep_fixed, supplier_oos, manual_qty FROM products WHERE id = ?`).get(id) as
    | { stock_qty: number; keep_qty: number | null; keep_min: number | null; keep_fixed: number; supplier_oos: number; manual_qty: number | null }
    | undefined;
  if (!cur) return;
  const location = f.get("stock_location");
  if (typeof location === "string") d.prepare(`UPDATE products SET stock_location = ? WHERE id = ?`).run(location.trim() || null, id);
  const raw = String(f.get("qty") ?? "").trim();
  const n = parseInt(raw, 10);
  if (raw && Number.isFinite(n)) {
    if (f.get("mode") === "set") {
      if (n !== cur.stock_qty) moveStock(id, n - cur.stock_qty, "stock count", null, user.id);
    } else if (n !== 0) moveStock(id, n, String(f.get("reason") || "adjustment"), null, user.id);
  }
  const mode = f.get("stock_mode");
  if (mode === "pickup") {
    const min = parseInt(String(f.get("keep_min") ?? ""), 10);
    // Only when changed: saving a product with variations keeps the minimum each one was given.
    if (Number.isFinite(min) && min > 0 && !(cur.keep_qty && min === (cur.keep_min || cur.keep_qty))) setKeepQty(id, min, moveStock, user.id);
  } else if (mode === "own") {
    if (cur.keep_qty !== 0) setKeepQty(id, 0, moveStock, user.id);
    const typed = String(f.get("own_count") ?? "").trim();
    const count = parseInt(typed, 10);
    // Only a count that was changed is saved, so sales made while the page was open are not undone.
    if (Number.isFinite(count) && typed !== String(f.get("own_was") ?? "")) {
      const now = (d.prepare(`SELECT stock_qty FROM products WHERE id = ?`).get(id) as { stock_qty: number }).stock_qty;
      if (count !== now) moveStock(id, count - now, "stock count", null, user.id);
    }
  }
  if (f.has("has_fixed")) {
    const fixed = f.get("keep_fixed") === "on" ? 1 : 0;
    d.prepare(`UPDATE products SET keep_fixed = ? WHERE id = ? OR parent_id = ?`).run(fixed, id, id);
  }
  if (f.has("has_oos")) {
    const on = f.get("supplier_oos") === "on";
    const show = parseInt(String(f.get("show_qty") ?? "0"), 10);
    const showQty = Number.isFinite(show) ? Math.max(0, show) : 0;
    if (on !== !!cur.supplier_oos || (on && showQty !== (cur.manual_qty ?? 0))) setSupplierOos(id, on, showQty);
  }
  revalidatePath("/stock");
  revalidatePath(`/products/${id}`);
  const back = String(f.get("back") || "");
  if (back.startsWith("/")) redirect(back);
}

export async function dismissAlertAction(f: FormData) {
  await requireUser();
  const id = String(f.get("id") ?? "");
  dismissAlerts(id === "all" ? "all" : [Number(id)].filter(Boolean));
  revalidatePath("/stock");
  revalidatePath("/");
}
