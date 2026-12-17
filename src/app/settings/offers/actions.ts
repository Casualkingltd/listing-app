"use server";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/users";
import { cleanTiers, getOffers, offerAccounts, saveOffers, syncAllOffers, tierProblems, type Tier } from "@/lib/offers";

const back = (q: Record<string, string>) => redirect("/settings/offers?" + new URLSearchParams(q).toString());

export async function saveOffersAction(f: FormData) {
  await requireAdmin();
  const tiers: Tier[] = [];
  for (let i = 0; i < 8; i++) {
    const qty = String(f.get(`qty_${i}`) ?? "").trim();
    const pct = String(f.get(`pct_${i}`) ?? "").replace("%", "").trim();
    if (qty && pct) tiers.push({ qty: Number(qty), pct: Number(pct) });
  }
  const clean = cleanTiers(tiers);
  const problems = tierProblems(clean);
  if (problems.length) back({ err: problems.join(" ") });
  const off = offerAccounts().filter((a) => !f.get(`acc_${a.id}`)).map((a) => a.id);
  const cur = getOffers();
  saveOffers({
    ...cur,
    on: f.get("on") === "1",
    tiers: clean,
    ebayScope: f.get("ebay_scope") === "listflow" ? "listflow" : "all",
    minMargin: Number(String(f.get("min_margin") ?? "").replace("%", "")) || 0,
    skipLow: f.get("skip_low") === "1",
    off,
  });
  // Send to eBay straight away, so the page shows how it went.
  await syncAllOffers(true);
  back({ saved: "1" });
}

export async function resyncOffersAction() {
  await requireAdmin();
  await syncAllOffers(true);
  back({ synced: "1" });
}
