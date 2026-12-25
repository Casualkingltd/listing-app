import { type NextRequest } from "next/server";
import { goTo } from "@/lib/goTo";
import { currentUser } from "@/lib/users";
import { appUrl, log } from "@/lib/connectors/common";
import { amazonFinishAuth } from "@/lib/connectors/amazon";
import { ebayFinishAuth } from "@/lib/connectors/ebay";
import { etsyFinishAuth } from "@/lib/connectors/etsy";
import { tiktokFinishAuth } from "@/lib/connectors/tiktok";

export const dynamic = "force-dynamic";

// eBay and Etsy send the browser back here after the seller agrees.
export async function GET(req: NextRequest, { params }: { params: Promise<{ channel: string }> }) {
  const { channel } = await params;
  const me = await currentUser();
  if (!me) return goTo("/login");
  if (!me.is_admin) return goTo("/?denied=1");
  let saved: { state: string; id: number; verifier: string } | null = null;
  try {
    saved = JSON.parse(req.cookies.get("connect")?.value || "null");
  } catch {}
  const q = req.nextUrl.searchParams;
  const to = (path: string) => {
    const r = goTo(path);
    r.cookies.delete({ name: "connect", path: "/connect" });
    return r;
  };
  if (!saved || q.get("state") !== saved.state) return to(`/accounts?error=${encodeURIComponent("The sign-in timed out or came from somewhere else. Press Connect again.")}`);
  const code = q.get("code") || q.get("spapi_oauth_code") || q.get("auth_code");
  if (!code) return to(`/accounts/${saved.id}?error=${encodeURIComponent(q.get("error_description") || q.get("error") || "Sign-in was cancelled.")}`);
  try {
    let said: string | null = null;
    if (channel === "ebay") said = await ebayFinishAuth(saved.id, code);
    else if (channel === "etsy") await etsyFinishAuth(saved.id, code, saved.verifier);
    else if (channel === "amazon") await amazonFinishAuth(saved.id, code, q.get("selling_partner_id") || "", `${appUrl()}/connect/amazon/callback`);
    else if (channel === "tiktok") await tiktokFinishAuth(saved.id, code);
    else throw new Error("Unknown marketplace");
    log(saved.id, "connect", "Connected");
    return to(`/accounts/${saved.id}?connected=1${said ? `&msg=${encodeURIComponent(said)}` : ""}`);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    log(saved.id, "connect", msg, false);
    return to(`/accounts/${saved.id}?error=${encodeURIComponent(msg)}`);
  }
}
