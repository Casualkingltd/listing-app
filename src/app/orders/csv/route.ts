import { cookies } from "next/headers";
import { allOrders, audit, shown } from "@/lib/audit";
import { toCsv } from "@/lib/csv";
import { linesOf, recordFile } from "@/lib/orderFiles";
import { orderNo } from "@/lib/orderNo";
import { buyerPart, csvRows, hasBuyers, ordersToPrint, type OrderParams } from "@/lib/orderPrint";
import { ORDER_PRINT_COOKIE, readOrderView } from "@/lib/orderPrintView";
import { ukNow } from "@/lib/settings";
import { requireUser } from "@/lib/users";

export const dynamic = "force-dynamic";

/** The orders list as a spreadsheet, with the choices made on Print orders. */
export async function GET(req: Request) {
  const user = await requireUser();
  const sp = Object.fromEntries(new URL(req.url).searchParams) as OrderParams;
  const view = readOrderView((await cookies()).get(ORDER_PRINT_COOKIE)?.value);
  const { groups, orders, show } = ordersToPrint(user, sp, view);
  if (!orders.length) return new Response("No orders match, so there is nothing to download.", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
  if (!/prefetch/.test(req.headers.get("sec-purpose") ?? "")) recordFile("export", linesOf(orders.map((o) => o.id)), { userId: user.id });
  await audit("orders_csv", user, "", {
    request: sp.ids ? "Ticked orders, as a CSV file" : "Orders matching the filters, as a CSV file",
    result: hasBuyers(show) ? shown(buyerPart(orders, show)) : `${allOrders(orders.map((o) => orderNo(o.id)))} (no buyer details)`,
  });
  return new Response(toCsv(csvRows(groups, show, view)), {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="orders-${ukNow().date}.csv"`, "cache-control": "no-store" },
  });
}
