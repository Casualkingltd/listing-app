"use server";


import { parseColourPhotos, withoutPhoto } from "@/lib/colourPhotos";
import { readProductCategory } from "@/lib/categories";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { db } from "@/lib/db";
import { saveImage } from "@/lib/images";
import { ensureTitleVariants } from "@/lib/titleVariants";
import { getProduct } from "@/lib/products";
import { isChannel } from "@/lib/channels";
import { COOKIE } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { checkPassword, hashPassword, requireAdmin, requireUser } from "@/lib/users";
import { MARKETPLACES } from "@/lib/channels";
import { passwordProblem, resetTotp, secUser, setPassword } from "@/lib/security";
import { listCustomChannels, readPromptChoice } from "@/lib/prompts";
import { createVariantRows, listVariants } from "@/lib/variants";
import { saveChannelFields } from "@/lib/channelFields";
import { readBasics, readPackage, toGrams } from "@/lib/basics";
import { copyFile, photosForProduct } from "@/lib/photoRoom";
import { linkUnmatchedItems, moveStock } from "@/lib/orders";
import { defaultQty, setKeepQty } from "@/lib/stockControl";
import { cleanSku, renameSku, shopCode, uniqueSku, withCode } from "@/lib/skus";
import { addLastPhoto, files, makeProduct, num, runAi, saveSizeChart, str } from "@/lib/makeProduct";

export type FormState = { error?: string } | undefined;

export async function createProduct(_prev: FormState, f: FormData): Promise<FormState> {
  const user = await requireUser();
  // Changing a product made before (Add product opened from its page): saved into the same product.
  const editId = num(f, "edit_id");
  if (editId) return saveIntoProduct(editId, f, user.id);
  const r = await makeProduct(f, user);
  if ("error" in r) return r;
  redirect(`/products/${r.id}?made=1`);
}

/**
 * Saves the Add product form into a product that exists, then rewrites its listings, so every
 * change follows on: SKUs, prices, costs, quantities, variations, channels and the listing text.
 * Variations left out of the table are kept (removing one is done on the product page).
 */
async function saveIntoProduct(id: number, f: FormData, userId: number): Promise<FormState> {
  const d = db();
  const p = d.prepare(`SELECT id, sku, notes, images, ref_images FROM products WHERE id = ? AND parent_id IS NULL`).get(id) as
    | { id: number; sku: string; notes: string | null; images: string; ref_images: string | null }
    | undefined;
  if (!p) return { error: "That product was not found." };
  type VarRow = { id?: number; options: Record<string, string>; supplier_sku: string; sku: string; cost?: string; price: string; qty: string; weight?: string; image?: string };
  let varRows: VarRow[] = [];
  try {
    varRows = JSON.parse(str(f, "var_rows") || "[]") as VarRow[];
  } catch {
    /* no variations */
  }
  const dupe = varRows.map((r) => r.sku.trim()).find((s2, i, a) => s2 && a.indexOf(s2) !== i);
  if (dupe) return { error: `SKU ${dupe} is used twice in the variations.` };
  const code = shopCode(num(f, "supplier_id"));
  const warnings: string[] = [];
  const basics = readBasics(f);
  const pkg = readPackage(f);
  const weightG = (pkg?.weight ? toGrams(pkg.weight, pkg.weight_unit) : null) ?? (basics.item_weight ? toGrams(basics.item_weight.value, basics.item_weight.unit) : null);
  const reviewNotes = str(f, "review_notes");
  const notes = [str(f, "notes"), reviewNotes ? `SELLER'S FINAL CHANGES AND SUGGESTIONS (follow these first):\n${reviewNotes}` : null].filter(Boolean).join("\n\n") || null;

  // New photos are added after the ones the product has.
  const images = JSON.parse(p.images || "[]") as string[];
  for (const file of files(f, "photos")) {
    const n = await saveImage(Buffer.from(await file.arrayBuffer()));
    if (n) images.push(n);
  }
  images.push(...(await photosForProduct(String(f.get("room_photos") ?? "").split(",").map(Number).filter(Boolean))));
  d.prepare(
    `UPDATE products SET supplier_id = ?, supplier_sku = ?, cost_price = ?, sell_price = ?, source_url = ?, notes = ?, images = ?,
       basics = ?, package = ?, weight_g = COALESCE(?, weight_g), status = 'generating', updated_at = datetime('now') WHERE id = ?`,
  ).run(
    num(f, "supplier_id"), str(f, "supplier_sku"), num(f, "b_cost") ?? num(f, "cost_price"), num(f, "b_price") ?? num(f, "sell_price"),
    str(f, "source_url"), notes, JSON.stringify(images), Object.keys(basics).length ? JSON.stringify(basics) : null, pkg ? JSON.stringify(pkg) : null, weightG, id,
  );
  saveChannelFields(id, f);

  // The main SKU, as changed (the variations' SKUs that follow it change with it).
  const typed = str(f, "review_sku") || (varRows.length ? str(f, "var_base") : null) || str(f, "sku");
  if (typed && cleanSku(typed)) {
    const want = uniqueSku(withCode(code, typed), id);
    try {
      renameSku(id, want);
    } catch (e) {
      warnings.push(`SKU: ${e instanceof Error ? e.message : e}`);
    }
  }
  // Variations: the ones that exist are updated, new rows are added.
  const kids = new Set(listVariants(id).map((k) => k.id));
  const money = (v: string | undefined) => {
    const n = Number(String(v ?? "").replace(/[£,]/g, ""));
    return String(v ?? "").trim() && Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
  };
  const updKid = d.prepare(`UPDATE products SET sku = ?, variant = ?, supplier_sku = ?, cost_price = COALESCE(?, cost_price), sell_price = COALESCE(?, sell_price), weight_g = COALESCE(?, weight_g), updated_at = datetime('now') WHERE id = ? AND parent_id = ?`);
  // SKUs you hold yourself have an exact count that sales change, so it is only changed on the Stock page.
  const ownStock = (pid: number) => (d.prepare(`SELECT keep_qty FROM products WHERE id = ?`).get(pid) as { keep_qty: number | null }).keep_qty === 0;
  const fresh: VarRow[] = [];
  for (const r of varRows) {
    if (!r.id || !kids.has(r.id)) {
      fresh.push(r);
      continue;
    }
    const opts = Object.fromEntries(Object.entries(r.options).map(([k, v]) => [k.trim(), String(v).trim()]).filter(([k, v]) => k && v));
    const cur = (d.prepare(`SELECT sku FROM products WHERE id = ?`).get(r.id) as { sku: string }).sku;
    const sku = cleanSku(r.sku) ? uniqueSku(cleanSku(r.sku), r.id) : cur;
    const w = Number(String(r.weight ?? "").replace(/[g,\s]/gi, ""));
    updKid.run(sku, JSON.stringify(opts), r.supplier_sku.trim() || null, money(r.cost), money(r.price), Number.isFinite(w) && w > 0 ? Math.round(w) : null, r.id, id);
    if (sku !== cur) linkUnmatchedItems(r.id, sku);
    const q = Number(r.qty);
    if (r.qty.trim() && Number.isInteger(q) && q >= 0 && !ownStock(r.id)) setKeepQty(r.id, q, moveStock, userId);
  }
  if (fresh.length) {
    try {
      createVariantRows(id, fresh, moveStock, userId);
      const own = ownStock(id);
      for (const k of listVariants(id)) {
        if (kids.has(k.id)) continue;
        if (own) d.prepare(`UPDATE products SET keep_qty = 0 WHERE id = ?`).run(k.id);
        else setKeepQty(k.id, k.stock_qty > 0 ? k.stock_qty : defaultQty(), moveStock, userId);
      }
    } catch (e) {
      warnings.push(`Variations: ${e instanceof Error ? e.message : e}`);
    }
  }
  if (!varRows.length && !listVariants(id).length) {
    const q = num(f, "stock_qty");
    if (q != null && q >= 0 && !ownStock(id)) setKeepQty(id, Math.round(q), moveStock, userId);
  }
  const choice = readPromptChoice(f);
  if (choice) d.prepare(`UPDATE products SET prompt_choice = ? WHERE id = ?`).run(JSON.stringify(choice), id);
  const cat = readProductCategory(f);
  if (cat !== undefined) d.prepare(`UPDATE products SET category_id = ? WHERE id = ?`).run(cat, id);
  addLastPhoto(id, await saveSizeChart(id, f));

  // Channels: ticked ones are added; an unticked one is taken off unless it is already listed there.
  const targets = f.getAll("account_ids").map(Number).filter(Boolean);
  const ins = d.prepare(`INSERT OR IGNORE INTO listing_targets (product_id, account_id) VALUES (?, ?)`);
  for (const a of targets) ins.run(id, a);
  const have = d.prepare(`SELECT account_id, status, external_id FROM listing_targets WHERE product_id = ?`).all(id) as { account_id: number; status: string; external_id: string | null }[];
  for (const t of have) {
    if (targets.includes(t.account_id)) continue;
    if (t.external_id || t.status === "published") warnings.push(`Account ${t.account_id} was unticked but is already listed, so it is kept. End it on the product page.`);
    else d.prepare(`DELETE FROM listing_targets WHERE product_id = ? AND account_id = ?`).run(id, t.account_id);
  }
  try {
    const tp = JSON.parse(String(f.get("target_prices") || "{}")) as Record<string, { price?: number; pct?: string; gbp?: string }>;
    const cur = d.prepare(`SELECT overrides FROM listing_targets WHERE product_id = ? AND account_id = ?`);
    const upd = d.prepare(`UPDATE listing_targets SET overrides = ? WHERE product_id = ? AND account_id = ?`);
    for (const [acc, t] of Object.entries(tp)) {
      const aid = Number(acc);
      if (!aid || !targets.includes(aid) || !(t.price && t.price > 0)) continue;
      const old = (cur.get(id, aid) as { overrides: string | null } | undefined)?.overrides;
      const o = { ...(old ? JSON.parse(old) : {}), price: t.price.toFixed(2), ...(t.pct ? { target_pct: String(t.pct) } : {}), ...(t.gbp ? { target_gbp: String(t.gbp) } : {}) };
      // Prices kept for each variation go with the price they were kept with.
      if (t.pct || t.gbp || (old && Number(JSON.parse(old).price) !== Number(o.price))) delete o.sku_prices;
      upd.run(JSON.stringify(o), id, aid);
    }
  } catch {
    /* no targets */
  }
  // New screenshots and the pasted text, added to the ones kept.
  {
    const refs = p.ref_images ? (JSON.parse(p.ref_images) as string[]) : [];
    for (const file of files(f, "ref_shots").slice(0, 12)) {
      const n = await saveImage(Buffer.from(await file.arrayBuffer()));
      if (n) refs.push(n);
    }
    for (const n of f.getAll("ref_room").map(String).filter(Boolean)) {
      const c = await copyFile(n);
      if (c) refs.push(c);
    }
    d.prepare(`UPDATE products SET ref_images = ?, ref_text = ? WHERE id = ?`).run(refs.length ? JSON.stringify(refs.slice(-12)) : null, str(f, "ref_text"), id);
  }
  // The listings are written again from the changed facts.
  await runAi(id);
  if (warnings.length) d.prepare(`UPDATE products SET ai_error = COALESCE(ai_error || ' ', '') || ? WHERE id = ?`).run(warnings.join(" "), id);
  revalidatePath(`/products/${id}`);
  redirect(`/products/${id}?saved=1`);
}

export async function regenerate(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  const extra = str(f, "notes");
  if (extra !== null) db().prepare(`UPDATE products SET notes = ? WHERE id = ?`).run(extra, id);
  const choice = readPromptChoice(f);
  if (choice) db().prepare(`UPDATE products SET prompt_choice = ? WHERE id = ?`).run(JSON.stringify(choice), id);
  const cat = readProductCategory(f);
  if (cat !== undefined) db().prepare(`UPDATE products SET category_id = ? WHERE id = ?`).run(cat, id);
  addLastPhoto(id, await saveSizeChart(id, f));
  await runAi(id);
  revalidatePath(`/products/${id}`);
}

export async function updateProduct(f: FormData) {
  const user = await requireUser();
  const id = Number(f.get("id"));
  const sku = str(f, "sku");
  if (!sku) return;
  const clash = db().prepare(`SELECT id FROM products WHERE sku = ? AND id != ?`).get(sku, id);
  if (clash) redirect(`/products/${id}?error=${encodeURIComponent(`SKU ${sku} is already used`)}`);
  db()
    .prepare(
      `UPDATE products SET sku = ?, title = ?, supplier_id = ?, supplier_sku = ?, cost_price = ?, sell_price = ?,
       stock_location = ?, weight_g = ?, updated_at = datetime('now') WHERE id = ?`,
    )
    .run(sku, str(f, "title"), num(f, "supplier_id"), str(f, "supplier_sku"), num(f, "cost_price"), num(f, "sell_price"), str(f, "stock_location"), num(f, "weight_g"), id);
  if (f.has("ship_cost")) db().prepare(`UPDATE products SET ship_cost = ? WHERE id = ?`).run(num(f, "ship_cost"), id);
  const newQty = num(f, "stock_qty");
  const cur = (db().prepare(`SELECT stock_qty FROM products WHERE id = ?`).get(id) as { stock_qty: number }).stock_qty;
  if (newQty !== null && String(f.get("stock_qty")).trim() !== f.get("stock_was") && Math.round(newQty) !== cur) moveStock(id, Math.round(newQty) - cur, "stock count", null, user.id);
  linkUnmatchedItems(id, sku);
  revalidatePath(`/products/${id}`);
  revalidatePath("/");
}

export async function addPhotos(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  const p = getProduct(id);
  if (!p) return;
  const images = [...p.images];
  for (const file of files(f, "photos")) {
    const name = await saveImage(Buffer.from(await file.arrayBuffer()));
    if (name) images.push(name);
  }
  db().prepare(`UPDATE products SET images = ? WHERE id = ?`).run(JSON.stringify(images), id);
  revalidatePath(`/products/${id}`);
}

export async function removePhoto(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  const name = String(f.get("name"));
  const p = getProduct(id);
  if (!p) return;
  db().prepare(`UPDATE products SET images = ? WHERE id = ?`).run(JSON.stringify(p.images.filter((n) => n !== name)), id);
  // A removed photo also leaves every colour's Variation photos.
  if (p.colour_photos) {
    const map = withoutPhoto(parseColourPhotos(p.colour_photos), name);
    db().prepare(`UPDATE products SET colour_photos = ? WHERE id = ?`).run(Object.keys(map).length ? JSON.stringify(map) : null, id);
  }
  revalidatePath(`/products/${id}`);
}

export async function saveListing(productId: number, channel: string, data: unknown, status: "draft" | "approved") {
  await requireUser();
  if (!isChannel(channel) && !channel.startsWith("c_")) throw new Error("Unknown channel");
  db()
    .prepare(
      `INSERT INTO listings (product_id, channel, data, status) VALUES (?, ?, ?, ?)
       ON CONFLICT(product_id, channel) DO UPDATE SET data = excluded.data, status = excluded.status, updated_at = datetime('now')`,
    )
    .run(productId, channel, JSON.stringify(data), status);
  db().prepare(`UPDATE products SET updated_at = datetime('now') WHERE id = ?`).run(productId);
  // An approved title gets its per-account versions now, so the account pages show them before publishing.
  if (status === "approved") await ensureTitleVariants(productId, channel);
  revalidatePath(`/products/${productId}`);
}

export async function deleteProduct(f: FormData) {
  await requireUser();
  db().prepare(`DELETE FROM products WHERE id = ?`).run(Number(f.get("id")));
  redirect("/products");
}

/** "Socks World" -> "SW" */
function initials(name: string) {
  return name.split(/[^A-Za-z0-9]+/).filter(Boolean).map((w) => w[0]).join("").toUpperCase();
}

export async function saveSupplier(f: FormData) {
  await requireUser();
  const id = num(f, "id");
  const name = str(f, "name");
  if (!name) return;
  // Cut-off time and when-to-send are set on the Purchase orders page; keep them when the form leaves them out.
  const old = id ? (db().prepare(`SELECT cutoff_time, order_mode FROM suppliers WHERE id = ?`).get(id) as { cutoff_time: string | null; order_mode: string } | undefined) : undefined;
  const mode = f.has("order_mode") ? (f.get("order_mode") === "instant" ? "instant" : "cutoff") : old?.order_mode ?? "cutoff";
  const cutoff = f.has("cutoff_time") ? str(f, "cutoff_time") : old?.cutoff_time ?? null;
  const via = ["email", "whatsapp", "both", "webstore"].includes(String(f.get("send_via"))) ? String(f.get("send_via")) : "email";
  const ful = f.get("fulfilment") === "delivery" ? "delivery" : "collection";
  const code = (str(f, "short_code") || initials(name)).toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8) || null;
  const vals = [name, str(f, "contact_name"), str(f, "email"), str(f, "phone"), str(f, "address"), cutoff, str(f, "notes"), num(f, "template_id"), mode,
    code, str(f, "whatsapp"), via, str(f, "webstore_url"), ful,
    ["list", "shopify", "quick", "custom"].includes(String(f.get("basket_mode"))) ? String(f.get("basket_mode")) : "list", str(f, "basket_url")];
  if (id) {
    db()
      .prepare(`UPDATE suppliers SET name=?, contact_name=?, email=?, phone=?, address=?, cutoff_time=?, notes=?, template_id=?, order_mode=?, short_code=?, whatsapp=?, send_via=?, webstore_url=?, fulfilment=?, basket_mode=?, basket_url=? WHERE id=?`)
      .run(...vals, id);
  } else {
    db()
      .prepare(`INSERT INTO suppliers (name, contact_name, email, phone, address, cutoff_time, notes, template_id, order_mode, short_code, whatsapp, send_via, webstore_url, fulfilment, basket_mode, basket_url) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(...vals);
  }
  redirect("/suppliers");
}

export async function deleteSupplier(f: FormData) {
  await requireUser();
  db().prepare(`DELETE FROM suppliers WHERE id = ?`).run(Number(f.get("id")));
  redirect("/suppliers");
}

export async function logout() {
  (await cookies()).delete(COOKIE);
  redirect("/login");
}

export async function setTargets(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  const chosen = new Set(f.getAll("account_ids").map(Number).filter(Boolean));
  const d = db();
  d.transaction(() => {
    const existing = d.prepare(`SELECT account_id, status FROM listing_targets WHERE product_id = ?`).all(id) as { account_id: number; status: string }[];
    for (const e of existing) {
      // Keep accounts it is already live on; only unpicked, unpublished ones are removed.
      if (!chosen.has(e.account_id) && e.status !== "listed") {
        d.prepare(`DELETE FROM listing_targets WHERE product_id = ? AND account_id = ?`).run(id, e.account_id);
      }
    }
    const ins = d.prepare(`INSERT OR IGNORE INTO listing_targets (product_id, account_id) VALUES (?, ?)`);
    // Picking an account here takes the product back if it had been left off that account's waiting list.
    const unskip = d.prepare(`DELETE FROM backlog_skips WHERE product_id = ? AND account_id = ?`);
    for (const a of chosen) {
      ins.run(id, a);
      unskip.run(id, a);
    }
  })();
  await ensureTitleVariants(id);
  revalidatePath(`/products/${id}`);
}

export async function saveAccount(f: FormData) {
  await requireAdmin();
  const id = num(f, "id");
  const channel = str(f, "channel");
  const name = str(f, "name");
  if (!channel || !name || !(MARKETPLACES.some((m) => m.key === channel) || listCustomChannels().some((c) => c.key === channel))) return;
  const owner = num(f, "owner_user_id");
  if (id) {
    db().prepare(`UPDATE accounts SET channel = ?, name = ?, owner_user_id = ?, active = ? WHERE id = ?`).run(channel, name, owner, f.get("active") === "on" ? 1 : 0, id);
  } else {
    // New accounts get every saved listing automatically once they are connected.
    db().prepare(`INSERT INTO accounts (channel, name, owner_user_id, defaults) VALUES (?, ?, ?, ?)`).run(channel, name, owner, JSON.stringify({ auto_backlog: "1" }));
  }
  redirect("/accounts");
}

export async function deleteAccount(f: FormData) {
  await requireAdmin();
  const id = Number(f.get("id"));
  // Its orders stay, and still have to count as Temu's when buyers' details are erased.
  db().prepare(`UPDATE orders SET channel_label = 'Temu' WHERE account_id IN (SELECT id FROM accounts WHERE id = ? AND channel = 'temu')`).run(id);
  db().prepare(`DELETE FROM accounts WHERE id = ?`).run(id);
  redirect("/accounts");
}

export async function addUser(f: FormData) {
  const me = await requireAdmin();
  const name = str(f, "name");
  const username = str(f, "username");
  const password = String(f.get("password") || "");
  if (!name || !username) redirect("/people?error=short");
  const problem = passwordProblem(password, username);
  if (problem) redirect(`/people?msg=${encodeURIComponent(problem)}`);
  if (db().prepare(`SELECT 1 FROM users WHERE username = ?`).get(username)) redirect("/people?error=taken");
  // A password set by someone else must be changed by its owner at first login.
  db().prepare(`INSERT INTO users (name, username, password_hash, is_admin, see_buyers, password_changed_at, must_change_password) VALUES (?, ?, ?, ?, ?, datetime('now'), 1)`)
    .run(name, username, hashPassword(password), f.get("is_admin") === "on" ? 1 : 0, f.get("see_buyers") === "on" ? 1 : 0);
  await audit("person_added", me, `${username}${f.get("is_admin") === "on" ? ", admin" : f.get("see_buyers") === "on" ? ", can see buyers' details" : ""}`);
  redirect("/people?ok=1");
}

export async function changePassword(f: FormData) {
  const me = await requireUser();
  const id = Number(f.get("id"));
  if (id !== me.id && !me.is_admin) redirect("/people");
  const password = String(f.get("password") || "");
  const target = db().prepare(`SELECT username FROM users WHERE id = ?`).get(id) as { username: string } | undefined;
  const problem = passwordProblem(password, target?.username);
  if (problem) redirect(`/people?msg=${encodeURIComponent(problem)}`);
  setPassword(id, hashPassword(password));
  await audit("password_changed", me, id === me.id ? "" : `For ${target?.username ?? id}`);
  // Reset by an admin: the person picks their own at next login.
  if (id !== me.id) db().prepare(`UPDATE users SET must_change_password = 1 WHERE id = ?`).run(id);
  redirect("/people?ok=1");
}

export async function changeOwnPassword(f: FormData) {
  const me = await requireUser();
  const u = secUser(me.id)!;
  const back = (e: string) => redirect(`/change-password?error=${encodeURIComponent(e)}`);
  if (!checkPassword(String(f.get("current") || ""), u.password_hash)) back("The current password is not right.");
  const password = String(f.get("password") || "");
  if (password !== String(f.get("password2") || "")) back("The two new passwords are different.");
  const problem = passwordProblem(password, u.username);
  if (problem) back(problem);
  if (checkPassword(password, u.password_hash)) back("Choose a password you have not used before.");
  setPassword(me.id, hashPassword(password));
  await audit("password_changed", me);
  redirect("/?pw=1");
}

export async function resetTwoStepAction(f: FormData) {
  const me = await requireAdmin();
  const id = Number(f.get("id"));
  if (id === me.id) redirect("/people");
  resetTotp(id);
  await audit("twostep_reset", me, `For ${secUser(id)?.username ?? id}`);
  redirect("/people?ok=1");
}

/** Lets a person see buyers' details, or stops them. Admins always can. */
export async function setSeeBuyersAction(f: FormData) {
  const me = await requireAdmin();
  const id = Number(f.get("id"));
  const on = f.get("on") === "1";
  db().prepare(`UPDATE users SET see_buyers = ? WHERE id = ? AND is_admin = 0`).run(on ? 1 : 0, id);
  await audit("access_changed", me, `${secUser(id)?.username ?? id}: ${on ? "can" : "cannot"} see buyers' details`);
  redirect("/people?ok=1");
}

export async function deleteUser(f: FormData) {
  const me = await requireAdmin();
  const id = Number(f.get("id"));
  if (id === me.id) redirect("/people");
  const gone = secUser(id)?.username ?? String(id);
  db().prepare(`DELETE FROM users WHERE id = ?`).run(id);
  await audit("person_removed", me, gone);
  redirect("/people");
}
