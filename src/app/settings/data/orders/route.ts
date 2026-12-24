import { db } from "@/lib/db";
import { toCsv } from "@/lib/csv";
import { audit } from "@/lib/audit";
import { buyerAccess, NO_ACCESS } from "@/lib/buyerData";

export const dynamic = "force-dynamic";

/** Every order line as a spreadsheet: one row per item. */
export async function GET() {
  const user = await buyerAccess("Download all orders");
  if (!user) return new Response(NO_ACCESS, { status: 403 });
  const rows = db()
    .prepare(
      `SELECT o.order_ref, o.order_date, COALESCE(a.name, o.channel_label) AS account, o.status, dec(o.buyer_name) AS buyer_name, dec(o.postcode) AS postcode, o.country,
              o.shipping_service, o.carrier, o.tracking_number, o.shipped_at, o.total, i.sku, i.title, i.qty, i.price
       FROM orders o LEFT JOIN accounts a ON a.id = o.account_id LEFT JOIN order_items i ON i.order_id = o.id
       ORDER BY o.order_date DESC, o.id DESC`,
    )
    .all() as Record<string, unknown>[];
  const n = new Set(rows.map((r) => r.order_ref)).size;
  await audit("orders_export", user, "", { request: "Every order, as a spreadsheet (CSV)", result: `All ${n} orders in ListFlow (name, postcode)` });
  const out = rows.map((r) => ({
    "Order": r.order_ref, "Date": r.order_date, "Account": r.account, "Status": r.status, "Buyer": r.buyer_name, "Postcode": r.postcode, "Country": r.country,
    "Service": r.shipping_service, "Carrier": r.carrier, "Tracking": r.tracking_number, "Shipped": r.shipped_at, "Order total": r.total,
    "SKU": r.sku, "Item": r.title, "Qty": r.qty, "Item price": r.price,
  }));
  return new Response(toCsv(out), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="orders-${new Date().toISOString().slice(0, 10)}.csv"`,
    },
  });
}
