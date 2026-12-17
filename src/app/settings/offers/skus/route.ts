import { db, type Account } from "@/lib/db";
import { offerSkus } from "@/lib/offers";

export const dynamic = "force-dynamic";

/** The SKUs in the multi-buy offer on one Amazon or TikTok account, one per line, for Seller Central's product list. */
export async function GET(req: Request) {
  const id = Number(new URL(req.url).searchParams.get("account"));
  const a = db().prepare(`SELECT * FROM accounts WHERE id = ?`).get(id) as Account | undefined;
  if (!a) return new Response("Account not found", { status: 404 });
  const skus = offerSkus(a);
  const name = a.name.replace(/[^a-z0-9]+/gi, "-").toLowerCase();
  return new Response(skus.join("\r\n") + "\r\n", {
    headers: { "content-type": "text/plain; charset=utf-8", "content-disposition": `attachment; filename="multi-buy-skus-${name}.txt"` },
  });
}
