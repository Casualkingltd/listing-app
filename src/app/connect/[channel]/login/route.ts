import { NextResponse, type NextRequest } from "next/server";
import { goTo } from "@/lib/goTo";
import { currentUser } from "@/lib/users";
import { appUrl } from "@/lib/connectors/common";
import { amazonLoginContinue } from "@/lib/connectors/amazon";

export const dynamic = "force-dynamic";

// Amazon's "OAuth Login URI": the seller has agreed in Seller Central; send them back to Amazon to finish.
export async function GET(req: NextRequest, { params }: { params: Promise<{ channel: string }> }) {
  const { channel } = await params;
  if (channel !== "amazon") return new Response("Not found", { status: 404 });
  const me = await currentUser();
  if (!me) return goTo("/login");
  if (!me.is_admin) return goTo("/?denied=1");
  let saved: { state: string; id: number } | null = null;
  try {
    saved = JSON.parse(req.cookies.get("connect")?.value || "null");
  } catch {}
  const q = req.nextUrl.searchParams;
  const cb = q.get("amazon_callback_uri");
  const amazonState = q.get("amazon_state");
  if (!saved || !cb || !amazonState) {
    return goTo(`/accounts?error=${encodeURIComponent("Start the Amazon connection from the account page in this app, using Connect to Amazon.")}`);
  }
  try {
    return NextResponse.redirect(amazonLoginContinue(cb, amazonState, saved.state, `${appUrl()}/connect/amazon/callback`));
  } catch (e) {
    return goTo(`/accounts/${saved.id}?error=${encodeURIComponent(e instanceof Error ? e.message : String(e))}`);
  }
}
