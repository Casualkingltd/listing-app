import { NextResponse, type NextRequest } from "next/server";
import { currentUser } from "@/lib/users";
import { appUrl } from "@/lib/connectors/common";
import { amazonLoginContinue } from "@/lib/connectors/amazon";

export const dynamic = "force-dynamic";

// Amazon's "OAuth Login URI": the seller has agreed in Seller Central; send them back to Amazon to finish.
export async function GET(req: NextRequest, { params }: { params: Promise<{ channel: string }> }) {
  const { channel } = await params;
  if (channel !== "amazon") return new Response("Not found", { status: 404 });
  if (!(await currentUser())) return NextResponse.redirect(new URL("/login", req.url));
  let saved: { state: string; id: number } | null = null;
  try {
    saved = JSON.parse(req.cookies.get("connect")?.value || "null");
  } catch {}
  const q = req.nextUrl.searchParams;
  const cb = q.get("amazon_callback_uri");
  const amazonState = q.get("amazon_state");
  if (!saved || !cb || !amazonState) {
    return NextResponse.redirect(new URL(`/accounts?error=${encodeURIComponent("Start the Amazon connection from the account page in this app, using Connect to Amazon.")}`, req.url));
  }
  try {
    return NextResponse.redirect(amazonLoginContinue(cb, amazonState, saved.state, `${appUrl()}/connect/amazon/callback`));
  } catch (e) {
    return NextResponse.redirect(new URL(`/accounts/${saved.id}?error=${encodeURIComponent(e instanceof Error ? e.message : String(e))}`, req.url));
  }
}
