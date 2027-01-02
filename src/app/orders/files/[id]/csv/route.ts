import { cookies } from "next/headers";
import { allOrders, audit, shown } from "@/lib/audit";
import { toCsv } from "@/lib/csv";
import { fileLines, getOrderFile } from "@/lib/orderFiles";
import { orderNo } from "@/lib/orderNo";
import { buyerPart, csvRows, hasBuyers, ordersToPrint } from "@/lib/orderPrint";
import { ORDER_PRINT_COOKIE, readOrderView } from "@/lib/orderPrintView";
import { requireUser } from "@/lib/users";

export const dynamic = "force-dynamic";

/** The orders of one file as a spreadsheet: the same orders each time, with their details as they are now. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const id = Number((await params).id);
  if (!getOrderFile(id)) return new Response("This orders file does not exist.", { status: 404 });
  const view = readOrderView((await cookies()).get(ORDER_PRINT_COOKIE)?.value);
  const lines = new Map<number, Set<number>>();
  for (const l of fileLines(id)) lines.set(l.order_id, (lines.get(l.order_id) ?? new Set()).add(l.item_id));
  const p = ordersToPrint(user, { ids: [...lines.keys()].join(",") }, view, lines);
  // Items taken off an order since then are not in the file any more.
  const groups = p.groups.map((g) => ({ ...g, orders: g.orders.filter((o) => o.lines.length) }));
  const orders = groups.flatMap((g) => g.orders);
  const show = p.show;
  await audit("orders_csv", user, "", {
    request: `Orders file ${id}, as a CSV file`,
    result: hasBuyers(show) ? shown(buyerPart(orders, show)) : `${allOrders(orders.map((o) => orderNo(o.id)))} (no buyer details)`,
  });
  return new Response(toCsv(csvRows(groups, show, view)), {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="orders-file-${id}.csv"`, "cache-control": "no-store" },
  });
}
