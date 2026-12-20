"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/users";
import {
  addCompetitor, applyAccountPrice, clearAccountPrice, getWatched, removeCompetitor, runRule, saveAccountRule, saveRule,
  saveRepriceSettings, setCompetitorMarketplace, setFloor, setManualPrice, targetFor, unwatchSku, watchSku,
} from "@/lib/competitors";
import { assertPublic } from "@/lib/watch";

const enc = encodeURIComponent;
const go = (id: number | string, msg?: string, bad = false) => redirect(`/price-watch?sku=${id}${msg ? `&msg=${enc(msg)}` : ""}${bad ? "&bad=1" : ""}#rule`);
const num = (f: FormData, k: string) => {
  const v = String(f.get(k) ?? "").replace(/[£,\s]/g, "");
  if (!v) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function productBySku(sku: string) {
  return db().prepare(`SELECT id FROM products WHERE sku = ? COLLATE NOCASE`).get(sku.trim()) as { id: number } | undefined;
}

export async function watchSkuAction(f: FormData) {
  await requireUser();
  const sku = String(f.get("sku") ?? "").trim();
  const p = productBySku(sku);
  if (!p) redirect(`/price-watch?msg=${enc(`No product with SKU ${sku}.`)}&bad=1`);
  const id = watchSku(p!.id);
  go(id, id !== p!.id ? "Watching the whole product (every size and colour shares one price on each account). Set your lowest price below." : "Set your lowest price below, then add competitor links or let the AI check the market.");
}

/** Home → Price check: a SKU and the lowest price, then the first check starts in the background. */
export async function quickWatchAction(f: FormData) {
  await requireUser();
  const sku = String(f.get("sku") ?? "").trim();
  const floor = num(f, "floor");
  const p = productBySku(sku);
  const back = (msg: string, bad = false) => redirect(`/?pc=${enc(msg)}${bad ? "&pcbad=1" : ""}#price-check`);
  if (!p) back(`No product with SKU ${sku}.`, true);
  const id = watchSku(p!.id);
  try {
    setFloor(id, floor);
  } catch (e) {
    back(errText(e), true);
  }
  // The first check (links and the AI market search) can take a minute: it runs on its own.
  void runRule(id, { market: true }).catch((e) => console.error("[price check]", e));
  revalidatePath("/");
  back(`${sku}: ${floor != null ? `lowest price £${floor.toFixed(2)}` : "lowest price is the profit floor"}. Checking competitors now; prices for each account change here in a minute or two.`);
}

/** Home → Price check: change just the lowest price. */
export async function quickFloorAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  const floor = num(f, "floor");
  try {
    setFloor(id, floor);
  } catch (e) {
    redirect(`/?pc=${enc(errText(e))}&pcbad=1#price-check`);
  }
  redirect(`/?pc=${enc(floor != null ? `Lowest price set to £${floor.toFixed(2)}.` : "Lowest price is the profit floor again.")}#price-check`);
}

/** Home → Price check settings: minimum profit and beat-by for every SKU. */
export async function repriceSettingsAction(f: FormData) {
  await requireUser();
  try {
    saveRepriceSettings(num(f, "min_profit") ?? 2, num(f, "beat_by") ?? 0.05);
  } catch (e) {
    redirect(`/?pc=${enc(errText(e))}&pcbad=1#price-check`);
  }
  redirect(`/?pc=${enc("Saved. Every SKU uses these from the next check.")}#price-check`);
}

export async function turnOnAction(f: FormData) {
  await requireUser();
  const id = watchSku(Number(f.get("id")));
  void runRule(id).catch((e) => console.error("[price check]", e));
  go(id, "Price check is on again for this SKU.");
}

export async function unwatchSkuAction(f: FormData) {
  await requireUser();
  unwatchSku(Number(f.get("id")));
  go(Number(f.get("id")), "Price check is off for this SKU. Each account goes back to its normal price the next time it is published.");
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
      useAi: f.get("use_ai") === "on",
      aiEveryHours: num(f, "ai_every_hours") ?? 24,
    });
  } catch (e) {
    msg = errText(e);
    bad = true;
  }
  go(id, msg, bad);
}

export async function saveAccountRuleAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  const account = Number(f.get("account"));
  try {
    saveAccountRule(id, account, { enabled: f.get("enabled") === "on", floor: num(f, "floor"), ceiling: num(f, "ceiling") });
  } catch (e) {
    go(id, errText(e), true);
  }
  go(id, "Saved for that account.");
}

/** Use the suggested price on one account, or on every account (account = "all"). */
export async function useAccountPriceAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  const which = String(f.get("account") ?? "");
  const back = String(f.get("back") ?? "") === "home";
  const w = getWatched(id);
  if (!w) go(id, "Not watched.", true);
  const out: string[] = [];
  for (const a of w!.accounts.filter((a) => a.enabled && (which === "all" || String(a.account_id) === which))) {
    const t = targetFor(w!, a);
    if (t.price == null) continue;
    try {
      const r = await applyAccountPrice(id, a.account_id, t.price, `${t.note} (Use pressed)`);
      if (r.changed) out.push(`${a.name} £${t.price.toFixed(2)}${r.pushed ? " (sent)" : ""}${r.error ? ` — problem: ${r.error}` : ""}`);
    } catch (e) {
      out.push(`${a.name}: ${errText(e)}`);
    }
    db().prepare(`UPDATE price_rule_accounts SET note = ? WHERE product_id = ? AND account_id = ?`).run(t.note, id, a.account_id);
  }
  const msg = out.length ? `New prices: ${out.join("; ")}.` : "Prices are already right.";
  if (back) redirect(`/?pc=${enc(`${w!.sku}: ${msg}`)}#price-check`);
  go(id, msg);
}

/** Puts one account back on its normal price. */
export async function resetAccountPriceAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  clearAccountPrice(id, Number(f.get("account")));
  go(id, "That account is back on its normal price (sent with the next publish).");
}

export async function addCompetitorsAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  const links = String(f.get("urls") ?? "").split(/\s+/).map((x) => x.trim()).filter(Boolean);
  const marketplace = String(f.get("marketplace") ?? "auto");
  const problems: string[] = [];
  let added = 0;
  for (const l of links) {
    try {
      await assertPublic(l);
      addCompetitor(id, l, links.length === 1 ? String(f.get("label") ?? "").trim() || null : null, marketplace);
      added++;
    } catch (e) {
      problems.push(`${l}: ${errText(e)}`);
    }
  }
  go(id, `Added ${added} competitor link(s).${problems.length ? ` Not added: ${problems.join(" | ")}` : " Press Check now to read their prices."}`, !!problems.length && !added);
}

export async function competitorMarketplaceAction(f: FormData) {
  await requireUser();
  setCompetitorMarketplace(Number(f.get("cid")), String(f.get("marketplace") ?? ""));
  go(Number(f.get("id")), "Saved.");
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
  const r = await runRule(id, { market: f.get("market") === "1" });
  go(id, r?.note ?? "Checked.");
}
