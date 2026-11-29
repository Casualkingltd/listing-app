import { trackingCsv } from "@/lib/shipping";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ account: string }> }) {
  const id = Number((await params).account);
  return new Response(trackingCsv(id), {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="tracking-account-${id}-${new Date().toISOString().slice(0, 10)}.csv"` },
  });
}
