import { courierCsv } from "@/lib/shipping";
import { getCourier } from "@/lib/couriers";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  const courierId = Number(new URL(req.url).searchParams.get("courier"));
  const courier = getCourier(courierId);
  if (!courier) return new Response("Choose a courier", { status: 400 });
  const slug = courier.name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  return new Response(courierCsv(id, courierId), {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${slug}-shipping-file-${id}.csv"` },
  });
}
