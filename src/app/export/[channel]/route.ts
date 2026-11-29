import { db, type ListingRow, type ProductRow } from "@/lib/db";
import { CHANNELS, isChannel } from "@/lib/channels";
import { toCsv } from "@/lib/csv";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ channel: string }> }) {
  const { channel } = await params;
  if (!isChannel(channel)) return new Response("Unknown channel", { status: 404 });
  const url = new URL(req.url);
  const all = url.searchParams.get("all") === "1";
  const account = Number(url.searchParams.get("account")) || null;
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host");
  const proto = req.headers.get("x-forwarded-proto") || url.protocol.replace(":", "");
  const base = process.env.APP_URL || `${proto}://${host}`;

  const rows = db()
    .prepare(
      `SELECT l.data, l.status, p.sku, p.sell_price, p.stock_qty, p.images, p.master, s.name AS supplier
       FROM listings l JOIN products p ON p.id = l.product_id LEFT JOIN suppliers s ON s.id = p.supplier_id
       WHERE l.channel = ? ${all ? "" : "AND l.status = 'approved'"}
       ${account ? "AND EXISTS (SELECT 1 FROM listing_targets t WHERE t.product_id = p.id AND t.account_id = ?)" : ""}
       ORDER BY p.sku`,
    )
    .all(...(account ? [channel, account] : [channel])) as (Pick<ListingRow, "data" | "status"> & Pick<ProductRow, "sku" | "sell_price" | "stock_qty" | "images" | "master"> & { supplier: string | null })[];

  const out = rows.map((r) => {
    const data = JSON.parse(r.data) as Record<string, unknown>;
    const master = r.master ? JSON.parse(r.master) : {};
    const row: Record<string, unknown> = {
      SKU: r.sku,
      Price: r.sell_price ?? "",
      Quantity: r.stock_qty,
      Brand: master.brand ?? "",
      EAN: master.gtin ?? "",
      MPN: master.mpn ?? "",
      Status: r.status,
    };
    for (const [k, v] of Object.entries(data)) {
      if (Array.isArray(v) && v.every((x) => x && typeof x === "object" && "name" in x)) {
        for (const nv of v as { name: string; value: string }[]) row[`${k}: ${nv.name}`] = nv.value;
      } else if (Array.isArray(v)) {
        if (k === "bullet_points") v.forEach((b, i) => (row[`bullet_point_${i + 1}`] = b));
        else row[k] = v.join(", ");
      } else row[k] = v;
    }
    const imgs = JSON.parse(r.images || "[]") as string[];
    imgs.forEach((n, i) => (row[`image_${i + 1}`] = `${base}/files/${channel}/${n}`));
    row.Supplier = r.supplier ?? "";
    return row;
  });

  const label = account ? `${channel}-account-${account}` : CHANNELS.find((c) => c.key === channel)!.key;
  const date = new Date().toISOString().slice(0, 10);
  return new Response(toCsv(out), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${label}-listings-${date}.csv"`,
    },
  });
}
