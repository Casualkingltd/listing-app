"use server";

import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/users";
import { addCompetitor, applyPrice, removeCompetitor, runRule, saveRule, setManualPrice, targetPrice, getWatched, unwatchSku, watchSku } from "@/lib/competitors";
import { assertPublic } from "@/lib/watch";

const enc = encodeURIComponent;
const go = (id: number | string, msg?: string, bad = false) => redirect(`/price-watch?sku=${id}${msg ? `&msg=${enc(msg)}` : ""}${bad ? "&bad=1" : ""}#rule`);
const num = (f: FormData, k: string) => {
  const v = String(f.get(k) ?? "").replace(/[£,\s]/g, "");
  if (!v) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

export async function watchSkuAction(f: FormData) {
  await requireUser();
  const sku = String(f.get("sku") ?? "").trim();
  const p = db().prepare(`SELECT id FROM products WHERE sku = ? COLLATE NOCASE`).get(sku) as { id: number } | undefined;
  if (!p) redirect(`/price-watch?msg=${enc(`No product with SKU ${sku}.`)}&bad=1`);
  watchSku(p!.id);
  go(p!.id, "Now add your competitors' links below.");
}

export async function unwatchSkuAction(f: FormData) {
  await requireUser();
  unwatchSku(Number(f.get("id")));
  redirect(`/price-watch?msg=${enc("Stopped watching that SKU.")}`);
}

export async function saveRuleAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  let msg = "Saved.";
  let bad = false;
  try {
    saveRule(id, {
      mode: String(f.get("mode")),
      floor: num(f, "floor"),
      ceiling: num(f, "ceiling"),
      beatBy: num(f, "beat_by") ?? 0,
      beatUnit: String(f.get("beat_unit")),
      matchPostage: f.get("match_postage") === "on",
      everyHours: num(f, "every_hours") ?? 6,
    });
  } catch (e) {
    msg = e instanceof Error ? e.message : String(e);
    bad = true;
  }
  go(id, msg, bad);
}

export async function addCompetitorsAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  const links = String(f.get("urls") ?? "").split(/\s+/).map((x) => x.trim()).filter(Boolean);
  const problems: string[] = [];
  let added = 0;
  for (const l of links) {
    try {
      await assertPublic(l);
      addCompetitor(id, l, links.length === 1 ? String(f.get("label") ?? "").trim() || null : null);
      added++;
    } catch (e) {
      problems.push(`${l}: ${e instanceof Error ? e.message : e}`);
    }
  }
  go(id, `Added ${added} competitor link(s).${problems.length ? ` Not added: ${problems.join(" | ")}` : " Press Check now to read their prices."}`, !!problems.length && !added);
}

export async function removeCompetitorAction(f: FormData) {
  await requireUser();
  removeCompetitor(Number(f.get("cid")));
  go(Number(f.get("id")), "Removed.");
}

export async function manualPriceAction(f: FormData) {
  await requireUser();
  setManualPrice(Number(f.get("cid")), num(f, "price"), num(f, "postage"));
  go(Number(f.get("id")), "Price saved.");
}

export async function checkNowAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  const r = await runRule(id, f.get("apply") === "1" ? { apply: true } : {});
  go(id, r?.note ?? "Checked.");
}

export async function useSuggestedAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  const w = getWatched(id);
  const t = w && targetPrice(w);
  if (!t?.price) go(id, "No suggested price yet.", true);
  const r = await applyPrice(id, t!.price!, t!.note);
  go(id, r.changed ? `Price set to £${t!.price!.toFixed(2)}${r.pushed ? ` and sent to ${r.pushed} live listing(s)` : ""}.${r.errors.length ? ` Problems: ${r.errors.join("; ")}` : ""}` : "Your price is already that.");
}
