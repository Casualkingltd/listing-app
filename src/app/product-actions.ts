"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/users";
import { createVariants, deleteVariant, listVariants, updateVariant } from "@/lib/variants";
import { approveSkus, renameSku, shopCode, uniqueSku, withCode } from "@/lib/skus";
import { addCustomChannel, deleteCustomChannel, deletePrompt, PROMPT_DEFAULTS, savePrompt, type PromptDefaults } from "@/lib/prompts";

const enc = encodeURIComponent;
const s = (f: FormData, k: string) => {
  const v = f.get(k);
  return typeof v === "string" && v.trim() ? v.trim() : null;
};
const n = (f: FormData, k: string) => {
  const v = s(f, k);
  if (v == null) return null;
  const x = Number(v.replace(/[£,]/g, ""));
  return Number.isFinite(x) ? x : null;
};

// ---------- Photos ----------

export async function setChannelMainAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  const map: Record<string, string> = {};
  for (const [k, v] of f.entries()) {
    const m = k.match(/^main_(.+)$/);
    if (m && typeof v === "string" && v) map[m[1]] = v;
  }
  db().prepare(`UPDATE products SET channel_main = ? WHERE id = ?`).run(JSON.stringify(map), id);
  revalidatePath(`/products/${id}`);
}

// ---------- Variations ----------

export async function createVariantsAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  const options: { name: string; values: string[] }[] = [];
  for (let i = 1; i <= 3; i++) {
    const name = s(f, `opt_name_${i}`);
    const values = (s(f, `opt_values_${i}`) ?? "").split(/[,\n]/);
    if (name) options.push({ name, values });
  }
  let msg = "";
  try {
    const made = createVariants(id, options);
    msg = made ? `Added ${made} variation(s). Set each one's supplier code, price and stock below.` : "Those variations already exist.";
  } catch (e) {
    msg = e instanceof Error ? e.message : String(e);
  }
  redirect(`/products/${id}?msg=${enc(msg)}#variations`);
}

export async function saveVariantsAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  let msg = "Variations saved.";
  for (const v of listVariants(id)) {
    if (!f.has(`sku_${v.id}`)) continue;
    try {
      updateVariant(v.id, {
        sku: s(f, `sku_${v.id}`) ?? v.sku,
        supplier_sku: s(f, `supplier_sku_${v.id}`),
        sell_price: n(f, `price_${v.id}`),
        cost_price: n(f, `cost_${v.id}`),
        stock_location: s(f, `row_${v.id}`),
      });
    } catch (e) {
      msg = e instanceof Error ? e.message : String(e);
    }
  }
  redirect(`/products/${id}?msg=${enc(msg)}#variations`);
}

export async function deleteVariantAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  deleteVariant(Number(f.get("variant_id")));
  redirect(`/products/${id}#variations`);
}

// ---------- Prompts and channels ----------

export async function savePromptAction(f: FormData) {
  await requireUser();
  const kind = f.get("kind") === "category" ? "category" : "channel";
  const channel = s(f, "channel");
  const name = s(f, "name");
  const tab = kind === "category" ? "category" : channel;
  if (!name) redirect(`/prompts?tab=${tab}&error=${enc("Give the prompt a name.")}`);
  const defaults: PromptDefaults = {};
  for (const d of PROMPT_DEFAULTS) {
    const v = s(f, `d_${d.key}`);
    if (v) defaults[d.key] = v;
  }
  const required = (s(f, "required") ?? "").split(/[,\n]/).map((x) => x.trim()).filter(Boolean);
  const id = savePrompt({ id: Number(f.get("id")) || null, kind, channel, name, body: s(f, "body") ?? "", defaults, required });
  redirect(`/prompts?tab=${tab}&saved=${id}`);
}

export async function deletePromptAction(f: FormData) {
  await requireUser();
  deletePrompt(Number(f.get("id")));
  redirect(`/prompts?tab=${s(f, "tab") ?? ""}`);
}

export async function addChannelAction(f: FormData) {
  await requireUser();
  const label = s(f, "label");
  if (!label) redirect(`/prompts?error=${enc("Give the channel a name.")}`);
  const key = addCustomChannel(label, n(f, "title_limit"));
  redirect(`/prompts?tab=${key}&saved=channel`);
}

export async function deleteChannelAction(f: FormData) {
  await requireUser();
  deleteCustomChannel(String(f.get("key")));
  redirect(`/prompts`);
}

// ---------- SKU approval ----------

export async function approveSkusAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  const variants: Record<number, string> = {};
  for (const [k, v] of f.entries()) {
    const m = k.match(/^vsku_(\d+)$/);
    if (m && typeof v === "string") variants[Number(m[1])] = v;
  }
  let msg = "SKUs approved. Now check each channel's listing below, change anything you need, and approve it.";
  let bad = "";
  try {
    approveSkus(id, s(f, "sku") ?? "", variants);
  } catch (e) {
    msg = e instanceof Error ? e.message : String(e);
    bad = "&bad=1";
  }
  redirect(`/products/${id}?skumsg=${enc(msg)}${bad}#${bad ? "skus" : "preview"}`);
}

export async function suggestSkuAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  const p = db().prepare(`SELECT supplier_id, master FROM products WHERE id = ?`).get(id) as { supplier_id: number | null; master: string | null } | undefined;
  const words = p?.master ? (JSON.parse(p.master).sku_words as string | undefined) : undefined;
  if (p && words) renameSku(id, uniqueSku(withCode(shopCode(p.supplier_id), words), id));
  redirect(`/products/${id}#skus`);
}
