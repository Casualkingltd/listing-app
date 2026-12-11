"use server";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/users";
import { saveEbayKeys } from "@/lib/ebayKeys";
import { ebayTestKeys } from "@/lib/connectors/ebay";

const why = (e: unknown) => {
  const m = e instanceof Error ? e.message : String(e);
  return /fetch failed|ENOTFOUND|ECONNREFUSED|ETIMEDOUT/i.test(m) ? "could not reach eBay just now. Try again in a minute." : m;
};

const back = (q: Record<string, string>) => redirect("/settings/integrations/ebay?" + new URLSearchParams(q).toString());

export async function saveEbayKeysAction(f: FormData) {
  await requireAdmin();
  const v = (k: string) => (typeof f.get(k) === "string" ? String(f.get(k)) : undefined);
  saveEbayKeys({ client_id: v("client_id"), dev_id: v("dev_id"), client_secret: v("client_secret"), runame: v("runame") });
  let test = "";
  try {
    test = await ebayTestKeys();
  } catch (e) {
    back({ saved: "1", err: why(e) });
  }
  back({ saved: "1", ok: test });
}

export async function testEbayKeysAction() {
  await requireAdmin();
  let msg = "";
  try {
    msg = await ebayTestKeys();
  } catch (e) {
    back({ err: why(e) });
  }
  back({ ok: msg });
}
