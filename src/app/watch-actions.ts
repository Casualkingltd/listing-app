"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/users";
import { assertPublic, checkSite, deleteSite, normaliseUrl, saveSite, sendWhatsApp } from "@/lib/watch";
import { sendEmail } from "@/lib/email";

const msgOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
const back = (q: string): never => redirect(`/watch?${q}`);

export async function saveSiteAction(f: FormData) {
  await requireUser();
  const s = (k: string) => String(f.get(k) ?? "");
  let id = 0;
  let bad = "";
  try {
    await assertPublic(normaliseUrl(s("url"))).catch((e) => {
      throw new Error(/ENOTFOUND|EAI_AGAIN/.test(msgOf(e)) ? "That website address could not be found. Check the link." : msgOf(e));
    });
    id = saveSite({
      id: Number(f.get("id")) || undefined,
      name: s("name"),
      url: s("url"),
      notify: s("notify"),
      email: s("email"),
      whatsapp: s("whatsapp"),
      every_min: Number(f.get("every_min")) || 60,
      active: f.get("active") !== "0",
    });
  } catch (e) {
    bad = msgOf(e);
  }
  if (bad) back(`error=${encodeURIComponent(bad)}`);
  if (!f.get("id")) {
    // First look now: records what is already there, so only later additions count as new.
    let q = "";
    try {
      const r = await checkSite(id, { notify: false });
      q = `site=${id}&msg=${encodeURIComponent(`Added. Found ${r.found} products on the page today. From now on, new ones show here and you get an alert.`)}`;
    } catch (e) {
      q = `site=${id}&error=${encodeURIComponent(`Added, but the first look failed: ${msgOf(e)}`)}`;
    }
    back(q);
  }
  revalidatePath("/watch");
  back(`site=${id}&msg=Saved.`);
}

export async function checkSiteAction(f: FormData) {
  await requireUser();
  const id = Number(f.get("id"));
  let q = "";
  try {
    const r = await checkSite(id);
    q = `site=${id}&msg=${encodeURIComponent(r.first ? `First look: ${r.found} products recorded.` : `Checked: ${r.found} products on the page, ${r.fresh} new.`)}`;
  } catch (e) {
    q = `site=${id}&error=${encodeURIComponent(msgOf(e))}`;
  }
  back(q);
}

export async function deleteSiteAction(f: FormData) {
  await requireUser();
  deleteSite(Number(f.get("id")));
  back("msg=Removed.");
}

export async function testAlertAction(f: FormData) {
  await requireUser();
  const how = String(f.get("how"));
  const to = String(f.get("to") ?? "").trim();
  if (!to) back(`error=${encodeURIComponent("Fill in the email address or WhatsApp number first.")}`);
  let q = "";
  try {
    if (how === "whatsapp") await sendWhatsApp(to, "Test from your Listing App: website watch alerts will arrive here.");
    else await sendEmail({ to, subject: "Test: website watch alerts", html: "<p>Website watch alerts from your Listing App will arrive here.</p>", text: "Website watch alerts from your Listing App will arrive here." });
    q = `msg=${encodeURIComponent(`Test ${how === "whatsapp" ? "WhatsApp" : "email"} sent to ${to}.`)}`;
  } catch (e) {
    q = `error=${encodeURIComponent(msgOf(e))}`;
  }
  back(q);
}
