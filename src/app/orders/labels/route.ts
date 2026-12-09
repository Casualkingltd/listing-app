import { NextResponse, type NextRequest } from "next/server";
import { currentUser } from "@/lib/users";
import { db } from "@/lib/db";
import { clickDropKey, clickDropLabels } from "@/lib/connectors/clickdrop";

export const dynamic = "force-dynamic";

// Label PDF from Click & Drop for the ticked orders.
export async function GET(req: NextRequest) {
  if (!(await currentUser())) return NextResponse.redirect(new URL("/login", req.url));
  const ids = (req.nextUrl.searchParams.get("ids") ?? "").split(",").map(Number).filter((n) => n > 0);
  const rows = ids.length
    ? (db().prepare(`SELECT clickdrop_id, shipping_account_id FROM orders WHERE id IN (${ids.map(() => "?").join(",")}) AND clickdrop_id IS NOT NULL`).all(...ids) as { clickdrop_id: string; shipping_account_id: number | null }[])
    : [];
  const accts = [...new Set(rows.map((r) => r.shipping_account_id))];
  if (accts.length > 1) return NextResponse.redirect(new URL(`/orders?msg=${encodeURIComponent("These orders are on different Royal Mail accounts. Print the labels for each account separately.")}`, req.url));
  const cd = rows.map((r) => r.clickdrop_id);
  if (!cd.length) return NextResponse.redirect(new URL(`/orders?msg=${encodeURIComponent("These orders are not in Click & Drop yet.")}`, req.url));
  try {
    const pdf = await clickDropLabels(cd, clickDropKey(accts[0]));
    return new Response(new Uint8Array(pdf), { headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="labels.pdf"` } });
  } catch (e) {
    return NextResponse.redirect(new URL(`/orders?msg=${encodeURIComponent(e instanceof Error ? e.message : String(e))}`, req.url));
  }
}
