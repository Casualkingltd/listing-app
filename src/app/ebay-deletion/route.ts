import crypto from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { allOrders, audit } from "@/lib/audit";
import { orderNo } from "@/lib/orderNo";
import { db } from "@/lib/db";
import { eraseBuyers } from "@/lib/buyerData";
import { ebayKeys } from "@/lib/ebayKeys";

export const dynamic = "force-dynamic";

// eBay Marketplace Account Deletion notifications (required for a production keyset).
// eBay checks the endpoint with a challenge code, then POSTs when an eBay member closes their account.
// Railway Variables: EBAY_VERIFICATION_TOKEN (32-80 letters, digits, _ or -) and optionally
// EBAY_DELETION_ENDPOINT (this URL exactly as typed in eBay; worked out from the request if not set).
const endpoint = (req: NextRequest) =>
  process.env.EBAY_DELETION_ENDPOINT || `${req.headers.get("x-forwarded-proto") ?? "https"}://${req.headers.get("x-forwarded-host") ?? req.headers.get("host")}/ebay-deletion`;

export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get("challenge_code");
  const token = ebayKeys().verify_token;
  if (!code) return NextResponse.json({ ok: true, ready: !!token });
  if (!token) return NextResponse.json({ error: "Verification token is not set. Open Settings, eBay keys." }, { status: 500 });
  const challengeResponse = crypto.createHash("sha256").update(code + token + endpoint(req)).digest("hex");
  return NextResponse.json({ challengeResponse });
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as { notification?: { data?: { username?: string; userId?: string } } };
    const user = body.notification?.data?.username;
    // ListFlow keeps buyers' names and addresses on orders. A closed eBay account's details are
    // erased from orders that are finished (dispatched or cancelled); open orders are still needed to post.
    if (user) {
      const theirs = db()
        .prepare(`SELECT id FROM orders WHERE account_id IN (SELECT id FROM accounts WHERE channel = 'ebay') AND (dec(email) = ? OR dec(buyer_name) = ?)`)
        .all(user, user) as { id: number }[];
      const n = eraseBuyers({ ids: theirs.map((o) => o.id) });
      if (theirs.length) await audit("ext_closure", null, "", { service: "eBay", page: "/ebay-deletion", request: "Account closed: erase this member's details (their username is not kept)", result: `${allOrders(theirs.map((o) => orderNo(o.id)))}. Erased from ${n}` });
    }
  } catch {}
  return new NextResponse(null, { status: 204 });
}
