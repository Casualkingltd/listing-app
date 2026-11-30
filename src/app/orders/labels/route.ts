import { NextResponse, type NextRequest } from "next/server";
import { currentUser } from "@/lib/users";
import { db } from "@/lib/db";
import { clickDropLabels } from "@/lib/connectors/clickdrop";

export const dynamic = "force-dynamic";

// Label PDF from Click & Drop for the ticked orders.
export async function GET(req: NextRequest) {
  if (!(await currentUser())) return NextResponse.redirect(new URL("/login", req.url));
  const ids = (req.nextUrl.searchParams.get("ids") ?? "").split(",").map(Number).filter((n) => n > 0);
  const cd = ids.length
    ? (db().prepare(`SELECT clickdrop_id FROM orders WHERE id IN (${ids.map(() => "?").join(",")}) AND clickdrop_id IS NOT NULL`).all(...ids) as { clickdrop_id: string }[]).map((r) => r.clickdrop_id)
    : [];
  if (!cd.length) return NextResponse.redirect(new URL(`/orders?msg=${encodeURIComponent("These orders are not in Click & Drop yet.")}`, req.url));
  try {
    const pdf = await clickDropLabels(cd);
    return new Response(new Uint8Array(pdf), { headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="labels.pdf"` } });
  } catch (e) {
    return NextResponse.redirect(new URL(`/orders?msg=${encodeURIComponent(e instanceof Error ? e.message : String(e))}`, req.url));
  }
}
