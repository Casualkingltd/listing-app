import type { NextRequest } from "next/server";
import { audit, shown } from "@/lib/audit";
import { buyerAccess, buyerOrdersById, NO_ACCESS } from "@/lib/buyerData";
import { toCsv } from "@/lib/csv";
import { orderNo } from "@/lib/orderNo";
import { itemsFor } from "@/lib/shipping";

export const dynamic = "force-dynamic";

/** Everything kept about one buyer on the ticked orders, to send to them when they ask for it. */
export async function GET(req: NextRequest) {
  const user = await buyerAccess("Download one buyer's details");
  if (!user) return new Response(NO_ACCESS, { status: 403 });
  const orders = buyerOrdersById(req.nextUrl.searchParams.getAll("ids").map(Number).filter(Boolean).slice(0, 200));
  if (!orders.length) return new Response("Tick at least one order first.", { status: 400 });
  await audit("buyer_export", user, orders.map((o) => orderNo(o.id)).join(", "), { request: `Everything kept on ${orders.length} ticked order(s), as a spreadsheet (CSV)`, result: shown(orders) });
  const items = itemsFor(orders.map((o) => o.id));
  const rows = orders.map((o) => ({
    "Order": o.order_ref, "Date": o.order_date, "Shop": o.account, "Status": o.status, "Name": o.buyer_name, "Address 1": o.address1, "Address 2": o.address2, "Address 3": o.address3,
    "Town": o.city, "County": o.county, "Postcode": o.postcode, "Country": o.country, "Phone": o.phone, "Email": o.email, "Tracking": o.tracking_number, "Total": o.total,
    "Items": items.filter((i) => i.order_id === o.id).map((i) => `${i.qty} x ${i.title || i.sku || "item"}`).join("; "),
  }));
  return new Response(toCsv(rows), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="buyer-details.csv"` } });
}
