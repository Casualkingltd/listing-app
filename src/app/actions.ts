"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { db } from "@/lib/db";
import { saveImage } from "@/lib/images";
import { downloadImage, fetchPage, parseHtml } from "@/lib/source";
import { generateListings } from "@/lib/ai";
import { getProduct, saveGeneration } from "@/lib/products";
import { isChannel } from "@/lib/channels";
import { COOKIE } from "@/lib/auth";
import { hashPassword, requireAdmin, requireUser } from "@/lib/users";
import { MARKETPLACES } from "@/lib/channels";
import { linkUnmatchedItems, moveStock } from "@/lib/orders";

const str = (f: FormData, k: string) => {
  const v = f.get(k);
  return typeof v === "string" && v.trim() ? v.trim() : null;
};
const num = (f: FormData, k: string) => {
  const v = str(f, k);
  if (v === null) return null;
  const n = Number(v.replace(/[£,]/g, ""));
  return Number.isFinite(n) ? n : null;
};
const files = (f: FormData, k: string) =>
  f.getAll(k).filter((x): x is File => typeof x === "object" && "arrayBuffer" in x && x.size > 0);

export type FormState = { error?: string } | undefined;

async function runAi(productId: number) {
  const p = getProduct(productId);
  if (!p) return;
  try {
    const gen = await generateListings({
      sku: p.sku,
      images: p.images,
      sourceText: p.source_text,
      sourceUrl: p.source_url,
      notes: p.notes,
      sellPrice: p.sell_price,
    });
    saveGeneration(productId, gen);
  } catch (e) {
    db()
      .prepare(`UPDATE products SET status = 'error', ai_error = ?, updated_at = datetime('now') WHERE id = ?`)
      .run(e instanceof Error ? e.message : String(e), productId);
  }
}

export async function createProduct(_prev: FormState, f: FormData): Promise<FormState> {
  const user = await requireUser();
  const sku = str(f, "sku") || `SKU-${Date.now().toString(36).toUpperCase()}`;
  if (db().prepare(`SELECT 1 FROM products WHERE sku = ?`).get(sku)) {
    return { error: `SKU ${sku} already exists. Use a different SKU.` };
  }
  const url = str(f, "source_url");
  const notes = str(f, "notes");
  const photos = files(f, "photos");
  const pages = files(f, "page_file");
  if (!url && !notes && !photos.length && !pages.length) {
    return { error: "Add at least one photo, a link, a saved webpage or some notes." };
  }

  const images: string[] = [];
  for (const file of photos) {
    const name = await saveImage(Buffer.from(await file.arrayBuffer()));
    if (name) images.push(name);
  }

  const textParts: string[] = [];
  let pageImages: string[] = [];
  const warnings: string[] = [];
  if (url) {
    try {
      const page = await fetchPage(url);
      textParts.push(page.text);
      pageImages = page.imageUrls;
      if (page.truncated) warnings.push("The page was very long, so only the first part was used.");
    } catch (e) {
      warnings.push(`Could not read the link: ${e instanceof Error ? e.message : e}`);
    }
  }
  for (const file of pages) {
    const page = parseHtml(await file.text(), url || undefined);
    textParts.push(page.text);
    pageImages.push(...page.imageUrls.filter((u) => u.startsWith("http")));
  }
  if (f.get("use_page_images") === "on") {
    for (const u of pageImages.slice(0, Math.max(0, 8 - images.length))) {
      const buf = await downloadImage(u);
      const name = buf && (await saveImage(buf));
      if (name) images.push(name);
    }
  }

  const res = db()
    .prepare(
      `INSERT INTO products (sku, supplier_id, supplier_sku, cost_price, sell_price, stock_qty, stock_location, source_url, source_text, notes, images, status, created_by, photo_mode)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'generating', ?, ?)`,
    )
    .run(
      sku,
      num(f, "supplier_id"),
      str(f, "supplier_sku"),
      num(f, "cost_price"),
      num(f, "sell_price"),
      num(f, "stock_qty") ?? 0,
      str(f, "stock_location"),
      url,
      textParts.join("\n\n---\n\n") || null,
      notes,
      JSON.stringify(images),
      user.id,
      f.get("photo_mode") === "original" ? "original" : "auto",
    );
  const id = Number(res.lastInsertRowid);
  const targets = f.getAll("account_ids").map(Number).filter(Boolean);
  const ins = db().prepare(`INSERT OR IGNORE INTO listing_targets (product_id, account_id) VALUES (?, ?)`);
  for (const a of targets) ins.run(id, a);
  linkUnmatchedItems(id, sku);
  await runAi(id);
  if (warnings.length) {
    db().prepare(`UPDATE products SET ai_error = COALESCE(ai_error || ' ', '') || ? WHERE id = ?`).run(warnings.join(" "), id);
  }
  redirect(`/products/${id}`);
}

export async function regenerate(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  const extra = str(f, "notes");
  if (extra !== null) db().prepare(`UPDATE products SET notes = ? WHERE id = ?`).run(extra, id);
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
  const newQty = num(f, "stock_qty");
  const cur = (db().prepare(`SELECT stock_qty FROM products WHERE id = ?`).get(id) as { stock_qty: number }).stock_qty;
  if (newQty !== null && Math.round(newQty) !== cur) moveStock(id, Math.round(newQty) - cur, "stock count", null, user.id);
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
  revalidatePath(`/products/${id}`);
}

export async function saveListing(productId: number, channel: string, data: unknown, status: "draft" | "approved") {
  await requireUser();
  if (!isChannel(channel)) throw new Error("Unknown channel");
  db()
    .prepare(
      `INSERT INTO listings (product_id, channel, data, status) VALUES (?, ?, ?, ?)
       ON CONFLICT(product_id, channel) DO UPDATE SET data = excluded.data, status = excluded.status, updated_at = datetime('now')`,
    )
    .run(productId, channel, JSON.stringify(data), status);
  db().prepare(`UPDATE products SET updated_at = datetime('now') WHERE id = ?`).run(productId);
  revalidatePath(`/products/${productId}`);
}

export async function deleteProduct(f: FormData) {
  await requireUser();
  db().prepare(`DELETE FROM products WHERE id = ?`).run(Number(f.get("id")));
  redirect("/");
}

export async function saveSupplier(f: FormData) {
  await requireUser();
  const id = num(f, "id");
  const name = str(f, "name");
  if (!name) return;
  const mode = f.get("order_mode") === "instant" ? "instant" : "cutoff";
  const vals = [name, str(f, "contact_name"), str(f, "email"), str(f, "phone"), str(f, "address"), str(f, "cutoff_time"), str(f, "notes"), num(f, "template_id"), mode];
  if (id) {
    db()
      .prepare(`UPDATE suppliers SET name=?, contact_name=?, email=?, phone=?, address=?, cutoff_time=?, notes=?, template_id=?, order_mode=? WHERE id=?`)
      .run(...vals, id);
  } else {
    db()
      .prepare(`INSERT INTO suppliers (name, contact_name, email, phone, address, cutoff_time, notes, template_id, order_mode) VALUES (?,?,?,?,?,?,?,?,?)`)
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
    for (const a of chosen) ins.run(id, a);
  })();
  revalidatePath(`/products/${id}`);
}

export async function saveAccount(f: FormData) {
  await requireUser();
  const id = num(f, "id");
  const channel = str(f, "channel");
  const name = str(f, "name");
  if (!channel || !name || !MARKETPLACES.some((m) => m.key === channel)) return;
  const owner = num(f, "owner_user_id");
  if (id) {
    db().prepare(`UPDATE accounts SET channel = ?, name = ?, owner_user_id = ?, active = ? WHERE id = ?`).run(channel, name, owner, f.get("active") === "on" ? 1 : 0, id);
  } else {
    db().prepare(`INSERT INTO accounts (channel, name, owner_user_id) VALUES (?, ?, ?)`).run(channel, name, owner);
  }
  redirect("/accounts");
}

export async function deleteAccount(f: FormData) {
  await requireUser();
  db().prepare(`DELETE FROM accounts WHERE id = ?`).run(Number(f.get("id")));
  redirect("/accounts");
}

export async function addUser(f: FormData) {
  await requireAdmin();
  const name = str(f, "name");
  const username = str(f, "username");
  const password = String(f.get("password") || "");
  if (!name || !username || password.length < 8) redirect("/people?error=short");
  if (db().prepare(`SELECT 1 FROM users WHERE username = ?`).get(username)) redirect("/people?error=taken");
  db().prepare(`INSERT INTO users (name, username, password_hash, is_admin) VALUES (?, ?, ?, ?)`).run(name, username, hashPassword(password), f.get("is_admin") === "on" ? 1 : 0);
  redirect("/people?ok=1");
}

export async function changePassword(f: FormData) {
  const me = await requireUser();
  const id = Number(f.get("id"));
  if (id !== me.id && !me.is_admin) redirect("/people");
  const password = String(f.get("password") || "");
  if (password.length < 8) redirect("/people?error=short");
  db().prepare(`UPDATE users SET password_hash = ? WHERE id = ?`).run(hashPassword(password), id);
  redirect("/people?ok=1");
}

export async function deleteUser(f: FormData) {
  const me = await requireAdmin();
  const id = Number(f.get("id"));
  if (id === me.id) redirect("/people");
  db().prepare(`DELETE FROM users WHERE id = ?`).run(id);
  redirect("/people");
}
