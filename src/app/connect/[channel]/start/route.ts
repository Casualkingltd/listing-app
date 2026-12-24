import crypto from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { goTo } from "@/lib/goTo";
import { currentUser } from "@/lib/users";
import { getAccount } from "@/lib/connectors/common";
import { ebayAuthUrl, ebayConfigured } from "@/lib/connectors/ebay";
import { etsyAuthStart, etsyConfigured } from "@/lib/connectors/etsy";
import { amazonAuthUrl, amazonOAuthReady } from "@/lib/connectors/amazon";
import { tiktokAuthUrl, tiktokConfigured } from "@/lib/connectors/tiktok";

export const dynamic = "force-dynamic";

// Sends the browser to eBay or Etsy to sign in to one selling account.
export async function GET(req: NextRequest, { params }: { params: Promise<{ channel: string }> }) {
  const { channel } = await params;
  const back = (msg: string, id?: number) => goTo(`/accounts${id ? `/${id}` : ""}?error=${encodeURIComponent(msg)}`);
  const me = await currentUser();
  if (!me) return goTo("/login");
  if (!me.is_admin) return goTo("/?denied=1");
  const id = Number(req.nextUrl.searchParams.get("account"));
  const a = getAccount(id);
  if (!a || a.channel !== channel) return back("Account not found.");
  const state = crypto.randomBytes(16).toString("hex");
  let url: string;
  let verifier = "";
  if (channel === "ebay") {
    if (!ebayConfigured()) return back("eBay keys are not set up yet. Enter them on Settings → Channels and integration → eBay keys.", id);
    url = ebayAuthUrl(state);
  } else if (channel === "etsy") {
    if (!etsyConfigured()) return back("Etsy app key is not set up yet (ETSY_API_KEY).", id);
    try {
      ({ url, verifier } = etsyAuthStart(state));
    } catch (e) {
      return back(e instanceof Error ? e.message : String(e), id);
    }
  } else if (channel === "amazon") {
    if (!amazonOAuthReady()) return back("Amazon app keys are not set up yet (AMAZON_LWA_CLIENT_ID, AMAZON_LWA_CLIENT_SECRET, AMAZON_APP_ID).", id);
    url = amazonAuthUrl(state);
  } else if (channel === "tiktok") {
    if (!tiktokConfigured()) return back("TikTok Shop app keys are not set up yet (TIKTOK_APP_KEY, TIKTOK_APP_SECRET, TIKTOK_SERVICE_ID).", id);
    url = tiktokAuthUrl(state);
  } else return back("This marketplace connects from its account page.", id);
  const res = NextResponse.redirect(url);
  res.cookies.set("connect", JSON.stringify({ state, id, verifier }), { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 900, path: "/connect" });
  return res;
}
