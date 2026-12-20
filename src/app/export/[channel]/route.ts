import { db, type ListingRow, type ProductRow } from "@/lib/db";
import { listedQty } from "@/lib/stockControl";
import { isChannel } from "@/lib/channels";
import { toCsv } from "@/lib/csv";
import { imagesForChannel } from "@/lib/products";
import { eanFor, realEan } from "@/lib/skus";
import { listVariants, variantLabel } from "@/lib/variants";
import { ensureTitleVariants } from "@/lib/titleVariants";
import { accountSku, applyPrice, bufferedQty, getAccountSettings, listingForAccount } from "@/lib/accountSettings";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ channel: string }> }) {
  const { channel } = await params;
  if (!isChannel(channel) && !channel.startsWith("c_")) return new Response("Unknown channel", { status: 404 });
  const url = new URL(req.url);
  const all = url.searchParams.get("all") === "1";
  const account = Number(url.searchParams.get("account")) || null;
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host");
  const proto = req.headers.get("x-forwarded-proto") || url.protocol.replace(":", "");
  const base = process.env.APP_URL || `${proto}://${host}`;

  const rows = db()
    .prepare(
      `SELECT l.data, l.status, p.id AS product_id, p.sku, p.sell_price, p.stock_qty, p.keep_qty, p.supplier_oos, p.manual_qty, p.images, p.channel_main, p.channel_only, p.channel_order, p.master, p.ean, s.name AS supplier
       FROM listings l JOIN products p ON p.id = l.product_id LEFT JOIN suppliers s ON s.id = p.supplier_id
       WHERE l.channel = ? ${all ? "" : "AND l.status = 'approved' AND p.sku_ok = 1"}
       ${account ? "AND EXISTS (SELECT 1 FROM listing_targets t WHERE t.product_id = p.id AND t.account_id = ?)" : ""}
       ORDER BY p.sku`,
    )
    .all(...(account ? [channel, account] : [channel])) as (Pick<ListingRow, "data" | "status"> & Pick<ProductRow, "sku" | "sell_price" | "stock_qty" | "keep_qty" | "supplier_oos" | "manual_qty" | "images" | "master"> & { supplier: string | null; product_id: number; ean: string | null })[];
  const acc = account ? (db().prepare(`SELECT channel FROM accounts WHERE id = ?`).get(account) as { channel: string } | undefined) : undefined;
  // Each account's own wording of the title (only products that have none yet go to the AI).
  if (acc) for (const r of rows) await ensureTitleVariants(r.product_id, channel);

  const out = rows.flatMap((r) => {
    let data = JSON.parse(r.data) as Record<string, unknown>;
    const master = r.master ? JSON.parse(r.master) : {};
    // Amazon uses the GTIN exemption unless a real barcode is typed; other channels get "Does not apply" by default.
    const ean = channel === "amazon" ? (realEan(r.ean ?? master.gtin) ? (r.ean ?? master.gtin) : "") : eanFor(r.ean, master.gtin);
    let row: Record<string, unknown> = {
      SKU: r.sku,
      Price: r.sell_price ?? "",
      Quantity: listedQty(r),
      Brand: master.brand ?? "",
      EAN: ean,
      MPN: master.mpn ?? "",
      Status: r.status,
    };
    if (account && acc) {
      // Apply this account's default settings and the product's changes for it
      const a = listingForAccount({ accountId: account, accountChannel: acc.channel, productId: r.product_id, sellPrice: r.sell_price, masterBrand: master.brand ?? null, listing: data });
      data = a.listing;
      const acs = getAccountSettings(account);
      row = { SKU: accountSku(r.sku, acs.sku_prefix), Quantity: bufferedQty(listedQty(r), acs), EAN: ean, MPN: master.mpn ?? "", Status: r.status, ...a.extra };
    }
    for (const [k, v] of Object.entries(data)) {
      if (Array.isArray(v) && v.every((x) => x && typeof x === "object" && "name" in x)) {
        for (const nv of v as { name: string; value: string }[]) row[`${k}: ${nv.name}`] = nv.value;
      } else if (Array.isArray(v)) {
        if (k === "bullet_points") v.forEach((b, i) => (row[`bullet_point_${i + 1}`] = b));
        else row[k] = v.join(", ");
      } else row[k] = v;
    }
    const imgs = imagesForChannel({ images: JSON.parse(r.images || "[]"), channel_main: (r as { channel_main?: string | null }).channel_main ?? null, channel_only: (r as { channel_only?: string | null }).channel_only ?? null, channel_order: (r as { channel_order?: string | null }).channel_order ?? null }, channel);
    imgs.forEach((n, i) => (row[`image_${i + 1}`] = `${base}/files/${channel}/${n}`));
    row.Supplier = r.supplier ?? "";
    const kids = listVariants(r.product_id);
    if (!kids.length) return [row];
    // Variations: a parent row, then one row per variation with its own SKU, price and stock.
    return [
      { ...row, "Parent / child": "Parent", Quantity: "" },
      ...kids.map((k) => ({
        ...row,
        SKU: account ? accountSku(k.sku, getAccountSettings(account).sku_prefix) : k.sku,
        "Parent SKU": row.SKU,
        "Parent / child": "Child",
        Variation: variantLabel(k.options),
        ...Object.fromEntries(Object.entries(k.options).map(([n, v]) => [`Variation: ${n}`, v])),
        Price: k.sell_price == null ? row.Price ?? "" : account ? applyPrice(k.sell_price, getAccountSettings(account))?.toFixed(2) ?? "" : k.sell_price,
        Quantity: account ? bufferedQty(listedQty(k), getAccountSettings(account)) : listedQty(k),
        "Supplier code": k.supplier_sku ?? "",
      })),
    ];
  });

  const label = account ? `${channel}-account-${account}` : channel;
  const date = new Date().toISOString().slice(0, 10);
  return new Response(toCsv(out), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${label}-listings-${date}.csv"`,
    },
  });
}
