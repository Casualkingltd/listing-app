import { db } from "@/lib/db";
import { toCsv } from "@/lib/csv";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const account = Number(new URL(req.url).searchParams.get("account")) || null;
  const rows = db()
    .prepare(
      `SELECT p.sku, p.stock_qty FROM products p
       ${account ? "WHERE EXISTS (SELECT 1 FROM listing_targets t WHERE t.product_id = p.id AND t.account_id = ?)" : ""}
       ORDER BY p.sku`,
    )
    .all(...(account ? [account] : [])) as { sku: string; stock_qty: number }[];
  return new Response(toCsv(rows.map((r) => ({ SKU: r.sku, Quantity: Math.max(0, r.stock_qty) }))), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="stock-${account ? `account-${account}` : "all"}-${new Date().toISOString().slice(0, 10)}.csv"`,
    },
  });
}
