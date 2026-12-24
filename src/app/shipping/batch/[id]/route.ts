import { courierCsv, courierOrders } from "@/lib/shipping";
import { getCourier } from "@/lib/couriers";
import { audit, shown } from "@/lib/audit";
import { buyerAccess, NO_ACCESS } from "@/lib/buyerData";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  const courierId = Number(new URL(req.url).searchParams.get("courier"));
  const courier = getCourier(courierId);
  if (!courier) return new Response("Choose a courier", { status: 400 });
  const user = await buyerAccess(`Courier file ${id}`);
  if (!user) return new Response(NO_ACCESS, { status: 403 });
  const csv = courierCsv(id, courierId);
  await audit("courier_file", user, `Shipping file ${id}, ${courier.name}`, { request: `Courier file (CSV) for shipping file ${id}, ${courier.name}`, result: shown(courierOrders(id, courierId)) });
  const slug = courier.name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  return new Response(csv, {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${slug}-shipping-file-${id}.csv"` },
  });
}
