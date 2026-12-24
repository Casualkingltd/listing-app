import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/users";
import { onbuyAccount, standbyRows } from "@/lib/onbuyBarcodes";
import { BarcodeFill } from "./BarcodeFill";

export const metadata = { title: "OnBuy barcodes · ListFlow" };

export default async function BarcodesPage({ params }: { params: Promise<{ id: string }> }) {
  await requireUser();
  const a = onbuyAccount(Number((await params).id));
  if (!a) notFound();
  const rows = standbyRows(a.id);
  const total = rows.reduce((t, r) => t + r.missing, 0);
  return (
    <>
      <h1><Link href={`/accounts/${a.id}`}>OnBuy: {a.name}</Link> <span className="muted">/</span> Barcodes</h1>
      <p className="muted">
        OnBuy takes only products with a barcode from GS1, one for each size and colour. {rows.length ? <><b>{rows.length}</b> listing(s) are on standby and need <b>{total}</b> barcode(s) in all. Nothing is sent to OnBuy until a product has every one of them; then it goes by itself.</> : <>No listings are on standby. Get some ready under <Link href={`/accounts/${a.id}#backlog`}>Listings waiting for this account</Link>.</>}
      </p>
      <BarcodeFill accountId={a.id} rows={rows} />
    </>
  );
}
